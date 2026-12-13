import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import sanitizeHtml from 'sanitize-html';
import { prisma } from '../../lib/prisma.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { DEFAULT_TEXTS } from '../../content/default-texts.js';
import { invalidateTexts } from '../../services/texts.js';
import { ACCENTS, getSetting, setSetting, SETTING_DEFAULTS, type SettingKey } from '../../services/settings.js';
import { mailConfigured } from '../../lib/mailer.js';
import { pushConfigured } from '../../lib/push.js';
import { tapConfigured } from '../payments/tap.js';
import { env } from '../../config/env.js';

const idP = z.object({ id: z.coerce.number().int() });

export function cleanHtml(html: string) {
  return sanitizeHtml(html, {
    allowedTags: ['h1', 'h2', 'h3', 'h4', 'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'ul', 'ol', 'li', 'blockquote', 'a', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'span'],
    allowedAttributes: { a: ['href', 'target', 'rel'], '*': ['style'] },
    allowedStyles: { '*': { 'text-align': [/^(left|right|center|justify)$/] } },
    allowedSchemes: ['https', 'mailto', 'tel'],
    transformTags: { a: sanitizeHtml.simpleTransform('a', { rel: 'noopener noreferrer', target: '_blank' }) },
  });
}

const routes: FastifyPluginAsyncZod = async (app) => {
  // ═════════════ Text manager ═════════════
  app.get('/texts', { preHandler: app.requireAdmin('content', 'view'), schema: { tags: ['admin-content'], querystring: z.object({ locale: z.string().max(8).default('en'), q: z.string().max(100).optional(), group: z.string().max(40).optional(), changed: z.enum(['true']).optional() }) } }, async (req) => {
    const { locale, q, group, changed } = req.query;
    const rows = await prisma.textEntry.findMany({ where: { locale } });
    const byKey = new Map(rows.map((r) => [r.key, r]));
    const en = locale === 'en' ? byKey : new Map((await prisma.textEntry.findMany({ where: { locale: 'en' } })).map((r) => [r.key, r]));
    let items = Object.entries(DEFAULT_TEXTS).map(([key, d]) => {
      const r = byKey.get(key);
      return { key, group: d.group, description: d.description ?? null, value: r?.value ?? (locale === 'en' ? d.value : ''), defaultValue: d.value, englishValue: en.get(key)?.value ?? d.value, isChanged: locale === 'en' ? !!r && r.value !== d.value : !!r?.value, updatedAt: r?.updatedAt ?? null };
    });
    if (group) items = items.filter((i) => i.group === group);
    if (changed) items = items.filter((i) => i.isChanged);
    if (q) {
      const s = q.toLowerCase();
      items = items.filter((i) => i.key.toLowerCase().includes(s) || i.value.toLowerCase().includes(s) || i.englishValue.toLowerCase().includes(s));
    }
    return { locale, groups: [...new Set(Object.values(DEFAULT_TEXTS).map((d) => d.group))], items };
  });

  app.put('/texts', { preHandler: app.requireAdmin('content', 'edit'), schema: { tags: ['admin-content'], body: z.object({ locale: z.enum(['en', 'ar']), key: z.string().max(120), value: z.string().max(2000) }) } }, async (req) => {
    const d = DEFAULT_TEXTS[req.body.key];
    if (!d) throw notFound('Text key');
    // placeholders must be preserved so the app can fill them
    const needed = d.value.match(/\{[a-z_]+\}/g) ?? [];
    const missing = needed.filter((p) => !req.body.value.includes(p));
    if (req.body.value.trim() && missing.length) throw badRequest('MISSING_PLACEHOLDER', `Keep these placeholders in the text: ${missing.join(', ')}`);
    const before = await prisma.textEntry.findUnique({ where: { key_locale: { key: req.body.key, locale: req.body.locale } } });
    const after = await prisma.textEntry.upsert({
      where: { key_locale: { key: req.body.key, locale: req.body.locale } },
      create: { key: req.body.key, locale: req.body.locale, value: req.body.value, defaultValue: d.value, group: d.group },
      update: { value: req.body.value },
    });
    invalidateTexts();
    await audit(req, 'update', 'text', `${req.body.locale}:${req.body.key}`, { value: before?.value ?? d.value }, { value: after.value });
    return after;
  });

  app.post('/texts/reset', { preHandler: app.requireAdmin('content', 'edit'), schema: { tags: ['admin-content'], body: z.object({ locale: z.enum(['en', 'ar']), key: z.string().max(120) }) } }, async (req) => {
    const d = DEFAULT_TEXTS[req.body.key];
    if (!d) throw notFound('Text key');
    const before = await prisma.textEntry.findUnique({ where: { key_locale: req.body } });
    if (req.body.locale === 'en') await prisma.textEntry.upsert({ where: { key_locale: req.body }, create: { ...req.body, value: d.value, defaultValue: d.value, group: d.group }, update: { value: d.value } });
    else await prisma.textEntry.deleteMany({ where: req.body });
    invalidateTexts();
    await audit(req, 'reset', 'text', `${req.body.locale}:${req.body.key}`, { value: before?.value }, { value: req.body.locale === 'en' ? d.value : null });
    return { ok: true };
  });

  // ═════════════ Home screen builder ═════════════
  const sectionBody = z.object({
    type: z.enum(['hero', 'avocado_spotlight', 'categories', 'products', 'promo_banners', 'recently_viewed']),
    title: z.string().trim().max(120).nullish(),
    subtitle: z.string().trim().max(200).nullish(),
    source: z.string().regex(/^(category:\d+|flag:(featured|best_seller|new_arrival|on_sale|avocado)|manual)$/).nullish(),
    productIds: z.array(z.number().int()).max(50).nullish(),
    maxItems: z.number().int().min(1).max(30).default(10),
    layout: z.enum(['rail', 'grid', 'feature']).default('rail'),
    isEnabled: z.boolean().default(true),
  });
  app.get('/home-sections', { preHandler: app.requireAdmin('content', 'view'), schema: { tags: ['admin-content'] } }, async () => prisma.homeSection.findMany({ orderBy: { sortOrder: 'asc' } }));
  app.post('/home-sections', { preHandler: app.requireAdmin('content', 'create'), schema: { tags: ['admin-content'], body: sectionBody } }, async (req) => {
    if (req.body.type === 'products' && !req.body.source) throw badRequest('SOURCE_REQUIRED', 'Choose where the products come from');
    const max = await prisma.homeSection.aggregate({ _max: { sortOrder: true } });
    const s = await prisma.homeSection.create({ data: { ...req.body, productIds: req.body.productIds ?? undefined, sortOrder: (max._max.sortOrder ?? 0) + 1 } });
    await audit(req, 'create', 'home_section', s.id, null, s);
    return s;
  });
  app.put('/home-sections/:id', { preHandler: app.requireAdmin('content', 'edit'), schema: { tags: ['admin-content'], params: idP, body: sectionBody } }, async (req) => {
    if (req.body.type === 'products' && !req.body.source) throw badRequest('SOURCE_REQUIRED', 'Choose where the products come from');
    const before = await prisma.homeSection.findUniqueOrThrow({ where: { id: req.params.id } });
    const s = await prisma.homeSection.update({ where: { id: before.id }, data: { ...req.body, productIds: req.body.productIds ?? undefined } });
    await audit(req, 'update', 'home_section', s.id, before, s);
    return s;
  });
  app.post('/home-sections/reorder', { preHandler: app.requireAdmin('content', 'edit'), schema: { tags: ['admin-content'], body: z.object({ ids: z.array(z.number().int()).max(100) }) } }, async (req) => {
    await prisma.$transaction(req.body.ids.map((id, i) => prisma.homeSection.update({ where: { id }, data: { sortOrder: i } })));
    await audit(req, 'reorder', 'home_section', null, null, req.body.ids);
    return { ok: true };
  });
  app.delete('/home-sections/:id', { preHandler: app.requireAdmin('content', 'delete'), schema: { tags: ['admin-content'], params: idP } }, async (req) => {
    const s = await prisma.homeSection.delete({ where: { id: req.params.id } });
    await audit(req, 'delete', 'home_section', s.id, s, null);
    return { ok: true };
  });

  // ═════════════ Pages (draft → publish, version history) ═════════════
  app.get('/pages', { preHandler: app.requireAdmin('content', 'view'), schema: { tags: ['admin-content'] } }, async () => prisma.page.findMany({ orderBy: { title: 'asc' }, select: { id: true, slug: true, title: true, status: true, publishedAt: true, updatedAt: true } }));
  app.get('/pages/:id', { preHandler: app.requireAdmin('content', 'view'), schema: { tags: ['admin-content'], params: idP } }, async (req) => {
    const p = await prisma.page.findUnique({ where: { id: req.params.id }, include: { versions: { orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, title: true, action: true, adminUserId: true, createdAt: true } } } });
    if (!p) throw notFound('Page');
    const admins = await prisma.adminUser.findMany({ where: { id: { in: p.versions.map((v) => v.adminUserId).filter((x): x is number => !!x) } }, select: { id: true, name: true } });
    return { ...p, hasUnpublishedChanges: p.draftHtml !== (p.publishedHtml ?? ''), versions: p.versions.map((v) => ({ ...v, adminName: admins.find((a) => a.id === v.adminUserId)?.name ?? null })) };
  });
  app.get('/pages/versions/:id', { preHandler: app.requireAdmin('content', 'view'), schema: { tags: ['admin-content'], params: idP } }, async (req) => prisma.pageVersion.findUniqueOrThrow({ where: { id: req.params.id } }));
  app.put('/pages/:id', { preHandler: app.requireAdmin('content', 'edit'), schema: { tags: ['admin-content'], params: idP, body: z.object({ title: z.string().trim().min(1).max(120), html: z.string().max(500_000), publish: z.boolean().default(false) }) } }, async (req) => {
    const before = await prisma.page.findUnique({ where: { id: req.params.id } });
    if (!before) throw notFound('Page');
    const html = cleanHtml(req.body.html);
    if (req.body.publish && !html.replace(/<[^>]+>/g, '').trim()) throw badRequest('EMPTY_PAGE', 'Add some content before publishing');
    const p = await prisma.page.update({
      where: { id: before.id },
      data: { title: req.body.title, draftHtml: html, ...(req.body.publish ? { publishedHtml: html, status: 'PUBLISHED', publishedAt: new Date() } : {}) },
    });
    await prisma.pageVersion.create({ data: { pageId: p.id, title: p.title, html, action: req.body.publish ? 'publish' : 'draft', adminUserId: req.admin!.id } });
    await audit(req, req.body.publish ? 'publish' : 'update', 'page', p.id, { title: before.title, status: before.status, length: before.draftHtml.length }, { title: p.title, status: p.status, length: html.length });
    return p;
  });
  app.post('/pages/:id/unpublish', { preHandler: app.requireAdmin('content', 'edit'), schema: { tags: ['admin-content'], params: idP } }, async (req) => {
    const p = await prisma.page.update({ where: { id: req.params.id }, data: { status: 'DRAFT' } });
    await audit(req, 'unpublish', 'page', p.id);
    return p;
  });
  app.post('/pages/:id/restore/:versionId', { preHandler: app.requireAdmin('content', 'edit'), schema: { tags: ['admin-content'], params: idP.extend({ versionId: z.coerce.number().int() }) } }, async (req) => {
    const v = await prisma.pageVersion.findFirst({ where: { id: req.params.versionId, pageId: req.params.id } });
    if (!v) throw notFound('Version');
    const p = await prisma.page.update({ where: { id: req.params.id }, data: { draftHtml: v.html, title: v.title } });
    await prisma.pageVersion.create({ data: { pageId: p.id, title: v.title, html: v.html, action: 'restore', adminUserId: req.admin!.id } });
    await audit(req, 'restore', 'page', p.id, null, { versionId: v.id });
    return p;
  });

  // ═════════════ Settings ═════════════
  app.get('/settings', { preHandler: app.requireAdmin('settings', 'view'), schema: { tags: ['admin-settings'] } }, async () => {
    const keys = Object.keys(SETTING_DEFAULTS) as SettingKey[];
    const values = Object.fromEntries(await Promise.all(keys.map(async (k) => [k, await getSetting(k)])));
    return {
      ...values,
      accents: ACCENTS,
      integrations: {
        email: mailConfigured(),
        push: pushConfigured(),
        tap: tapConfigured(),
        tapWebhookUrl: env.TAP_WEBHOOK_URL ?? `${env.PUBLIC_BASE_URL}/api/payments/tap/webhook`,
        publicBaseUrl: env.PUBLIC_BASE_URL,
      },
    };
  });

  const schemas: Record<SettingKey, z.ZodTypeAny> = {
    brand: z.object({ appName: z.string().trim().min(2).max(60), logoMediaId: z.number().int().nullable(), accent: z.enum(['avocado', 'sage', 'mango']), announcement: z.object({ enabled: z.boolean(), text: z.string().max(200), linkType: z.enum(['NONE', 'PRODUCT', 'CATEGORY', 'COLLECTION', 'URL']), linkValue: z.string().max(400).nullable() }) }),
    contact: z.object({ companyName: z.string().max(160), email: z.string().email(), phone: z.string().max(30), whatsapp: z.string().max(30).nullable(), address: z.string().max(300), hours: z.string().max(120), mapUrl: z.string().url().startsWith('https://').nullable() }),
    social: z.object(Object.fromEntries(['facebook', 'instagram', 'linkedin', 'youtube', 'tiktok', 'x'].map((k) => [k, z.string().url().startsWith('https://').nullable()]))),
    push_client: z.object({
      android: z.object({ apiKey: z.string().max(100), appId: z.string().max(100), messagingSenderId: z.string().max(40), projectId: z.string().max(100), storageBucket: z.string().max(150).optional() }).nullable(),
      ios: z.object({ apiKey: z.string().max(100), appId: z.string().max(100), messagingSenderId: z.string().max(40), projectId: z.string().max(100), iosBundleId: z.string().max(150).optional() }).nullable(),
    }),
    store: z.object({ orderAlertEmail: z.string().email().nullable(), lowStockAlertEmail: z.string().email().nullable(), abandonedCartHours: z.number().int().min(1).max(168), abandonedCartEnabled: z.boolean(), reviewsRequireApproval: z.boolean(), invoiceFooter: z.string().max(300), taxRegistrationNumber: z.string().max(40).nullable(), defaultCountry: z.string().length(2), supportedLocales: z.array(z.enum(['en', 'ar'])).min(1) }),
    payments: z.object({ cardProvider: z.enum(['tap', 'none']), tapPublishableKey: z.string().max(120).nullable(), tapSandbox: z.boolean(), tapMerchantId: z.string().max(60).nullable() }),
  };

  app.put('/settings/:key', { preHandler: app.requireAdmin('settings', 'edit'), schema: { tags: ['admin-settings'], params: z.object({ key: z.enum(Object.keys(SETTING_DEFAULTS) as [SettingKey, ...SettingKey[]]) }) } }, async (req) => {
    const key = req.params.key;
    const parsed = schemas[key].safeParse(req.body);
    if (!parsed.success) throw badRequest('VALIDATION_ERROR', 'Some fields are invalid', parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    if (key === 'payments' && (parsed.data as { tapPublishableKey: string | null }).tapPublishableKey?.startsWith('sk_')) throw badRequest('SECRET_KEY', 'That looks like a SECRET key. Secret keys belong only in the server .env file (TAP_SECRET_KEY).');
    const before = await getSetting(key);
    await setSetting(key, parsed.data as never);
    await audit(req, 'update', 'setting', key, before, parsed.data);
    return getSetting(key);
  });

  // ═════════════ Countries, currency, tax, delivery ═════════════
  app.get('/countries', { preHandler: app.requireAdmin('settings', 'view'), schema: { tags: ['admin-settings'] } }, async () => prisma.country.findMany({ orderBy: { sortOrder: 'asc' }, include: { zones: true } }));

  const countryBody = z.object({
    name: z.string().trim().min(2).max(60),
    isEnabled: z.boolean(),
    pricingMode: z.enum(['AED', 'LOCAL']),
    deliveryFeeMinor: z.number().int().min(0),
    freeDeliveryThresholdMinor: z.number().int().min(0).nullable(),
    minOrderMinor: z.number().int().min(0),
    taxRateBps: z.number().int().min(0).max(5000),
    taxLabel: z.string().trim().min(1).max(40),
    taxInclusive: z.boolean(),
    taxOnDelivery: z.boolean(),
    deliveryEstimate: z.string().max(80).nullable(),
    codEnabled: z.boolean(),
    cardEnabled: z.boolean(),
  });
  app.put('/countries/:code', { preHandler: app.requireAdmin('settings', 'edit'), schema: { tags: ['admin-settings'], params: z.object({ code: z.string().length(2) }), body: countryBody } }, async (req) => {
    const before = await prisma.country.findUnique({ where: { code: req.params.code.toUpperCase() } });
    if (!before) throw notFound('Country');
    if (req.body.pricingMode === 'LOCAL' && before.localCurrency !== 'AED' && !before.exchangeRateMicros) {
      const overrides = await prisma.countryPrice.count({ where: { countryCode: before.code } });
      const variants = await prisma.productVariant.count({ where: { isActive: true, product: { status: 'ACTIVE', deletedAt: null } } });
      if (overrides < variants) throw badRequest('RATE_REQUIRED', `Approve an exchange rate first, or set a ${before.localCurrency} price for every product (${overrides}/${variants} set). Fees below are entered in ${before.localCurrency} when local pricing is on.`);
    }
    if (req.body.isEnabled === false && before.code === (await getSetting('store')).defaultCountry) throw badRequest('DEFAULT_COUNTRY', 'You cannot disable the default country');
    const after = await prisma.country.update({ where: { code: before.code }, data: req.body });
    await audit(req, 'update', 'country', after.code, before, after);
    return after;
  });

  /** Exchange rates are never invented: an admin types and explicitly approves each one. */
  app.post('/countries/:code/exchange-rate', { preHandler: app.requireAdmin('settings', 'edit'), schema: { tags: ['admin-settings'], params: z.object({ code: z.string().length(2) }), body: z.object({ rate: z.string().regex(/^\d+(\.\d{1,6})?$/).nullable(), confirm: z.literal(true) }) } }, async (req) => {
    const before = await prisma.country.findUniqueOrThrow({ where: { code: req.params.code.toUpperCase() } });
    let micros: number | null = null;
    if (req.body.rate) {
      const [w, f = ''] = req.body.rate.split('.');
      micros = Number(w) * 1_000_000 + Number(f.padEnd(6, '0'));
      if (micros <= 0) throw badRequest('INVALID_RATE', 'Rate must be greater than zero');
    }
    if (!micros && before.pricingMode === 'LOCAL') throw badRequest('RATE_IN_USE', 'Switch the country back to AED pricing before removing the rate');
    const after = await prisma.country.update({ where: { code: before.code }, data: { exchangeRateMicros: micros, exchangeRateApprovedById: micros ? req.admin!.id : null, exchangeRateApprovedAt: micros ? new Date() : null } });
    await audit(req, 'approve_exchange_rate', 'country', after.code, { rateMicros: before.exchangeRateMicros }, { rateMicros: after.exchangeRateMicros });
    return after;
  });

  const zoneBody = z.object({
    name: z.string().trim().min(2).max(80),
    cities: z.string().max(1000),
    deliveryFeeMinor: z.number().int().min(0).nullable(),
    slots: z.array(z.string().trim().regex(/^\d{2}:\d{2}-\d{2}:\d{2}$/, 'Use HH:MM-HH:MM')).max(12),
    leadDays: z.number().int().min(0).max(14),
    maxDaysAhead: z.number().int().min(1).max(30),
    weekdays: z.array(z.number().int().min(0).max(6)).max(7),
    isActive: z.boolean(),
  });
  app.post('/countries/:code/zones', { preHandler: app.requireAdmin('settings', 'edit'), schema: { tags: ['admin-settings'], params: z.object({ code: z.string().length(2) }), body: zoneBody } }, async (req) => {
    if (req.body.maxDaysAhead < req.body.leadDays) throw badRequest('INVALID_DAYS', 'Latest day must be after the earliest day');
    const z1 = await prisma.deliveryZone.create({ data: { ...req.body, countryCode: req.params.code.toUpperCase() } });
    await audit(req, 'create', 'delivery_zone', z1.id, null, z1);
    return z1;
  });
  app.put('/zones/:id', { preHandler: app.requireAdmin('settings', 'edit'), schema: { tags: ['admin-settings'], params: idP, body: zoneBody } }, async (req) => {
    if (req.body.maxDaysAhead < req.body.leadDays) throw badRequest('INVALID_DAYS', 'Latest day must be after the earliest day');
    const before = await prisma.deliveryZone.findUniqueOrThrow({ where: { id: req.params.id } });
    const after = await prisma.deliveryZone.update({ where: { id: before.id }, data: req.body });
    await audit(req, 'update', 'delivery_zone', after.id, before, after);
    return after;
  });
  app.delete('/zones/:id', { preHandler: app.requireAdmin('settings', 'edit'), schema: { tags: ['admin-settings'], params: idP } }, async (req) => {
    const z1 = await prisma.deliveryZone.delete({ where: { id: req.params.id } });
    await audit(req, 'delete', 'delivery_zone', z1.id, z1, null);
    return { ok: true };
  });
};

export default routes;
