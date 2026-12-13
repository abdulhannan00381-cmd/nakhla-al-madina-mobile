import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '../../lib/prisma.js';
import { notFound } from '../../lib/errors.js';
import { mediaUrls } from '../../lib/images.js';
import { listProducts, pricingContextFor, productInclude, resolveCountry, SORTS, toProductDto, isHidden, type ListFilters } from '../../services/catalog.js';
import { publicSettings } from '../../services/settings.js';
import { textBundle } from '../../services/texts.js';

const countryQ = z.object({ country: z.string().length(2).optional() });

/** Short shared cache + ETag so admin changes reach the app within a minute without a rebuild. */
function cached(req: FastifyRequest, reply: FastifyReply, body: unknown, maxAge = 30) {
  const json = JSON.stringify(body);
  const etag = `"${createHash('sha1').update(json).digest('base64url')}"`;
  reply.header('ETag', etag).header('Cache-Control', req.headers.authorization ? 'private, no-cache' : `public, max-age=${maxAge}, stale-while-revalidate=60`);
  if (req.headers['if-none-match'] === etag) return reply.status(304).send();
  return reply.type('application/json').send(json);
}

async function ctxFor(req: FastifyRequest, country?: string) {
  const c = await resolveCountry(country ?? (req.headers['x-country'] as string | undefined));
  return pricingContextFor(c, req.customer?.groupId);
}

async function favoriteIdsFor(req: FastifyRequest) {
  if (!req.customer) return undefined;
  const favs = await prisma.favorite.findMany({ where: { customerId: req.customer.id }, select: { productId: true } });
  return new Set(favs.map((f) => f.productId));
}

function bannerDto(b: { id: number; title: string; subtitle: string | null; buttonLabel: string | null; linkType: string; linkValue: string | null; image: { storageKey: string; altText: string | null } | null; imageDark: { storageKey: string } | null }) {
  return { id: b.id, title: b.title, subtitle: b.subtitle, buttonLabel: b.buttonLabel, linkType: b.linkType, linkValue: b.linkValue, image: mediaUrls(b.image?.storageKey), imageDark: mediaUrls(b.imageDark?.storageKey), alt: b.image?.altText ?? b.title };
}

async function activeBanners(placement: string) {
  const now = new Date();
  const rows = await prisma.banner.findMany({
    where: { placement, isActive: true, AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gte: now } }] }] },
    orderBy: { sortOrder: 'asc' },
    include: { image: true, imageDark: true },
  });
  return rows.map(bannerDto);
}

/** Categories with the number of visible products in their subtree. */
async function categoryTree() {
  const cats = await prisma.category.findMany({ where: { isEnabled: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], include: { image: true } });
  const products = await prisma.product.findMany({ where: { status: 'ACTIVE', deletedAt: null }, include: productInclude });
  const visible = products.filter((p) => !isHidden(p));
  const direct = new Map<number, Set<number>>();
  for (const p of visible) for (const pc of p.categories) {
    if (!direct.has(pc.categoryId)) direct.set(pc.categoryId, new Set());
    direct.get(pc.categoryId)!.add(p.id);
  }
  const subtree = (id: number): Set<number> => {
    const s = new Set(direct.get(id) ?? []);
    for (const c of cats) if (c.parentId === id) for (const x of subtree(c.id)) s.add(x);
    return s;
  };
  return cats.map((c) => ({ id: c.id, parentId: c.parentId, name: c.name, slug: c.slug, description: c.description, image: mediaUrls(c.image?.storageKey), systemKey: c.systemKey, productCount: subtree(c.id).size }));
}

const routes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('preHandler', app.optionalCustomer);

  app.get('/bootstrap', { schema: { tags: ['public'], summary: 'Settings, texts, countries, categories and published pages', querystring: z.object({ locale: z.string().max(8).default('en') }) } }, async (req, reply) => {
    const [settings, texts, countries, categories, pages] = await Promise.all([
      publicSettings(),
      textBundle(req.query.locale),
      prisma.country.findMany({ where: { isEnabled: true }, orderBy: { sortOrder: 'asc' } }),
      categoryTree(),
      prisma.page.findMany({ where: { status: 'PUBLISHED' }, select: { slug: true, title: true } }),
    ]);
    return cached(req, reply, {
      settings,
      texts,
      locale: req.query.locale,
      countries: countries.map((c) => ({
        code: c.code, name: c.name, currency: c.pricingMode === 'LOCAL' ? c.localCurrency : 'AED', minorUnit: c.pricingMode === 'LOCAL' ? c.localMinorUnit : 2,
        deliveryFeeMinor: c.deliveryFeeMinor, freeDeliveryThresholdMinor: c.freeDeliveryThresholdMinor, minOrderMinor: c.minOrderMinor,
        taxLabel: c.taxLabel, taxRateBps: c.taxRateBps, taxInclusive: c.taxInclusive, deliveryEstimate: c.deliveryEstimate, codEnabled: c.codEnabled, cardEnabled: c.cardEnabled,
      })),
      categories: categories.filter((c) => c.productCount > 0),
      pages,
    });
  });

  app.get('/home', { schema: { tags: ['public'], summary: 'Home screen sections built in the dashboard (empty sections omitted)', querystring: countryQ } }, async (req, reply) => {
    const ctx = await ctxFor(req, req.query.country);
    const favs = await favoriteIdsFor(req);
    const sections = await prisma.homeSection.findMany({ where: { isEnabled: true }, orderBy: { sortOrder: 'asc' } });
    const out: unknown[] = [];
    for (const s of sections) {
      const base = { id: s.id, type: s.type, title: s.title, subtitle: s.subtitle, layout: s.layout };
      if (s.type === 'hero') {
        const banners = await activeBanners('home_hero');
        if (banners.length) out.push({ ...base, banners });
      } else if (s.type === 'promo_banners') {
        const banners = await activeBanners('home_promo');
        if (banners.length) out.push({ ...base, banners });
      } else if (s.type === 'avocado_spotlight') {
        const { items, total } = await listProducts({ flag: 'avocado', pageSize: s.maxItems }, ctx, favs);
        if (items.length) {
          const collection = await prisma.category.findFirst({ where: { systemKey: 'avocado', isEnabled: true } });
          out.push({ ...base, products: items, total, banners: await activeBanners('avocado'), seeAll: collection ? { type: 'category', slug: collection.slug } : { type: 'flag', value: 'avocado' } });
        }
      } else if (s.type === 'categories') {
        const cats = (await categoryTree()).filter((c) => c.parentId == null && c.productCount > 0);
        if (cats.length) out.push({ ...base, categories: cats });
      } else if (s.type === 'products') {
        const f: ListFilters = { pageSize: s.maxItems };
        let seeAll: unknown = null;
        if (s.source?.startsWith('category:')) {
          const cat = await prisma.category.findUnique({ where: { id: Number(s.source.slice(9)) } });
          if (!cat || !cat.isEnabled) continue;
          f.categorySlug = cat.slug;
          seeAll = { type: 'category', slug: cat.slug };
        } else if (s.source?.startsWith('flag:')) {
          f.flag = s.source.slice(5) as ListFilters['flag'];
          seeAll = { type: 'flag', value: f.flag };
        } else if (s.source === 'manual') {
          f.ids = ((s.productIds as number[] | null) ?? []).filter(Number.isInteger);
          if (!f.ids.length) continue;
        }
        const { items, total } = await listProducts(f, ctx, favs);
        if (items.length) out.push({ ...base, products: items, total, seeAll: total > items.length ? seeAll : null });
      } else if (s.type === 'recently_viewed') {
        if (!req.customer) continue;
        const rv = await prisma.recentlyViewed.findMany({ where: { customerId: req.customer.id }, orderBy: { viewedAt: 'desc' }, take: s.maxItems });
        if (!rv.length) continue;
        const { items } = await listProducts({ ids: rv.map((r) => r.productId), pageSize: s.maxItems }, ctx, favs);
        if (items.length) out.push({ ...base, products: items });
      }
    }
    return cached(req, reply, { sections: out, currency: ctx.country.pricingMode === 'LOCAL' ? ctx.country.localCurrency : 'AED' });
  });

  app.get('/categories', { schema: { tags: ['public'] } }, async (req, reply) => cached(req, reply, { categories: (await categoryTree()).filter((c) => c.productCount > 0) }));

  app.get(
    '/products',
    {
      schema: {
        tags: ['public'],
        summary: 'Product listing with search, sort and filters',
        querystring: z.object({
          q: z.string().max(80).optional(),
          category: z.string().max(140).optional(),
          flag: z.enum(['featured', 'best_seller', 'new_arrival', 'on_sale', 'avocado']).optional(),
          ids: z.string().regex(/^\d+(,\d+)*$/).optional(),
          sort: z.enum(SORTS).default('default'),
          minPrice: z.coerce.number().int().min(0).optional(),
          maxPrice: z.coerce.number().int().min(0).optional(),
          available: z.enum(['true', 'false']).optional(),
          onSale: z.enum(['true', 'false']).optional(),
          variety: z.string().max(80).optional(),
          origin: z.string().max(80).optional(),
          page: z.coerce.number().int().min(1).default(1),
          pageSize: z.coerce.number().int().min(1).max(100).default(20),
          country: z.string().length(2).optional(),
        }),
      },
    },
    async (req, reply) => {
      const q = req.query;
      const ctx = await ctxFor(req, q.country);
      const res = await listProducts(
        {
          q: q.q, categorySlug: q.category, flag: q.flag, ids: q.ids?.split(',').map(Number), sort: q.sort,
          minPriceMinor: q.minPrice, maxPriceMinor: q.maxPrice, availableOnly: q.available === 'true', onSaleOnly: q.onSale === 'true',
          variety: q.variety, origin: q.origin, page: q.page, pageSize: q.pageSize,
        },
        ctx,
        await favoriteIdsFor(req),
      );
      // facets for avocado collection filters
      const facets = q.flag === 'avocado' || q.category
        ? await prisma.product.findMany({ where: { status: 'ACTIVE', deletedAt: null, isAvocado: true }, select: { variety: true, origin: true } })
        : [];
      return cached(req, reply, {
        ...res,
        currency: ctx.country.pricingMode === 'LOCAL' ? ctx.country.localCurrency : 'AED',
        facets: { varieties: [...new Set(facets.map((f) => f.variety).filter(Boolean))], origins: [...new Set(facets.map((f) => f.origin).filter(Boolean))] },
      });
    },
  );

  app.get('/products/:slug', { schema: { tags: ['public'], params: z.object({ slug: z.string().max(220) }), querystring: countryQ } }, async (req, reply) => {
    const p = await prisma.product.findUnique({ where: { slug: req.params.slug }, include: productInclude });
    if (!p || isHidden(p)) throw notFound('Product');
    const ctx = await ctxFor(req, req.query.country);
    const favs = await favoriteIdsFor(req);
    const rel = await prisma.relatedProduct.findMany({ where: { productId: p.id }, orderBy: { sortOrder: 'asc' } });
    let related = (await listProducts(rel.length ? { ids: rel.map((r) => r.relatedId), pageSize: 12 } : { categorySlug: p.categories[0]?.category.slug, pageSize: 13 }, ctx, favs)).items.filter((x) => x.id !== p.id).slice(0, 12);
    if (!rel.length && !p.categories.length) related = [];
    if (req.customer) {
      await prisma.recentlyViewed.upsert({ where: { customerId_productId: { customerId: req.customer.id, productId: p.id } }, create: { customerId: req.customer.id, productId: p.id }, update: { viewedAt: new Date() } });
    }
    const canReview = req.customer
      ? (await prisma.orderItem.count({ where: { productId: p.id, order: { customerId: req.customer.id, status: 'DELIVERED' } } })) > 0 &&
        (await prisma.review.count({ where: { productId: p.id, customerId: req.customer.id } })) === 0
      : false;
    return cached(req, reply, { product: toProductDto(p, ctx, { full: true, favoriteIds: favs }), related, canReview });
  });

  app.get('/products/:slug/reviews', { schema: { tags: ['public'], params: z.object({ slug: z.string() }), querystring: z.object({ page: z.coerce.number().int().min(1).default(1) }) } }, async (req) => {
    const p = await prisma.product.findUnique({ where: { slug: req.params.slug } });
    if (!p) throw notFound('Product');
    const where = { productId: p.id, status: 'APPROVED' as const };
    const [items, total] = await Promise.all([
      prisma.review.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (req.query.page - 1) * 20, take: 20, include: { customer: { select: { name: true } } } }),
      prisma.review.count({ where }),
    ]);
    return {
      total,
      average: p.ratingCount ? p.ratingAvg / 100 : null,
      items: items.map((r) => ({ id: r.id, rating: r.rating, title: r.title, body: r.body, author: r.customer.name.split(' ')[0], verified: true, createdAt: r.createdAt })),
    };
  });

  app.get('/pages/:slug', { schema: { tags: ['public'], params: z.object({ slug: z.string().max(60) }) } }, async (req, reply) => {
    const p = await prisma.page.findUnique({ where: { slug: req.params.slug } });
    if (!p || p.status !== 'PUBLISHED' || !p.publishedHtml) throw notFound('Page');
    return cached(req, reply, { slug: p.slug, title: p.title, html: p.publishedHtml, updatedAt: p.publishedAt }, 300);
  });

  app.get('/countries/:code/delivery', { schema: { tags: ['public'], summary: 'Delivery zones, slots and available dates', params: z.object({ code: z.string().length(2) }), querystring: z.object({ city: z.string().max(80).optional() }) } }, async (req) => {
    const country = await prisma.country.findFirst({ where: { code: req.params.code.toUpperCase(), isEnabled: true }, include: { zones: { where: { isActive: true } } } });
    if (!country) throw notFound('Country');
    const now = new Date();
    const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const zones = country.zones.map((z) => {
      const weekdays = (z.weekdays as number[]) ?? [];
      const dates: string[] = [];
      for (let d = z.leadDays; d <= z.maxDaysAhead; d++) {
        const dt = new Date(today + d * 86400_000);
        if (!weekdays.length || weekdays.includes(dt.getUTCDay())) dates.push(dt.toISOString().slice(0, 10));
      }
      return { id: z.id, name: z.name, cities: z.cities.split(',').map((c) => c.trim()).filter(Boolean), slots: z.slots as string[], dates, deliveryFeeMinor: z.deliveryFeeMinor };
    });
    return { country: country.code, deliveryEstimate: country.deliveryEstimate, zones, requiresZone: zones.length > 0 };
  });
};

export default routes;
