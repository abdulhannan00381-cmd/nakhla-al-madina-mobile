import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Prisma, StockReason } from '@prisma/client';
import { prisma, type Tx } from '../../lib/prisma.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { deleteImageFiles, mediaUrls, processImage } from '../../lib/images.js';
import { parseCsv, sendExport, type Row } from '../../lib/export.js';
import { parseMoney } from '../../lib/money.js';

const idP = z.object({ id: z.coerce.number().int() });
const money = z.number().int().min(0).max(1_000_000_000);
const optDate = z.string().datetime({ offset: true }).nullish().transform((v) => (v ? new Date(v) : null));
const UNITS = ['PIECE', 'KG', 'G', 'BOX', 'TRAY', 'CRATE', 'BUNCH', 'PACK', 'DOZEN', 'CARTON'] as const;

export function slugify(s: string) {
  return s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 200) || 'item';
}
async function uniqueSlug(base: string, model: 'product' | 'category', excludeId?: number) {
  let slug = slugify(base);
  for (let i = 2; ; i++) {
    const hit = model === 'product' ? await prisma.product.findUnique({ where: { slug } }) : await prisma.category.findUnique({ where: { slug } });
    if (!hit || hit.id === excludeId) return slug;
    slug = `${slugify(base)}-${i}`;
  }
}

const variantBody = z.object({
  id: z.number().int().optional(),
  name: z.string().trim().max(120).nullish(),
  sku: z.string().trim().max(80).nullish().transform((v) => v || null),
  barcode: z.string().trim().max(80).nullish().transform((v) => v || null),
  unit: z.enum(UNITS).nullish(),
  unitQuantity: z.number().positive().max(100000).nullish(),
  priceMinor: money,
  compareAtMinor: money.nullish(),
  salePriceMinor: money.nullish(),
  saleStartsAt: optDate,
  saleEndsAt: optDate,
  trackStock: z.boolean().default(false),
  initialStock: z.number().int().min(0).max(10_000_000).optional(),
  lowStockThreshold: z.number().int().min(0).max(100000).default(5),
  minOrderQty: z.number().int().min(1).max(100000).default(1),
  maxOrderQty: z.number().int().min(1).max(100000).nullish(),
  isDefault: z.boolean().default(false),
  isActive: z.boolean().default(true),
  groupPrices: z.array(z.object({ groupId: z.number().int(), priceMinor: money })).default([]),
  tierPrices: z.array(z.object({ groupId: z.number().int().nullish(), minQty: z.number().int().min(2), priceMinor: money })).default([]),
  countryPrices: z.array(z.object({ countryCode: z.string().length(2), priceMinor: money })).default([]),
});

const productBody = z.object({
  name: z.string().trim().min(1).max(200),
  slug: z.string().trim().max(220).optional(),
  shortDescription: z.string().max(2000).nullish(),
  description: z.string().max(20000).nullish(),
  status: z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']).default('DRAFT'),
  isFeatured: z.boolean().default(false),
  isBestSeller: z.boolean().default(false),
  isNewArrival: z.boolean().default(false),
  isAvocado: z.boolean().default(false),
  variety: z.string().trim().max(80).nullish(),
  origin: z.string().trim().max(80).nullish(),
  weightText: z.string().trim().max(120).nullish(),
  packagingText: z.string().trim().max(200).nullish(),
  tags: z.array(z.string().trim().max(40)).max(30).default([]),
  outOfStockBehavior: z.enum(['HIDE', 'SHOW_UNAVAILABLE', 'BACKORDER']).default('SHOW_UNAVAILABLE'),
  categoryIds: z.array(z.number().int()).max(20).default([]),
  primaryCategoryId: z.number().int().nullish(),
  imageMediaIds: z.array(z.number().int()).max(20).default([]),
  relatedIds: z.array(z.number().int()).max(30).default([]),
  variants: z.array(variantBody).min(1).max(50),
});
type ProductBody = z.infer<typeof productBody>;

const adminProductInclude = {
  images: { orderBy: { sortOrder: 'asc' }, include: { media: true } },
  variants: { orderBy: { sortOrder: 'asc' }, include: { groupPrices: true, tierPrices: true, countryPrices: true, priceSchedules: { where: { appliedAt: null }, orderBy: { effectiveAt: 'asc' } } } },
  categories: { include: { category: true } },
  related: { orderBy: { sortOrder: 'asc' }, include: { related: { select: { id: true, name: true, slug: true } } } },
} satisfies Prisma.ProductInclude;

function adminProductDto(p: Prisma.ProductGetPayload<{ include: typeof adminProductInclude }>) {
  return {
    ...p,
    tags: p.tags ? p.tags.split(',').filter(Boolean) : [],
    categoryIds: p.categories.map((c) => c.categoryId),
    categories: p.categories.map((c) => ({ id: c.category.id, name: c.category.name })),
    images: p.images.map((i) => ({ mediaId: i.mediaId, alt: i.media.altText, width: i.media.width, height: i.media.height, ...mediaUrls(i.media.storageKey)! })),
    related: p.related.map((r) => r.related),
    variants: p.variants.map((v) => ({ ...v, unitQuantity: v.unitQuantity ? Number(v.unitQuantity) : null })),
  };
}

async function avocadoCategoryId(tx: Tx | typeof prisma = prisma) {
  return (await tx.category.findFirst({ where: { systemKey: 'avocado' } }))?.id ?? null;
}

async function writeProduct(tx: Tx, req: FastifyRequest, body: ProductBody, existingId?: number) {
  const defaults = body.variants.filter((v) => v.isDefault);
  if (defaults.length > 1) throw badRequest('MULTIPLE_DEFAULT_VARIANTS', 'Only one variant can be the default');
  if (defaults.length === 0) body.variants[0].isDefault = true;
  for (const v of body.variants) {
    if (v.salePriceMinor != null && v.salePriceMinor >= v.priceMinor) throw badRequest('INVALID_SALE_PRICE', 'Sale price must be lower than the regular price');
    if (v.saleStartsAt && v.saleEndsAt && v.saleEndsAt <= v.saleStartsAt) throw badRequest('INVALID_SALE_DATES', 'Sale end must be after sale start');
    if (v.maxOrderQty != null && v.maxOrderQty < v.minOrderQty) throw badRequest('INVALID_QTY_LIMITS', 'Maximum quantity must be at least the minimum');
  }
  const avoId = await avocadoCategoryId(tx);
  const catIds = new Set(body.categoryIds);
  if (avoId) {
    if (body.isAvocado) catIds.add(avoId);
    else catIds.delete(avoId);
  }
  const data = {
    name: body.name,
    slug: await uniqueSlug(body.slug || body.name, 'product', existingId),
    shortDescription: body.shortDescription || null,
    description: body.description || null,
    status: body.status,
    isFeatured: body.isFeatured,
    isBestSeller: body.isBestSeller,
    isNewArrival: body.isNewArrival,
    isAvocado: body.isAvocado,
    variety: body.variety || null,
    origin: body.origin || null,
    weightText: body.weightText || null,
    packagingText: body.packagingText || null,
    tags: body.tags.join(',') || null,
    outOfStockBehavior: body.outOfStockBehavior,
    primaryCategoryId: body.primaryCategoryId ?? body.categoryIds[0] ?? null,
  };
  const product = existingId ? await tx.product.update({ where: { id: existingId }, data }) : await tx.product.create({ data });

  await tx.productCategory.deleteMany({ where: { productId: product.id } });
  if (catIds.size) await tx.productCategory.createMany({ data: [...catIds].map((categoryId) => ({ productId: product.id, categoryId })) });
  await tx.productImage.deleteMany({ where: { productId: product.id } });
  if (body.imageMediaIds.length) await tx.productImage.createMany({ data: [...new Set(body.imageMediaIds)].map((mediaId, i) => ({ productId: product.id, mediaId, sortOrder: i })) });
  await tx.relatedProduct.deleteMany({ where: { productId: product.id } });
  const rel = [...new Set(body.relatedIds)].filter((x) => x !== product.id);
  if (rel.length) await tx.relatedProduct.createMany({ data: rel.map((relatedId, i) => ({ productId: product.id, relatedId, sortOrder: i })) });

  const existingVariants = await tx.productVariant.findMany({ where: { productId: product.id } });
  const keep = new Set<number>();
  for (const [i, v] of body.variants.entries()) {
    const vd = {
      name: v.name || null, sku: v.sku, barcode: v.barcode, unit: v.unit ?? null, unitQuantity: v.unitQuantity ?? null,
      priceMinor: v.priceMinor, compareAtMinor: v.compareAtMinor ?? null, salePriceMinor: v.salePriceMinor ?? null, saleStartsAt: v.saleStartsAt, saleEndsAt: v.saleEndsAt,
      trackStock: v.trackStock, lowStockThreshold: v.lowStockThreshold, minOrderQty: v.minOrderQty, maxOrderQty: v.maxOrderQty ?? null, isDefault: v.isDefault, isActive: v.isActive, sortOrder: i,
    };
    let variantId: number;
    const ex = v.id ? existingVariants.find((e) => e.id === v.id) : undefined;
    if (ex) {
      await tx.productVariant.update({ where: { id: ex.id }, data: vd });
      variantId = ex.id;
    } else {
      const created = await tx.productVariant.create({ data: { ...vd, productId: product.id, stockQty: v.initialStock ?? 0 } });
      variantId = created.id;
      if (v.trackStock && v.initialStock) await tx.inventoryMovement.create({ data: { variantId, delta: v.initialStock, balance: v.initialStock, reason: 'INITIAL', adminUserId: req.admin!.id } });
    }
    keep.add(variantId);
    await tx.groupPrice.deleteMany({ where: { variantId } });
    if (v.groupPrices.length) await tx.groupPrice.createMany({ data: v.groupPrices.map((g) => ({ variantId, groupId: g.groupId, priceMinor: g.priceMinor })) });
    await tx.tierPrice.deleteMany({ where: { variantId } });
    if (v.tierPrices.length) await tx.tierPrice.createMany({ data: v.tierPrices.map((t) => ({ variantId, groupId: t.groupId ?? null, minQty: t.minQty, priceMinor: t.priceMinor })) });
    await tx.countryPrice.deleteMany({ where: { variantId } });
    if (v.countryPrices.length) await tx.countryPrice.createMany({ data: v.countryPrices.map((c) => ({ variantId, countryCode: c.countryCode.toUpperCase(), priceMinor: c.priceMinor })) });
  }
  // Removed variants: deactivate (keeps order history links intact)
  for (const ex of existingVariants) if (!keep.has(ex.id)) await tx.productVariant.update({ where: { id: ex.id }, data: { isActive: false, isDefault: false, sku: null } });
  return product;
}

async function loadAdminProduct(id: number) {
  const p = await prisma.product.findUnique({ where: { id }, include: adminProductInclude });
  if (!p) throw notFound('Product');
  return adminProductDto(p);
}

const routes: FastifyPluginAsyncZod = async (app) => {
  // ═════════════ Products ═════════════
  const listQ = z.object({
    q: z.string().max(100).optional(),
    status: z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED', 'trash', 'all']).default('all'),
    categoryId: z.coerce.number().int().optional(),
    avocado: z.enum(['true', 'false']).optional(),
    stock: z.enum(['low', 'out', 'tracked']).optional(),
    flag: z.enum(['featured', 'best_seller', 'new_arrival', 'on_sale']).optional(),
    sort: z.enum(['name', '-name', 'updated', '-updated', 'price', '-price', 'sales', '-sales']).default('-updated'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(25),
  });

  function productWhere(q: z.infer<typeof listQ>): Prisma.ProductWhereInput {
    const and: Prisma.ProductWhereInput[] = [];
    if (q.status === 'trash') and.push({ deletedAt: { not: null } });
    else {
      and.push({ deletedAt: null });
      if (q.status !== 'all') and.push({ status: q.status });
    }
    if (q.q) and.push({ OR: [{ name: { contains: q.q } }, { slug: { contains: q.q } }, { tags: { contains: q.q } }, { variants: { some: { OR: [{ sku: { contains: q.q } }, { barcode: q.q }] } } }] });
    if (q.categoryId) and.push({ categories: { some: { categoryId: q.categoryId } } });
    if (q.avocado) and.push({ isAvocado: q.avocado === 'true' });
    if (q.flag === 'featured') and.push({ isFeatured: true });
    if (q.flag === 'best_seller') and.push({ isBestSeller: true });
    if (q.flag === 'new_arrival') and.push({ isNewArrival: true });
    if (q.flag === 'on_sale') and.push({ variants: { some: { salePriceMinor: { not: null } } } });
    if (q.stock === 'tracked') and.push({ variants: { some: { trackStock: true } } });
    if (q.stock === 'out') and.push({ variants: { some: { trackStock: true, stockQty: { lte: 0 }, isActive: true } } });
    return { AND: and };
  }

  app.get('/products', { preHandler: app.requireAdmin('products', 'view'), schema: { tags: ['admin-catalog'], querystring: listQ } }, async (req) => {
    const q = req.query;
    const where = productWhere(q);
    const orderBy: Prisma.ProductOrderByWithRelationInput =
      q.sort.endsWith('name') ? { name: q.sort.startsWith('-') ? 'desc' : 'asc' } : q.sort.endsWith('sales') ? { salesCount: q.sort.startsWith('-') ? 'desc' : 'asc' } : { updatedAt: q.sort.startsWith('-') ? 'desc' : 'asc' };
    let rows = await prisma.product.findMany({ where, orderBy, include: { images: { take: 1, orderBy: { sortOrder: 'asc' }, include: { media: true } }, variants: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } }, categories: { include: { category: { select: { name: true } } } } } });
    if (q.stock === 'low') rows = rows.filter((p) => p.variants.some((v) => v.trackStock && v.stockQty > 0 && v.stockQty <= v.lowStockThreshold));
    if (q.sort.endsWith('price')) rows.sort((a, b) => ((a.variants[0]?.priceMinor ?? 0) - (b.variants[0]?.priceMinor ?? 0)) * (q.sort.startsWith('-') ? -1 : 1));
    const total = rows.length;
    const page = rows.slice((q.page - 1) * q.pageSize, q.page * q.pageSize);
    return {
      total, page: q.page, pageSize: q.pageSize,
      items: page.map((p) => {
        const v = p.variants.find((x) => x.isDefault) ?? p.variants[0];
        const tracked = p.variants.filter((x) => x.trackStock);
        return {
          id: p.id, name: p.name, slug: p.slug, status: p.status, deletedAt: p.deletedAt, isAvocado: p.isAvocado, isFeatured: p.isFeatured, isBestSeller: p.isBestSeller, isNewArrival: p.isNewArrival,
          image: mediaUrls(p.images[0]?.media.storageKey)?.thumb ?? null, categories: p.categories.map((c) => c.category.name),
          priceMinor: v?.priceMinor ?? null, salePriceMinor: v?.salePriceMinor ?? null, sku: v?.sku ?? null, variantCount: p.variants.length,
          stock: tracked.length ? tracked.reduce((s, x) => s + x.stockQty, 0) : null, lowStock: tracked.some((x) => x.stockQty <= x.lowStockThreshold), salesCount: p.salesCount, updatedAt: p.updatedAt,
        };
      }),
    };
  });

  app.get('/products/:id', { preHandler: app.requireAdmin('products', 'view'), schema: { tags: ['admin-catalog'], params: idP } }, async (req) => loadAdminProduct(req.params.id));

  app.post('/products', { preHandler: app.requireAdmin('products', 'create'), schema: { tags: ['admin-catalog'], body: productBody } }, async (req) => {
    const p = await prisma.$transaction((tx) => writeProduct(tx, req, req.body), { timeout: 20000 });
    const dto = await loadAdminProduct(p.id);
    await audit(req, 'create', 'product', p.id, null, dto);
    return dto;
  });

  app.put('/products/:id', { preHandler: app.requireAdmin('products', 'edit'), schema: { tags: ['admin-catalog'], params: idP, body: productBody } }, async (req) => {
    const before = await loadAdminProduct(req.params.id);
    await prisma.$transaction((tx) => writeProduct(tx, req, req.body, req.params.id), { timeout: 20000 });
    const after = await loadAdminProduct(req.params.id);
    await audit(req, 'update', 'product', req.params.id, before, after);
    return after;
  });

  app.post('/products/:id/duplicate', { preHandler: app.requireAdmin('products', 'create'), schema: { tags: ['admin-catalog'], params: idP } }, async (req) => {
    const src = await loadAdminProduct(req.params.id);
    const body: ProductBody = productBody.parse({
      ...src, name: `${src.name} (copy)`, slug: undefined, status: 'DRAFT', categoryIds: src.categoryIds, imageMediaIds: src.images.map((i) => i.mediaId), relatedIds: src.related.map((r) => r.id),
      variants: src.variants.filter((v) => v.isActive).map((v) => ({ ...v, id: undefined, sku: null, barcode: null, saleStartsAt: v.saleStartsAt?.toISOString() ?? null, saleEndsAt: v.saleEndsAt?.toISOString() ?? null, initialStock: 0, groupPrices: v.groupPrices, tierPrices: v.tierPrices, countryPrices: v.countryPrices })),
    });
    const p = await prisma.$transaction((tx) => writeProduct(tx, req, body), { timeout: 20000 });
    await audit(req, 'duplicate', 'product', p.id, null, { from: src.id });
    return loadAdminProduct(p.id);
  });

  app.delete('/products/:id', { preHandler: app.requireAdmin('products', 'delete'), schema: { tags: ['admin-catalog'], params: idP } }, async (req) => {
    const p = await prisma.product.update({ where: { id: req.params.id }, data: { deletedAt: new Date() } });
    await audit(req, 'trash', 'product', p.id, { deletedAt: null }, { deletedAt: p.deletedAt });
    return { ok: true };
  });

  app.post('/products/:id/restore', { preHandler: app.requireAdmin('products', 'delete'), schema: { tags: ['admin-catalog'], params: idP } }, async (req) => {
    const p = await prisma.product.update({ where: { id: req.params.id }, data: { deletedAt: null } });
    await audit(req, 'restore', 'product', p.id);
    return { ok: true };
  });

  app.delete('/products/:id/permanent', { preHandler: app.requireAdmin('products', 'delete'), schema: { tags: ['admin-catalog'], params: idP } }, async (req) => {
    const p = await prisma.product.findUnique({ where: { id: req.params.id } });
    if (!p) throw notFound('Product');
    if (!p.deletedAt) throw badRequest('NOT_IN_TRASH', 'Move the product to trash first');
    await prisma.product.delete({ where: { id: p.id } }); // order lines keep their snapshot
    await audit(req, 'delete', 'product', p.id, { name: p.name, slug: p.slug }, null);
    return { ok: true };
  });

  app.post('/products/bulk', {
    preHandler: app.requireAdmin('products', 'edit'),
    schema: { tags: ['admin-catalog'], body: z.object({ ids: z.array(z.number().int()).min(1).max(500), action: z.enum(['activate', 'draft', 'archive', 'trash', 'restore', 'feature', 'unfeature', 'best_seller', 'unbest_seller', 'new_arrival', 'unnew_arrival', 'add_category', 'remove_category', 'price_percent']), categoryId: z.number().int().optional(), percent: z.number().min(-90).max(500).optional() }) },
  }, async (req) => {
    const { ids, action } = req.body;
    const where = { id: { in: ids } };
    const simple: Record<string, Prisma.ProductUpdateManyMutationInput> = {
      activate: { status: 'ACTIVE' }, draft: { status: 'DRAFT' }, archive: { status: 'ARCHIVED' }, trash: { deletedAt: new Date() }, restore: { deletedAt: null },
      feature: { isFeatured: true }, unfeature: { isFeatured: false }, best_seller: { isBestSeller: true }, unbest_seller: { isBestSeller: false }, new_arrival: { isNewArrival: true }, unnew_arrival: { isNewArrival: false },
    };
    if (action === 'trash' || action === 'restore') {
      if (!req.admin!.isSuperAdmin && !(req.admin!.permissions.products ?? []).includes('delete')) throw badRequest('FORBIDDEN', 'You need delete permission');
    }
    if (simple[action]) await prisma.product.updateMany({ where, data: simple[action] });
    else if (action === 'add_category' || action === 'remove_category') {
      if (!req.body.categoryId) throw badRequest('CATEGORY_REQUIRED', 'Choose a category');
      if (action === 'add_category') await prisma.productCategory.createMany({ data: ids.map((productId) => ({ productId, categoryId: req.body.categoryId! })), skipDuplicates: true });
      else await prisma.productCategory.deleteMany({ where: { productId: { in: ids }, categoryId: req.body.categoryId } });
    } else if (action === 'price_percent') {
      if (req.body.percent == null) throw badRequest('PERCENT_REQUIRED', 'Enter a percentage');
      const variants = await prisma.productVariant.findMany({ where: { productId: { in: ids }, isActive: true } });
      await prisma.$transaction(variants.map((v) => prisma.productVariant.update({ where: { id: v.id }, data: { priceMinor: Math.max(1, Math.round((v.priceMinor * (100 + req.body.percent!)) / 100)) } })));
    }
    await audit(req, 'bulk_' + action, 'product', ids.join(',').slice(0, 60), null, req.body);
    return { ok: true, count: ids.length };
  });

  // Scheduled price changes
  app.post('/variants/:id/price-schedules', { preHandler: app.requireAdmin('products', 'edit'), schema: { tags: ['admin-catalog'], params: idP, body: z.object({ newPriceMinor: money.min(1), effectiveAt: z.string().datetime({ offset: true }) }) } }, async (req) => {
    const at = new Date(req.body.effectiveAt);
    if (at <= new Date()) throw badRequest('DATE_IN_PAST', 'Choose a future date and time');
    const s = await prisma.priceSchedule.create({ data: { variantId: req.params.id, newPriceMinor: req.body.newPriceMinor, effectiveAt: at, createdById: req.admin!.id } });
    await audit(req, 'create', 'price_schedule', s.id, null, s);
    return s;
  });
  app.delete('/price-schedules/:id', { preHandler: app.requireAdmin('products', 'edit'), schema: { tags: ['admin-catalog'], params: idP } }, async (req) => {
    const s = await prisma.priceSchedule.delete({ where: { id: req.params.id } });
    await audit(req, 'delete', 'price_schedule', s.id, s, null);
    return { ok: true };
  });

  // CSV export / import
  const CSV_COLS = ['slug', 'name', 'status', 'categories', 'price', 'sale_price', 'sku', 'barcode', 'unit', 'unit_quantity', 'track_stock', 'stock', 'low_stock_threshold', 'min_qty', 'max_qty', 'featured', 'best_seller', 'new_arrival', 'avocado', 'variety', 'origin', 'weight', 'packaging', 'tags', 'short_description'];
  const fmtAed = (m: number | null | undefined) => (m == null ? '' : (m / 100).toFixed(2));

  app.get('/products-export', { preHandler: app.requireAdmin('products', 'export'), schema: { tags: ['admin-catalog'], querystring: listQ.extend({ format: z.enum(['csv', 'xlsx']).default('csv') }) } }, async (req, reply) => {
    const rows = await prisma.product.findMany({ where: productWhere(req.query), include: { variants: { where: { isDefault: true }, take: 1 }, categories: { include: { category: true } } }, orderBy: { name: 'asc' } });
    const out: Row[] = rows.map((p) => {
      const v = p.variants[0];
      return {
        slug: p.slug, name: p.name, status: p.status, categories: p.categories.map((c) => c.category.slug).join('|'), price: fmtAed(v?.priceMinor), sale_price: fmtAed(v?.salePriceMinor), sku: v?.sku, barcode: v?.barcode, unit: v?.unit, unit_quantity: v?.unitQuantity?.toString(),
        track_stock: v?.trackStock, stock: v?.stockQty, low_stock_threshold: v?.lowStockThreshold, min_qty: v?.minOrderQty, max_qty: v?.maxOrderQty, featured: p.isFeatured, best_seller: p.isBestSeller, new_arrival: p.isNewArrival, avocado: p.isAvocado,
        variety: p.variety, origin: p.origin, weight: p.weightText, packaging: p.packagingText, tags: p.tags, short_description: p.shortDescription,
      };
    });
    await audit(req, 'export', 'product', null, null, { count: out.length });
    return sendExport(reply, 'products', req.query.format, out, CSV_COLS);
  });

  app.post('/products-import', { preHandler: app.requireAdmin('products', 'create'), schema: { tags: ['admin-catalog'], querystring: z.object({ dryRun: z.enum(['true', 'false']).default('true') }) } }, async (req) => {
    const file = await req.file();
    if (!file) throw badRequest('FILE_REQUIRED', 'Upload a CSV file');
    const rows = parseCsv((await file.toBuffer()).toString('utf8'));
    if (rows.length > 5000) throw badRequest('TOO_MANY_ROWS', 'Import up to 5000 rows at a time');
    const cats = await prisma.category.findMany();
    const bool = (s: string | undefined, d = false) => (s == null || s === '' ? d : /^(1|true|yes|y)$/i.test(s));
    const results: { row: number; slug: string; action: 'create' | 'update' | 'error'; message?: string; changes?: string[] }[] = [];
    const ops: (() => Promise<unknown>)[] = [];
    for (const [i, r] of rows.entries()) {
      const rowNo = i + 2;
      try {
        if (!r.name) throw new Error('name is required');
        if (!r.price) throw new Error('price is required');
        const price = parseMoney(r.price, 'AED');
        const sale = r.sale_price ? parseMoney(r.sale_price, 'AED') : null;
        const unit = r.unit ? (r.unit.toUpperCase() as (typeof UNITS)[number]) : null;
        if (unit && !UNITS.includes(unit)) throw new Error(`unit must be one of ${UNITS.join(', ')}`);
        const status = (r.status || 'DRAFT').toUpperCase();
        if (!['DRAFT', 'ACTIVE', 'ARCHIVED'].includes(status)) throw new Error('status must be DRAFT, ACTIVE or ARCHIVED');
        const catIds = (r.categories || '').split('|').map((s) => s.trim()).filter(Boolean).map((s) => {
          const c = cats.find((x) => x.slug === s || x.name.toLowerCase() === s.toLowerCase());
          if (!c) throw new Error(`unknown category "${s}"`);
          return c.id;
        });
        const slug = r.slug ? slugify(r.slug) : slugify(r.name);
        const existing = await prisma.product.findUnique({ where: { slug }, include: adminProductInclude });
        const base = existing ? adminProductDto(existing) : null;
        const dv = base?.variants.find((v) => v.isDefault && v.isActive);
        const body = productBody.parse({
          name: r.name, slug, status, isFeatured: bool(r.featured, base?.isFeatured), isBestSeller: bool(r.best_seller, base?.isBestSeller), isNewArrival: bool(r.new_arrival, base?.isNewArrival), isAvocado: bool(r.avocado, base?.isAvocado),
          variety: r.variety ?? base?.variety, origin: r.origin ?? base?.origin, weightText: r.weight ?? base?.weightText, packagingText: r.packaging ?? base?.packagingText,
          tags: r.tags != null ? r.tags.split(',').map((t) => t.trim()).filter(Boolean) : base?.tags ?? [], shortDescription: r.short_description ?? base?.shortDescription, description: base?.description,
          outOfStockBehavior: base?.outOfStockBehavior ?? 'SHOW_UNAVAILABLE', categoryIds: r.categories != null ? catIds : base?.categoryIds ?? [], imageMediaIds: base?.images.map((x) => x.mediaId) ?? [], relatedIds: base?.related.map((x) => x.id) ?? [],
          variants: [
            ...(base?.variants.filter((v) => v.isActive && !v.isDefault).map((v) => ({ ...v, saleStartsAt: v.saleStartsAt?.toISOString() ?? null, saleEndsAt: v.saleEndsAt?.toISOString() ?? null })) ?? []),
            {
              ...(dv ? { ...dv, saleStartsAt: dv.saleStartsAt?.toISOString() ?? null, saleEndsAt: dv.saleEndsAt?.toISOString() ?? null } : {}),
              id: dv?.id, isDefault: true, priceMinor: price, salePriceMinor: sale, sku: r.sku || dv?.sku || null, barcode: r.barcode || dv?.barcode || null, unit: unit ?? dv?.unit ?? null,
              unitQuantity: r.unit_quantity ? Number(r.unit_quantity) : dv?.unitQuantity ?? null, trackStock: bool(r.track_stock, dv?.trackStock ?? false), initialStock: r.stock ? Number(r.stock) : 0,
              lowStockThreshold: r.low_stock_threshold ? Number(r.low_stock_threshold) : dv?.lowStockThreshold ?? 5, minOrderQty: r.min_qty ? Number(r.min_qty) : dv?.minOrderQty ?? 1, maxOrderQty: r.max_qty ? Number(r.max_qty) : dv?.maxOrderQty ?? null,
            },
          ],
        });
        const changes: string[] = [];
        if (base) {
          if (base.name !== body.name) changes.push(`name: ${base.name} → ${body.name}`);
          if (dv?.priceMinor !== price) changes.push(`price: ${fmtAed(dv?.priceMinor)} → ${fmtAed(price)}`);
          if (base.status !== body.status) changes.push(`status: ${base.status} → ${body.status}`);
        }
        results.push({ row: rowNo, slug, action: base ? 'update' : 'create', changes });
        ops.push(async () => {
          const p = await prisma.$transaction((tx) => writeProduct(tx, req, body, base?.id), { timeout: 20000 });
          if (base && dv?.trackStock && r.stock !== undefined && r.stock !== '' && Number(r.stock) !== dv.stockQty) await adjustStock(prisma, req, dv.id, { setTo: Number(r.stock) }, 'CORRECTION', 'CSV import');
          return p;
        });
      } catch (e) {
        results.push({ row: rowNo, slug: r.slug ?? '', action: 'error', message: e instanceof z.ZodError ? e.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ') : (e as Error).message });
      }
    }
    const errors = results.filter((r) => r.action === 'error').length;
    if (req.query.dryRun === 'false') {
      if (errors) throw badRequest('IMPORT_HAS_ERRORS', 'Fix the errors before importing', results.filter((r) => r.action === 'error'));
      for (const op of ops) await op();
      await audit(req, 'import', 'product', null, null, { rows: rows.length, created: results.filter((r) => r.action === 'create').length, updated: results.filter((r) => r.action === 'update').length });
    }
    return { dryRun: req.query.dryRun !== 'false', total: rows.length, created: results.filter((r) => r.action === 'create').length, updated: results.filter((r) => r.action === 'update').length, errors, results };
  });

  // ═════════════ Categories ═════════════
  app.get('/categories', { preHandler: app.requireAdmin('categories', 'view'), schema: { tags: ['admin-catalog'] } }, async () => {
    const cats = await prisma.category.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], include: { image: true, _count: { select: { products: true, children: true } } } });
    return cats.map((c) => ({ id: c.id, parentId: c.parentId, name: c.name, slug: c.slug, description: c.description, imageId: c.imageId, image: mediaUrls(c.image?.storageKey)?.thumb ?? null, sortOrder: c.sortOrder, isEnabled: c.isEnabled, systemKey: c.systemKey, productCount: c._count.products, childCount: c._count.children }));
  });

  const catBody = z.object({ name: z.string().trim().min(1).max(120), slug: z.string().trim().max(140).optional(), description: z.string().max(2000).nullish(), parentId: z.number().int().nullish(), imageId: z.number().int().nullish(), isEnabled: z.boolean().default(true) });

  async function assertNoCycle(id: number, parentId: number | null | undefined) {
    let cur = parentId ?? null;
    while (cur != null) {
      if (cur === id) throw badRequest('CATEGORY_CYCLE', 'A category cannot be placed inside itself');
      cur = (await prisma.category.findUnique({ where: { id: cur }, select: { parentId: true } }))?.parentId ?? null;
    }
  }

  app.post('/categories', { preHandler: app.requireAdmin('categories', 'create'), schema: { tags: ['admin-catalog'], body: catBody } }, async (req) => {
    const max = await prisma.category.aggregate({ _max: { sortOrder: true }, where: { parentId: req.body.parentId ?? null } });
    const c = await prisma.category.create({ data: { ...req.body, slug: await uniqueSlug(req.body.slug || req.body.name, 'category'), sortOrder: (max._max.sortOrder ?? 0) + 1 } });
    await audit(req, 'create', 'category', c.id, null, c);
    return c;
  });

  app.put('/categories/:id', { preHandler: app.requireAdmin('categories', 'edit'), schema: { tags: ['admin-catalog'], params: idP, body: catBody } }, async (req) => {
    const before = await prisma.category.findUnique({ where: { id: req.params.id } });
    if (!before) throw notFound('Category');
    await assertNoCycle(before.id, req.body.parentId);
    const after = await prisma.category.update({ where: { id: before.id }, data: { ...req.body, slug: await uniqueSlug(req.body.slug || req.body.name, 'category', before.id) } });
    await audit(req, 'update', 'category', after.id, before, after);
    return after;
  });

  app.post('/categories/reorder', { preHandler: app.requireAdmin('categories', 'edit'), schema: { tags: ['admin-catalog'], body: z.object({ items: z.array(z.object({ id: z.number().int(), parentId: z.number().int().nullable(), sortOrder: z.number().int() })).max(500) }) } }, async (req) => {
    for (const it of req.body.items) await assertNoCycle(it.id, it.parentId);
    await prisma.$transaction(req.body.items.map((it) => prisma.category.update({ where: { id: it.id }, data: { parentId: it.parentId, sortOrder: it.sortOrder } })));
    await audit(req, 'reorder', 'category', null, null, req.body.items);
    return { ok: true };
  });

  /** Safe delete: refuses when products or sub-categories exist unless reassigned. */
  app.delete('/categories/:id', { preHandler: app.requireAdmin('categories', 'delete'), schema: { tags: ['admin-catalog'], params: idP, querystring: z.object({ reassignTo: z.coerce.number().int().optional() }) } }, async (req) => {
    const c = await prisma.category.findUnique({ where: { id: req.params.id }, include: { _count: { select: { products: true, children: true } } } });
    if (!c) throw notFound('Category');
    if (c.systemKey) throw badRequest('SYSTEM_CATEGORY', 'This collection is used by the app and cannot be deleted. You can disable it instead.');
    if ((c._count.products || c._count.children) && !req.query.reassignTo) {
      throw conflict('CATEGORY_NOT_EMPTY', `This category has ${c._count.products} product(s) and ${c._count.children} sub-category(ies). Choose a category to move them to.`, c._count);
    }
    await prisma.$transaction(async (tx) => {
      if (req.query.reassignTo) {
        const target = req.query.reassignTo;
        if (target === c.id) throw badRequest('INVALID_TARGET', 'Choose a different category');
        const links = await tx.productCategory.findMany({ where: { categoryId: c.id } });
        await tx.productCategory.createMany({ data: links.map((l) => ({ productId: l.productId, categoryId: target })), skipDuplicates: true });
        await tx.product.updateMany({ where: { primaryCategoryId: c.id }, data: { primaryCategoryId: target } });
        await tx.category.updateMany({ where: { parentId: c.id }, data: { parentId: target } });
      }
      await tx.productCategory.deleteMany({ where: { categoryId: c.id } });
      await tx.homeSection.deleteMany({ where: { source: `category:${c.id}` } });
      await tx.category.delete({ where: { id: c.id } });
    });
    await audit(req, 'delete', 'category', c.id, c, null);
    return { ok: true };
  });

  // ═════════════ Media library ═════════════
  app.get('/media', { preHandler: app.requireAdmin('media', 'view'), schema: { tags: ['admin-media'], querystring: z.object({ q: z.string().max(100).optional(), unused: z.enum(['true', 'false']).optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(200).default(48) }) } }, async (req) => {
    const q = req.query;
    const where: Prisma.MediaWhereInput = {
      ...(q.q ? { OR: [{ originalName: { contains: q.q } }, { altText: { contains: q.q } }] } : {}),
      ...(q.unused === 'true' ? { productImages: { none: {} }, categories: { none: {} }, bannersLight: { none: {} }, bannersDark: { none: {} } } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.media.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { _count: { select: { productImages: true, categories: true, bannersLight: true, bannersDark: true } } } }),
      prisma.media.count({ where }),
    ]);
    return {
      total, page: q.page, pageSize: q.pageSize,
      items: rows.map((m) => ({ id: m.id, originalName: m.originalName, altText: m.altText, width: m.width, height: m.height, sizeBytes: m.sizeBytes, createdAt: m.createdAt, urls: mediaUrls(m.storageKey), usageCount: m._count.productImages + m._count.categories + m._count.bannersLight + m._count.bannersDark })),
    };
  });

  app.post('/media', { preHandler: app.requireAdmin('media', 'create'), config: { rateLimit: { max: 60, timeWindow: '1 minute' } }, schema: { tags: ['admin-media'], summary: 'Upload one or more images (multipart, field "file")' } }, async (req) => {
    const created = [];
    for await (const part of req.files()) {
      const buf = await part.toBuffer();
      if (part.file.truncated) throw badRequest('FILE_TOO_LARGE', 'File is too large');
      const meta = await processImage(buf, part.filename);
      const dup = await prisma.media.findFirst({ where: { sha256: meta.sha256 } });
      if (dup) {
        await deleteImageFiles(meta.storageKey);
        created.push({ id: dup.id, urls: mediaUrls(dup.storageKey), duplicate: true, originalName: dup.originalName });
        continue;
      }
      const m = await prisma.media.create({ data: { ...meta, uploadedById: req.admin!.id, altText: part.filename.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').slice(0, 300) } });
      await audit(req, 'create', 'media', m.id, null, { originalName: m.originalName });
      created.push({ id: m.id, urls: mediaUrls(m.storageKey), duplicate: false, originalName: m.originalName });
    }
    if (!created.length) throw badRequest('FILE_REQUIRED', 'Choose at least one image');
    return { items: created };
  });

  app.get('/media/:id', { preHandler: app.requireAdmin('media', 'view'), schema: { tags: ['admin-media'], params: idP } }, async (req) => {
    const m = await prisma.media.findUnique({ where: { id: req.params.id } });
    if (!m) throw notFound('Image');
    return { id: m.id, originalName: m.originalName, altText: m.altText, width: m.width, height: m.height, sizeBytes: m.sizeBytes, createdAt: m.createdAt, urls: mediaUrls(m.storageKey) };
  });
  app.patch('/media/:id', { preHandler: app.requireAdmin('media', 'edit'), schema: { tags: ['admin-media'], params: idP, body: z.object({ altText: z.string().trim().max(300).nullable() }) } }, async (req) => {
    const before = await prisma.media.findUnique({ where: { id: req.params.id } });
    if (!before) throw notFound('Image');
    const m = await prisma.media.update({ where: { id: before.id }, data: { altText: req.body.altText } });
    await audit(req, 'update', 'media', m.id, { altText: before.altText }, { altText: m.altText });
    return { ok: true };
  });

  /** Replace the file but keep the id, so every product/banner using it updates. */
  app.post('/media/:id/replace', { preHandler: app.requireAdmin('media', 'edit'), schema: { tags: ['admin-media'], params: idP } }, async (req) => {
    const before = await prisma.media.findUnique({ where: { id: req.params.id } });
    if (!before) throw notFound('Image');
    const file = await req.file();
    if (!file) throw badRequest('FILE_REQUIRED', 'Choose an image');
    const meta = await processImage(await file.toBuffer(), file.filename);
    const m = await prisma.media.update({ where: { id: before.id }, data: meta });
    await deleteImageFiles(before.storageKey);
    await audit(req, 'replace', 'media', m.id, { originalName: before.originalName }, { originalName: m.originalName });
    return { id: m.id, urls: mediaUrls(m.storageKey) };
  });

  app.delete('/media/:id', { preHandler: app.requireAdmin('media', 'delete'), schema: { tags: ['admin-media'], params: idP } }, async (req) => {
    const m = await prisma.media.findUnique({ where: { id: req.params.id }, include: { productImages: { include: { product: { select: { name: true } } } }, categories: true, bannersLight: true, bannersDark: true } });
    if (!m) throw notFound('Image');
    const used = [...m.productImages.map((p) => `product “${p.product.name}”`), ...m.categories.map((c) => `category “${c.name}”`), ...[...m.bannersLight, ...m.bannersDark].map((b) => `banner “${b.title}”`)];
    const brand = (await prisma.appSetting.findUnique({ where: { key: 'brand' } }))?.value as { logoMediaId?: number } | undefined;
    if (brand?.logoMediaId === m.id) used.push('the app logo');
    if (used.length) throw conflict('MEDIA_IN_USE', `This image is used by ${used.slice(0, 5).join(', ')}${used.length > 5 ? '…' : ''}. Remove it there first.`, used);
    await prisma.media.delete({ where: { id: m.id } });
    await deleteImageFiles(m.storageKey);
    await audit(req, 'delete', 'media', m.id, { originalName: m.originalName }, null);
    return { ok: true };
  });

  // ═════════════ Inventory ═════════════
  app.get('/inventory', { preHandler: app.requireAdmin('inventory', 'view'), schema: { tags: ['admin-inventory'], querystring: z.object({ q: z.string().max(100).optional(), filter: z.enum(['all', 'tracked', 'low', 'out', 'untracked']).default('all'), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(200).default(50) }) } }, async (req) => {
    const q = req.query;
    const rows = await prisma.productVariant.findMany({
      where: {
        isActive: true,
        product: { deletedAt: null },
        ...(q.q ? { OR: [{ product: { name: { contains: q.q } } }, { sku: { contains: q.q } }, { name: { contains: q.q } }] } : {}),
        ...(q.filter === 'untracked' ? { trackStock: false } : q.filter !== 'all' ? { trackStock: true } : {}),
      },
      include: { product: { select: { id: true, name: true, outOfStockBehavior: true, status: true, images: { take: 1, orderBy: { sortOrder: 'asc' }, include: { media: true } } } } },
      orderBy: [{ product: { name: 'asc' } }, { sortOrder: 'asc' }],
    });
    let items = rows;
    if (q.filter === 'low') items = rows.filter((v) => v.stockQty > 0 && v.stockQty <= v.lowStockThreshold);
    if (q.filter === 'out') items = rows.filter((v) => v.stockQty <= 0);
    return {
      total: items.length,
      items: items.slice((q.page - 1) * q.pageSize, q.page * q.pageSize).map((v) => ({
        variantId: v.id, productId: v.product.id, productName: v.product.name, variantName: v.name, sku: v.sku, trackStock: v.trackStock, stockQty: v.stockQty, lowStockThreshold: v.lowStockThreshold,
        outOfStockBehavior: v.product.outOfStockBehavior, status: v.product.status, image: mediaUrls(v.product.images[0]?.media.storageKey)?.thumb ?? null, priceMinor: v.priceMinor,
      })),
    };
  });

  app.post('/inventory/adjust', {
    preHandler: app.requireAdmin('inventory', 'edit'),
    schema: { tags: ['admin-inventory'], body: z.object({ variantId: z.number().int(), delta: z.number().int().min(-1_000_000).max(1_000_000).optional(), setTo: z.number().int().min(0).max(10_000_000).optional(), reason: z.enum(['RESTOCK', 'DAMAGE', 'EXPIRED', 'CORRECTION', 'RETURN']), note: z.string().max(300).optional(), enableTracking: z.boolean().optional() }) },
  }, async (req) => {
    if (req.body.delta == null && req.body.setTo == null) throw badRequest('AMOUNT_REQUIRED', 'Enter a quantity');
    if (req.body.enableTracking) await prisma.productVariant.update({ where: { id: req.body.variantId }, data: { trackStock: true } });
    const v = await adjustStock(prisma, req, req.body.variantId, { delta: req.body.delta, setTo: req.body.setTo }, req.body.reason, req.body.note);
    return { variantId: v.id, stockQty: v.stockQty };
  });

  app.patch('/inventory/:id', { preHandler: app.requireAdmin('inventory', 'edit'), schema: { tags: ['admin-inventory'], params: idP, body: z.object({ trackStock: z.boolean().optional(), lowStockThreshold: z.number().int().min(0).max(100000).optional() }) } }, async (req) => {
    const before = await prisma.productVariant.findUniqueOrThrow({ where: { id: req.params.id } });
    const after = await prisma.productVariant.update({ where: { id: before.id }, data: req.body });
    await audit(req, 'update', 'variant', after.id, { trackStock: before.trackStock, lowStockThreshold: before.lowStockThreshold }, { trackStock: after.trackStock, lowStockThreshold: after.lowStockThreshold });
    return { ok: true };
  });

  app.get('/inventory/:id/history', { preHandler: app.requireAdmin('inventory', 'view'), schema: { tags: ['admin-inventory'], params: idP } }, async (req) => {
    const rows = await prisma.inventoryMovement.findMany({ where: { variantId: req.params.id }, orderBy: { createdAt: 'desc' }, take: 200 });
    const admins = await prisma.adminUser.findMany({ where: { id: { in: rows.map((r) => r.adminUserId).filter((x): x is number => !!x) } }, select: { id: true, name: true } });
    return rows.map((r) => ({ ...r, adminName: admins.find((a) => a.id === r.adminUserId)?.name ?? null }));
  });

  app.get('/inventory-export', { preHandler: app.requireAdmin('inventory', 'export'), schema: { tags: ['admin-inventory'], querystring: z.object({ format: z.enum(['csv', 'xlsx']).default('csv') }) } }, async (req, reply) => {
    const rows = await prisma.productVariant.findMany({ where: { isActive: true, product: { deletedAt: null } }, include: { product: true } });
    return sendExport(reply, 'inventory', req.query.format, rows.map((v) => ({ product: v.product.name, variant: v.name, sku: v.sku, tracked: v.trackStock, stock: v.stockQty, low_stock_threshold: v.lowStockThreshold, price_aed: (v.priceMinor / 100).toFixed(2), stock_value_aed: v.trackStock ? ((v.priceMinor * Math.max(v.stockQty, 0)) / 100).toFixed(2) : '' })));
  });
};

export async function adjustStock(db: Tx | typeof prisma, req: FastifyRequest | null, variantId: number, amt: { delta?: number; setTo?: number }, reason: StockReason, note?: string) {
  const v = await db.productVariant.findUnique({ where: { id: variantId } });
  if (!v) throw notFound('Variant');
  const delta = amt.setTo != null ? amt.setTo - v.stockQty : amt.delta!;
  if (delta === 0) return v;
  const updated = await db.productVariant.update({ where: { id: v.id }, data: { stockQty: { increment: delta } } });
  await db.inventoryMovement.create({ data: { variantId: v.id, delta, balance: updated.stockQty, reason, note: note ?? null, adminUserId: req?.admin?.id ?? null } });
  if (req) await audit(req, 'stock_adjust', 'variant', v.id, { stockQty: v.stockQty }, { stockQty: updated.stockQty, reason, note });
  return updated;
}

export default routes;
