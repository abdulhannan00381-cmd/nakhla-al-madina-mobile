import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { mediaUrls } from '../../lib/images.js';
import { pushConfigured } from '../../lib/push.js';
import { sendExport } from '../../lib/export.js';
import { resolveAudience, sendNotificationNow } from '../../services/notifications.js';

const idP = z.object({ id: z.coerce.number().int() });
const optDate = z.string().datetime({ offset: true }).nullish().transform((v) => (v ? new Date(v) : null));
const LINK = ['NONE', 'PRODUCT', 'CATEGORY', 'COLLECTION', 'URL'] as const;

function checkDiscount(b: { type: string; value: number; currency?: string | null; minSubtotalMinor?: number | null }) {
  if (b.type === 'PERCENT' && (b.value < 1 || b.value > 10000)) throw badRequest('INVALID_PERCENT', 'Percentage must be between 0.01% and 100%');
  if (b.type === 'FIXED' && (!b.currency || b.value < 1)) throw badRequest('CURRENCY_REQUIRED', 'Fixed discounts need an amount and a currency');
  if (b.minSubtotalMinor != null && !b.currency) throw badRequest('CURRENCY_REQUIRED', 'A minimum spend needs a currency');
}

function linkCheck(b: { linkType: string; linkValue?: string | null }) {
  if (b.linkType === 'URL' && b.linkValue && !/^https:\/\//.test(b.linkValue) && !b.linkValue.startsWith('app://')) throw badRequest('INVALID_URL', 'Links must start with https://');
  if (b.linkType !== 'NONE' && !b.linkValue) throw badRequest('LINK_REQUIRED', 'Choose where the link goes');
}

const routes: FastifyPluginAsyncZod = async (app) => {
  // ═════════════ Coupons ═════════════
  const couponBody = z.object({
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,40}$/, 'Use 3–40 letters, numbers, - or _'),
    description: z.string().max(200).nullish(),
    type: z.enum(['PERCENT', 'FIXED', 'FREE_DELIVERY']),
    value: z.number().int().min(0),
    currency: z.string().length(3).nullish(),
    minSubtotalMinor: z.number().int().min(0).nullish(),
    maxDiscountMinor: z.number().int().min(1).nullish(),
    usageLimit: z.number().int().min(1).nullish(),
    perCustomerLimit: z.number().int().min(1).nullish(),
    startsAt: optDate,
    endsAt: optDate,
    isActive: z.boolean().default(true),
    firstOrderOnly: z.boolean().default(false),
    campaignId: z.number().int().nullish(),
  });

  app.get('/coupons', { preHandler: app.requireAdmin('promotions', 'view'), schema: { tags: ['admin-marketing'], querystring: z.object({ q: z.string().max(40).optional() }) } }, async (req) => {
    const rows = await prisma.coupon.findMany({ where: req.query.q ? { code: { contains: req.query.q.toUpperCase() } } : {}, orderBy: { createdAt: 'desc' }, include: { campaign: { select: { name: true } } } });
    const sums = await prisma.couponRedemption.groupBy({ by: ['couponId', 'currency'], _sum: { amountMinor: true } });
    return rows.map((c) => ({ ...c, discountGiven: sums.filter((s) => s.couponId === c.id).map((s) => ({ currency: s.currency, amountMinor: s._sum.amountMinor ?? 0 })) }));
  });
  app.post('/coupons', { preHandler: app.requireAdmin('promotions', 'create'), schema: { tags: ['admin-marketing'], body: couponBody } }, async (req) => {
    checkDiscount(req.body);
    const c = await prisma.coupon.create({ data: req.body });
    await audit(req, 'create', 'coupon', c.id, null, c);
    return c;
  });
  app.put('/coupons/:id', { preHandler: app.requireAdmin('promotions', 'edit'), schema: { tags: ['admin-marketing'], params: idP, body: couponBody } }, async (req) => {
    checkDiscount(req.body);
    const before = await prisma.coupon.findUniqueOrThrow({ where: { id: req.params.id } });
    const c = await prisma.coupon.update({ where: { id: before.id }, data: req.body });
    await audit(req, 'update', 'coupon', c.id, before, c);
    return c;
  });
  app.delete('/coupons/:id', { preHandler: app.requireAdmin('promotions', 'delete'), schema: { tags: ['admin-marketing'], params: idP } }, async (req) => {
    const c = await prisma.coupon.findUniqueOrThrow({ where: { id: req.params.id }, include: { _count: { select: { redemptions: true } } } });
    if (c._count.redemptions) {
      await prisma.coupon.update({ where: { id: c.id }, data: { isActive: false } });
      await audit(req, 'deactivate', 'coupon', c.id, { isActive: c.isActive }, { isActive: false });
      return { ok: true, deactivated: true, message: 'This code has been used, so it was deactivated instead of deleted to keep order history.' };
    }
    await prisma.coupon.delete({ where: { id: c.id } });
    await audit(req, 'delete', 'coupon', c.id, c, null);
    return { ok: true };
  });

  // ═════════════ Automatic discounts ═════════════
  const promoBody = z.object({
    name: z.string().trim().min(2).max(120),
    type: z.enum(['PERCENT', 'FIXED', 'FREE_DELIVERY']),
    value: z.number().int().min(0),
    currency: z.string().length(3).nullish(),
    minSubtotalMinor: z.number().int().min(0).nullish(),
    categoryId: z.number().int().nullish(),
    avocadoOnly: z.boolean().default(false),
    startsAt: optDate,
    endsAt: optDate,
    isActive: z.boolean().default(true),
    priority: z.number().int().min(0).max(1000).default(0),
    campaignId: z.number().int().nullish(),
  });
  app.get('/promotions', { preHandler: app.requireAdmin('promotions', 'view'), schema: { tags: ['admin-marketing'] } }, async () => prisma.promotion.findMany({ orderBy: [{ isActive: 'desc' }, { priority: 'desc' }, { createdAt: 'desc' }] }));
  app.post('/promotions', { preHandler: app.requireAdmin('promotions', 'create'), schema: { tags: ['admin-marketing'], body: promoBody } }, async (req) => {
    checkDiscount(req.body);
    const p = await prisma.promotion.create({ data: req.body });
    await audit(req, 'create', 'promotion', p.id, null, p);
    return p;
  });
  app.put('/promotions/:id', { preHandler: app.requireAdmin('promotions', 'edit'), schema: { tags: ['admin-marketing'], params: idP, body: promoBody } }, async (req) => {
    checkDiscount(req.body);
    const before = await prisma.promotion.findUniqueOrThrow({ where: { id: req.params.id } });
    const p = await prisma.promotion.update({ where: { id: before.id }, data: req.body });
    await audit(req, 'update', 'promotion', p.id, before, p);
    return p;
  });
  app.delete('/promotions/:id', { preHandler: app.requireAdmin('promotions', 'delete'), schema: { tags: ['admin-marketing'], params: idP } }, async (req) => {
    const p = await prisma.promotion.delete({ where: { id: req.params.id } });
    await audit(req, 'delete', 'promotion', p.id, p, null);
    return { ok: true };
  });

  // ═════════════ Campaigns ═════════════
  const campBody = z.object({ name: z.string().trim().min(2).max(120), description: z.string().max(2000).nullish(), startsAt: optDate, endsAt: optDate, isAvocado: z.boolean().default(false) });
  app.get('/campaigns', { preHandler: app.requireAdmin('promotions', 'view'), schema: { tags: ['admin-marketing'] } }, async () => {
    const rows = await prisma.campaign.findMany({ orderBy: { createdAt: 'desc' }, include: { coupons: { select: { id: true, code: true, usedCount: true } }, promotions: { select: { id: true, name: true } }, banners: { select: { id: true, title: true } } } });
    return rows;
  });
  app.post('/campaigns', { preHandler: app.requireAdmin('promotions', 'create'), schema: { tags: ['admin-marketing'], body: campBody } }, async (req) => {
    const c = await prisma.campaign.create({ data: req.body });
    await audit(req, 'create', 'campaign', c.id, null, c);
    return c;
  });
  app.put('/campaigns/:id', { preHandler: app.requireAdmin('promotions', 'edit'), schema: { tags: ['admin-marketing'], params: idP, body: campBody } }, async (req) => {
    const before = await prisma.campaign.findUniqueOrThrow({ where: { id: req.params.id } });
    const c = await prisma.campaign.update({ where: { id: before.id }, data: req.body });
    await audit(req, 'update', 'campaign', c.id, before, c);
    return c;
  });
  app.delete('/campaigns/:id', { preHandler: app.requireAdmin('promotions', 'delete'), schema: { tags: ['admin-marketing'], params: idP } }, async (req) => {
    const c = await prisma.campaign.delete({ where: { id: req.params.id } });
    await audit(req, 'delete', 'campaign', c.id, c, null);
    return { ok: true };
  });

  // ═════════════ Banners ═════════════
  const bannerBody = z.object({
    placement: z.enum(['home_hero', 'home_promo', 'avocado']),
    title: z.string().trim().min(1).max(160),
    subtitle: z.string().max(300).nullish(),
    buttonLabel: z.string().max(60).nullish(),
    linkType: z.enum(LINK).default('NONE'),
    linkValue: z.string().max(400).nullish(),
    imageId: z.number().int().nullish(),
    imageDarkId: z.number().int().nullish(),
    startsAt: optDate,
    endsAt: optDate,
    isActive: z.boolean().default(true),
    campaignId: z.number().int().nullish(),
  });
  app.get('/banners', { preHandler: app.requireAdmin('content', 'view'), schema: { tags: ['admin-content'], querystring: z.object({ placement: z.string().max(30).optional() }) } }, async (req) => {
    const rows = await prisma.banner.findMany({ where: req.query.placement ? { placement: req.query.placement } : {}, orderBy: [{ placement: 'asc' }, { sortOrder: 'asc' }], include: { image: true, imageDark: true } });
    const now = new Date();
    return rows.map((b) => ({ ...b, image: mediaUrls(b.image?.storageKey), imageDark: mediaUrls(b.imageDark?.storageKey), live: b.isActive && (!b.startsAt || b.startsAt <= now) && (!b.endsAt || b.endsAt >= now) }));
  });
  app.post('/banners', { preHandler: app.requireAdmin('content', 'create'), schema: { tags: ['admin-content'], body: bannerBody } }, async (req) => {
    linkCheck(req.body);
    const max = await prisma.banner.aggregate({ where: { placement: req.body.placement }, _max: { sortOrder: true } });
    const b = await prisma.banner.create({ data: { ...req.body, sortOrder: (max._max.sortOrder ?? 0) + 1 } });
    await audit(req, 'create', 'banner', b.id, null, b);
    return b;
  });
  app.put('/banners/:id', { preHandler: app.requireAdmin('content', 'edit'), schema: { tags: ['admin-content'], params: idP, body: bannerBody } }, async (req) => {
    linkCheck(req.body);
    const before = await prisma.banner.findUniqueOrThrow({ where: { id: req.params.id } });
    const b = await prisma.banner.update({ where: { id: before.id }, data: req.body });
    await audit(req, 'update', 'banner', b.id, before, b);
    return b;
  });
  app.post('/banners/reorder', { preHandler: app.requireAdmin('content', 'edit'), schema: { tags: ['admin-content'], body: z.object({ ids: z.array(z.number().int()).max(200) }) } }, async (req) => {
    await prisma.$transaction(req.body.ids.map((id, i) => prisma.banner.update({ where: { id }, data: { sortOrder: i } })));
    await audit(req, 'reorder', 'banner', null, null, req.body.ids);
    return { ok: true };
  });
  app.delete('/banners/:id', { preHandler: app.requireAdmin('content', 'delete'), schema: { tags: ['admin-content'], params: idP } }, async (req) => {
    const b = await prisma.banner.delete({ where: { id: req.params.id } });
    await audit(req, 'delete', 'banner', b.id, b, null);
    return { ok: true };
  });

  // ═════════════ Push notifications ═════════════
  const notifBody = z.object({
    title: z.string().trim().min(1).max(120),
    body: z.string().trim().min(1).max(400),
    kind: z.enum(['offer', 'new_product', 'avocado', 'announcement']),
    audience: z.string().regex(/^(all|has_orders|no_orders|wholesale|retail|group:[a-z0-9_]+|country:[A-Z]{2}|customers:\d+(,\d+)*)$/),
    linkType: z.enum(LINK).default('NONE'),
    linkValue: z.string().max(400).nullish(),
    scheduledAt: optDate,
  });

  app.get('/notifications', { preHandler: app.requireAdmin('notifications', 'view'), schema: { tags: ['admin-marketing'] } }, async () => ({
    pushConfigured: pushConfigured(),
    items: await prisma.notification.findMany({ where: { kind: { notIn: ['order_status'] } }, orderBy: { createdAt: 'desc' }, take: 200 }),
  }));

  app.post('/notifications/audience-preview', { preHandler: app.requireAdmin('notifications', 'view'), schema: { tags: ['admin-marketing'], body: z.object({ audience: notifBody.shape.audience }) } }, async (req) => {
    const ids = await resolveAudience(req.body.audience);
    const devices = await prisma.pushToken.count({ where: { customerId: { in: ids } } });
    return { customers: ids.length, devices };
  });

  app.post('/notifications', { preHandler: app.requireAdmin('notifications', 'create'), schema: { tags: ['admin-marketing'], body: notifBody.extend({ action: z.enum(['draft', 'schedule', 'send_now']) }) } }, async (req) => {
    linkCheck(req.body);
    const { action, ...data } = req.body;
    if (action === 'schedule' && (!data.scheduledAt || data.scheduledAt <= new Date())) throw badRequest('INVALID_SCHEDULE', 'Choose a future date and time');
    const n = await prisma.notification.create({ data: { ...data, status: action === 'draft' ? 'DRAFT' : action === 'schedule' ? 'SCHEDULED' : 'SENDING', createdById: req.admin!.id } });
    await audit(req, action === 'send_now' ? 'send' : 'create', 'notification', n.id, null, n);
    if (action === 'send_now') return sendNotificationNow(n.id);
    return n;
  });

  app.put('/notifications/:id', { preHandler: app.requireAdmin('notifications', 'edit'), schema: { tags: ['admin-marketing'], params: idP, body: notifBody.extend({ action: z.enum(['draft', 'schedule', 'send_now']) }) } }, async (req) => {
    const before = await prisma.notification.findUnique({ where: { id: req.params.id } });
    if (!before) throw notFound('Notification');
    if (!['DRAFT', 'SCHEDULED', 'CANCELLED'].includes(before.status)) throw badRequest('ALREADY_SENT', 'Sent notifications cannot be edited');
    linkCheck(req.body);
    const { action, ...data } = req.body;
    if (action === 'schedule' && (!data.scheduledAt || data.scheduledAt <= new Date())) throw badRequest('INVALID_SCHEDULE', 'Choose a future date and time');
    const n = await prisma.notification.update({ where: { id: before.id }, data: { ...data, status: action === 'draft' ? 'DRAFT' : action === 'schedule' ? 'SCHEDULED' : 'SENDING' } });
    await audit(req, 'update', 'notification', n.id, before, n);
    if (action === 'send_now') return sendNotificationNow(n.id);
    return n;
  });

  app.post('/notifications/:id/cancel', { preHandler: app.requireAdmin('notifications', 'edit'), schema: { tags: ['admin-marketing'], params: idP } }, async (req) => {
    const r = await prisma.notification.updateMany({ where: { id: req.params.id, status: 'SCHEDULED' }, data: { status: 'CANCELLED' } });
    if (!r.count) throw badRequest('NOT_SCHEDULED', 'Only scheduled notifications can be cancelled');
    await audit(req, 'cancel', 'notification', req.params.id);
    return { ok: true };
  });

  app.delete('/notifications/:id', { preHandler: app.requireAdmin('notifications', 'delete'), schema: { tags: ['admin-marketing'], params: idP } }, async (req) => {
    const n = await prisma.notification.findUniqueOrThrow({ where: { id: req.params.id } });
    if (!['DRAFT', 'CANCELLED'].includes(n.status)) throw badRequest('CANNOT_DELETE', 'Only drafts and cancelled notifications can be deleted');
    await prisma.notification.delete({ where: { id: n.id } });
    await audit(req, 'delete', 'notification', n.id, n, null);
    return { ok: true };
  });

  // Abandoned carts overview
  app.get('/abandoned-carts', { preHandler: app.requireAdmin('promotions', 'view'), schema: { tags: ['admin-marketing'], querystring: z.object({ format: z.enum(['json', 'csv']).default('json') }) } }, async (req, reply) => {
    const since = new Date(Date.now() - 30 * 86400_000);
    const carts = await prisma.cart.findMany({
      where: { customerId: { not: null }, updatedAt: { gte: since, lte: new Date(Date.now() - 3600_000) }, items: { some: {} } } as Prisma.CartWhereInput,
      include: { customer: { select: { id: true, name: true, email: true } }, items: { include: { variant: { include: { product: { select: { name: true } } } } } } },
      orderBy: { updatedAt: 'desc' },
      take: 500,
    });
    const rows = carts.map((c) => ({ cartId: c.id, customerId: c.customer!.id, customer: c.customer!.name, email: c.customer!.email, items: c.items.map((i) => `${i.quantity}× ${i.variant.product.name}`).join(', '), updatedAt: c.updatedAt, reminderSentAt: c.reminderSentAt }));
    if (req.query.format === 'csv') return sendExport(reply, 'abandoned-carts', 'csv', rows);
    return rows;
  });
};

export default routes;
