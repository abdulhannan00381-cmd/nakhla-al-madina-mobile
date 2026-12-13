import type { Country, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { mediaUrls } from '../lib/images.js';
import { unitPrice, PriceUnavailableError, type PricingContext } from '../lib/pricing.js';

export const productInclude = {
  images: { orderBy: { sortOrder: 'asc' }, include: { media: true } },
  variants: {
    where: { isActive: true },
    orderBy: { sortOrder: 'asc' },
    include: { groupPrices: true, tierPrices: true, countryPrices: true },
  },
  categories: { include: { category: { select: { id: true, name: true, slug: true, isEnabled: true, systemKey: true } } } },
} satisfies Prisma.ProductInclude;

export type ProductWithRelations = Prisma.ProductGetPayload<{ include: typeof productInclude }>;

export async function resolveCountry(code?: string | null): Promise<Country> {
  const wanted = (code ?? 'AE').toUpperCase().slice(0, 2);
  const c = await prisma.country.findFirst({ where: { code: wanted, isEnabled: true } });
  if (c) return c;
  const ae = await prisma.country.findFirst({ where: { isEnabled: true }, orderBy: { sortOrder: 'asc' } });
  if (!ae) throw new Error('No enabled countries configured');
  return ae;
}

export async function pricingContextFor(country: Country, customerGroupId?: number | null): Promise<PricingContext> {
  let groupDiscountBps = 0;
  let groupId = customerGroupId ?? null;
  if (groupId == null) {
    const def = await prisma.customerGroup.findFirst({ where: { isDefault: true } });
    groupId = def?.id ?? null;
  }
  if (groupId != null) {
    const g = await prisma.customerGroup.findUnique({ where: { id: groupId } });
    groupDiscountBps = g?.discountBps ?? 0;
  }
  return { country, groupId, groupDiscountBps, now: new Date() };
}

export type StockState = 'in_stock' | 'low_stock' | 'out_of_stock' | 'backorder';

export function variantStock(v: { trackStock: boolean; stockQty: number; lowStockThreshold: number }, behavior: string): { state: StockState; purchasable: boolean } {
  if (!v.trackStock) return { state: 'in_stock', purchasable: true };
  if (v.stockQty <= 0) return behavior === 'BACKORDER' ? { state: 'backorder', purchasable: true } : { state: 'out_of_stock', purchasable: false };
  if (v.stockQty <= v.lowStockThreshold) return { state: 'low_stock', purchasable: true };
  return { state: 'in_stock', purchasable: true };
}

export function isHidden(p: ProductWithRelations): boolean {
  if (p.status !== 'ACTIVE' || p.deletedAt) return true;
  if (p.variants.length === 0) return true;
  if (p.outOfStockBehavior === 'HIDE') {
    return p.variants.every((v) => v.trackStock && v.stockQty <= 0);
  }
  return false;
}

export function toProductDto(p: ProductWithRelations, ctx: PricingContext, opts: { full?: boolean; favoriteIds?: Set<number> } = {}) {
  const variants = p.variants.map((v) => {
    let price: ReturnType<typeof unitPrice> | null = null;
    try {
      price = unitPrice(v, v.minOrderQty, ctx);
    } catch (e) {
      if (!(e instanceof PriceUnavailableError)) throw e;
    }
    const stock = variantStock(v, p.outOfStockBehavior);
    return {
      id: v.id,
      name: v.name,
      sku: v.sku,
      unit: v.unit,
      unitQuantity: v.unitQuantity ? Number(v.unitQuantity) : null,
      price,
      stockState: stock.state,
      stockQty: v.trackStock && v.stockQty <= v.lowStockThreshold ? Math.max(v.stockQty, 0) : null,
      purchasable: stock.purchasable && price !== null,
      minOrderQty: v.minOrderQty,
      maxOrderQty: v.maxOrderQty,
      isDefault: v.isDefault,
      tiers: opts.full
        ? v.tierPrices
            .filter((t) => t.groupId == null || t.groupId === ctx.groupId)
            .sort((a, b) => a.minQty - b.minQty)
            .map((t) => {
              try {
                return { minQty: t.minQty, price: unitPrice(v, t.minQty, ctx) };
              } catch {
                return null;
              }
            })
            .filter(Boolean)
        : undefined,
    };
  });
  const main = variants.find((v) => v.isDefault) ?? variants[0];
  const cats = p.categories.filter((c) => c.category.isEnabled).map((c) => ({ id: c.category.id, name: c.category.name, slug: c.category.slug }));
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    shortDescription: p.shortDescription,
    description: opts.full ? p.description : undefined,
    weightText: p.weightText,
    packagingText: p.packagingText,
    variety: p.variety,
    origin: p.origin,
    tags: p.tags ? p.tags.split(',').map((t) => t.trim()).filter(Boolean) : [],
    isAvocado: p.isAvocado,
    isFeatured: p.isFeatured,
    isBestSeller: p.isBestSeller,
    isNewArrival: p.isNewArrival,
    category: cats.find((c) => c.id === p.primaryCategoryId) ?? cats[0] ?? null,
    categories: cats,
    images: p.images.map((i) => ({ id: i.media.id, alt: i.media.altText ?? p.name, width: i.media.width, height: i.media.height, ...mediaUrls(i.media.storageKey)! })),
    price: main?.price ?? null,
    stockState: main?.stockState ?? 'out_of_stock',
    purchasable: variants.some((v) => v.purchasable),
    defaultVariantId: main?.id ?? null,
    variants,
    rating: p.ratingCount > 0 ? { average: p.ratingAvg / 100, count: p.ratingCount } : null,
    isFavorite: opts.favoriteIds ? opts.favoriteIds.has(p.id) : undefined,
    createdAt: p.createdAt,
  };
}

export type ProductDto = ReturnType<typeof toProductDto>;

export const SORTS = ['default', 'popularity', 'rating', 'latest', 'price_asc', 'price_desc', 'title_asc', 'title_desc'] as const;
export type Sort = (typeof SORTS)[number];

export interface ListFilters {
  q?: string;
  categorySlug?: string;
  flag?: 'featured' | 'best_seller' | 'new_arrival' | 'on_sale' | 'avocado';
  ids?: number[];
  minPriceMinor?: number;
  maxPriceMinor?: number;
  availableOnly?: boolean;
  onSaleOnly?: boolean;
  variety?: string;
  origin?: string;
  sort?: Sort;
  page?: number;
  pageSize?: number;
}

/** Category slug → that category plus all descendant ids. */
async function categoryTreeIds(slug: string): Promise<number[] | null> {
  const all = await prisma.category.findMany({ select: { id: true, parentId: true, slug: true, isEnabled: true } });
  const root = all.find((c) => c.slug === slug && c.isEnabled);
  if (!root) return null;
  const ids = [root.id];
  for (let i = 0; i < ids.length; i++) for (const c of all) if (c.parentId === ids[i] && c.isEnabled) ids.push(c.id);
  return ids;
}

export async function listProducts(f: ListFilters, ctx: PricingContext, favoriteIds?: Set<number>) {
  const where: Prisma.ProductWhereInput = { status: 'ACTIVE', deletedAt: null };
  const and: Prisma.ProductWhereInput[] = [];
  if (f.q) {
    const q = f.q.trim().slice(0, 80);
    and.push({ OR: [{ name: { contains: q } }, { tags: { contains: q } }, { variety: { contains: q } }, { origin: { contains: q } }, { categories: { some: { category: { name: { contains: q } } } } }] });
  }
  if (f.categorySlug) {
    const ids = await categoryTreeIds(f.categorySlug);
    if (!ids) return { items: [], total: 0, page: 1, pageSize: f.pageSize ?? 20 };
    and.push({ categories: { some: { categoryId: { in: ids } } } });
  }
  if (f.ids?.length) and.push({ id: { in: f.ids } });
  if (f.flag === 'featured') and.push({ isFeatured: true });
  if (f.flag === 'best_seller') and.push({ isBestSeller: true });
  if (f.flag === 'new_arrival') and.push({ isNewArrival: true });
  if (f.flag === 'avocado') and.push({ isAvocado: true });
  if (f.variety) and.push({ variety: f.variety });
  if (f.origin) and.push({ origin: f.origin });
  if (and.length) where.AND = and;

  const rows = await prisma.product.findMany({ where, include: productInclude, take: 2000 });
  let items = rows.filter((p) => !isHidden(p)).map((p) => toProductDto(p, ctx, { favoriteIds }));

  if (f.flag === 'on_sale' || f.onSaleOnly) items = items.filter((p) => p.price?.onSale || p.variants.some((v) => v.price?.onSale));
  if (f.availableOnly) items = items.filter((p) => p.purchasable);
  if (f.minPriceMinor != null) items = items.filter((p) => p.price && p.price.unitMinor >= f.minPriceMinor!);
  if (f.maxPriceMinor != null) items = items.filter((p) => p.price && p.price.unitMinor <= f.maxPriceMinor!);

  const byId = new Map(rows.map((r) => [r.id, r]));
  const priceOf = (p: ProductDto) => p.price?.unitMinor ?? Number.MAX_SAFE_INTEGER;
  const name = (a: ProductDto, b: ProductDto) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
  const sort = f.sort ?? 'default';
  const cmp: Record<Sort, (a: ProductDto, b: ProductDto) => number> = {
    default: (a, b) => Number(b.isAvocado) - Number(a.isAvocado) || Number(b.isFeatured) - Number(a.isFeatured) || name(a, b),
    popularity: (a, b) => byId.get(b.id)!.salesCount - byId.get(a.id)!.salesCount || name(a, b),
    rating: (a, b) => byId.get(b.id)!.ratingAvg - byId.get(a.id)!.ratingAvg || byId.get(b.id)!.ratingCount - byId.get(a.id)!.ratingCount || name(a, b),
    latest: (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id,
    price_asc: (a, b) => priceOf(a) - priceOf(b) || name(a, b),
    price_desc: (a, b) => priceOf(b) - priceOf(a) || name(a, b),
    title_asc: name,
    title_desc: (a, b) => name(b, a),
  };
  if (f.ids?.length && sort === 'default') {
    const order = new Map(f.ids.map((id, i) => [id, i]));
    items.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  } else items.sort(cmp[sort]);

  const pageSize = Math.min(Math.max(f.pageSize ?? 20, 1), 100);
  const page = Math.max(f.page ?? 1, 1);
  return { items: items.slice((page - 1) * pageSize, page * pageSize), total: items.length, page, pageSize };
}
