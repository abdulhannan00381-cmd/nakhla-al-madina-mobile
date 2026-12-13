import type { Country, Coupon, Promotion } from '@prisma/client';
import { prisma, type Tx } from '../lib/prisma.js';
import { badRequest, notFound } from '../lib/errors.js';
import { calculateTotals, unitPrice, PriceUnavailableError, type DiscountRule, type PricingContext } from '../lib/pricing.js';
import { newOpaqueToken } from '../lib/security.js';
import { mediaUrls } from '../lib/images.js';
import { pricingContextFor, resolveCountry, variantStock } from './catalog.js';

type Db = Tx | typeof prisma;

export const cartItemInclude = {
  variant: {
    include: {
      groupPrices: true,
      tierPrices: true,
      countryPrices: true,
      product: { include: { images: { orderBy: { sortOrder: 'asc' as const }, take: 1, include: { media: true } }, categories: true } },
    },
  },
};

export async function getCartByToken(token: string, db: Db = prisma) {
  return db.cart.findUnique({ where: { token }, include: { items: { include: cartItemInclude, orderBy: { createdAt: 'asc' } } } });
}

export async function createCart(customerId: number | null, countryCode: string) {
  return prisma.cart.create({ data: { token: newOpaqueToken(), customerId, countryCode } });
}

export function couponToRule(c: Coupon): DiscountRule {
  return { id: c.id, code: c.code, type: c.type, value: c.value, currency: c.currency, minSubtotalMinor: c.minSubtotalMinor, maxDiscountMinor: c.maxDiscountMinor };
}
export function promotionToRule(p: Promotion): DiscountRule {
  return { id: p.id, type: p.type, value: p.value, currency: p.currency, minSubtotalMinor: p.minSubtotalMinor, categoryId: p.categoryId, avocadoOnly: p.avocadoOnly };
}

export async function activePromotions(db: Db = prisma) {
  const now = new Date();
  return db.promotion.findMany({
    where: { isActive: true, AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gte: now } }] }] },
    orderBy: { priority: 'desc' },
  });
}

/** Validates coupon eligibility that depends on the DB (dates, limits, customer). Returns error code or null. */
export async function couponProblem(c: Coupon | null, customerId: number | null, db: Db = prisma): Promise<string | null> {
  if (!c || !c.isActive) return 'INVALID_COUPON';
  const now = new Date();
  if (c.startsAt && c.startsAt > now) return 'COUPON_NOT_STARTED';
  if (c.endsAt && c.endsAt < now) return 'COUPON_EXPIRED';
  if (c.usageLimit != null && c.usedCount >= c.usageLimit) return 'COUPON_USAGE_LIMIT';
  if (customerId != null) {
    if (c.perCustomerLimit != null) {
      const used = await db.couponRedemption.count({ where: { couponId: c.id, customerId } });
      if (used >= c.perCustomerLimit) return 'COUPON_ALREADY_USED';
    }
    if (c.firstOrderOnly) {
      const orders = await db.order.count({ where: { customerId, status: { not: 'CANCELLED' } } });
      if (orders > 0) return 'COUPON_FIRST_ORDER_ONLY';
    }
  }
  return null;
}

export function findZone<T extends { cities: string; isActive: boolean }>(zones: T[], city: string | null | undefined): T | null {
  if (!city) return null;
  const c = city.trim().toLowerCase();
  return zones.find((z) => z.isActive && z.cities.split(',').map((s) => s.trim().toLowerCase()).includes(c)) ?? null;
}

type CartWithItems = NonNullable<Awaited<ReturnType<typeof getCartByToken>>>;

/** Server-side priced view of a cart. Never trusts client-side prices. */
export async function priceCart(cart: CartWithItems, opts: { country?: Country; customerId?: number | null; groupId?: number | null; city?: string | null; db?: Db } = {}) {
  const db = opts.db ?? prisma;
  const country = opts.country ?? (await resolveCountry(cart.countryCode));
  const ctx: PricingContext = await pricingContextFor(country, opts.groupId);
  const zones = await db.deliveryZone.findMany({ where: { countryCode: country.code, isActive: true } });
  const zone = findZone(zones, opts.city);

  const lines = cart.items.map((it) => {
    const v = it.variant;
    const p = v.product;
    const problems: string[] = [];
    let price: ReturnType<typeof unitPrice> | null = null;
    try {
      price = unitPrice(v, it.quantity, ctx);
    } catch (e) {
      if (e instanceof PriceUnavailableError) problems.push('NOT_AVAILABLE_IN_COUNTRY');
      else throw e;
    }
    if (p.status !== 'ACTIVE' || p.deletedAt || !v.isActive) problems.push('UNAVAILABLE');
    const stock = variantStock(v, p.outOfStockBehavior);
    if (!stock.purchasable) problems.push('OUT_OF_STOCK');
    else if (v.trackStock && p.outOfStockBehavior !== 'BACKORDER' && it.quantity > v.stockQty) problems.push('INSUFFICIENT_STOCK');
    if (it.quantity < v.minOrderQty) problems.push('BELOW_MIN_QTY');
    if (v.maxOrderQty != null && it.quantity > v.maxOrderQty) problems.push('ABOVE_MAX_QTY');
    return {
      itemId: it.id,
      variantId: v.id,
      productId: p.id,
      productSlug: p.slug,
      name: p.name,
      variantName: v.name,
      unit: v.unit,
      sku: v.sku,
      isAvocado: p.isAvocado,
      categoryIds: p.categories.map((c) => c.categoryId),
      image: mediaUrls(p.images[0]?.media.storageKey),
      imageKey: p.images[0]?.media.storageKey ?? null,
      quantity: it.quantity,
      minOrderQty: v.minOrderQty,
      maxOrderQty: v.maxOrderQty,
      availableQty: v.trackStock && p.outOfStockBehavior !== 'BACKORDER' ? Math.max(v.stockQty, 0) : null,
      unitPrice: price,
      lineTotalMinor: price ? price.unitMinor * it.quantity : 0,
      problems,
    };
  });

  const currency = ctx.country.pricingMode === 'LOCAL' ? country.localCurrency : 'AED';
  const minorUnit = ctx.country.pricingMode === 'LOCAL' ? country.localMinorUnit : 2;
  const valid = lines.filter((l) => l.problems.length === 0 && l.unitPrice);

  let coupon: Coupon | null = null;
  let couponError: string | null = null;
  if (cart.couponCode) {
    coupon = await db.coupon.findUnique({ where: { code: cart.couponCode } });
    couponError = await couponProblem(coupon, opts.customerId ?? cart.customerId, db);
  }
  const promotions = (await activePromotions(db)).map(promotionToRule);
  const totals = calculateTotals({
    currency,
    lines: valid.map((l) => ({ unitMinor: l.unitPrice!.unitMinor, quantity: l.quantity, isAvocado: l.isAvocado, categoryIds: l.categoryIds })),
    country,
    zoneDeliveryFeeMinor: zone?.deliveryFeeMinor ?? null,
    promotions,
    coupon: coupon && !couponError ? couponToRule(coupon) : null,
  });

  return {
    token: cart.token,
    countryCode: country.code,
    currency,
    minorUnit,
    items: lines,
    itemCount: lines.reduce((s, l) => s + l.quantity, 0),
    couponCode: cart.couponCode,
    couponError: couponError ?? totals.couponError,
    totals,
    hasProblems: lines.some((l) => l.problems.length > 0),
    taxLabel: country.taxLabel,
    taxRateBps: country.taxRateBps,
    taxInclusive: country.taxInclusive,
    deliveryEstimate: country.deliveryEstimate,
    zone: zone ? { id: zone.id, name: zone.name } : null,
  };
}

export type PricedCart = Awaited<ReturnType<typeof priceCart>>;

export async function setItemQuantity(cartId: number, variantId: number, quantity: number, mode: 'set' | 'add') {
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 10000) throw badRequest('INVALID_QUANTITY', 'Invalid quantity');
  const variant = await prisma.productVariant.findUnique({ where: { id: variantId }, include: { product: true } });
  if (!variant || !variant.isActive || variant.product.status !== 'ACTIVE' || variant.product.deletedAt) throw notFound('Product');
  const existing = await prisma.cartItem.findUnique({ where: { cartId_variantId: { cartId, variantId } } });
  let q = mode === 'add' ? (existing?.quantity ?? 0) + quantity : quantity;
  if (q > 0 && q < variant.minOrderQty) q = variant.minOrderQty;
  if (variant.maxOrderQty != null && q > variant.maxOrderQty) q = variant.maxOrderQty;
  if (q === 0) {
    if (existing) await prisma.cartItem.delete({ where: { id: existing.id } });
  } else if (existing) {
    await prisma.cartItem.update({ where: { id: existing.id }, data: { quantity: q } });
  } else {
    await prisma.cartItem.create({ data: { cartId, variantId, quantity: q } });
  }
  await prisma.cart.update({ where: { id: cartId }, data: { updatedAt: new Date(), reminderSentAt: null } });
}

/** Merge a guest cart into the customer's cart on login (quantities are summed). */
export async function mergeCarts(guestToken: string, customerId: number) {
  const guest = await prisma.cart.findUnique({ where: { token: guestToken }, include: { items: true } });
  let target = await prisma.cart.findFirst({ where: { customerId, convertedAt: null }, orderBy: { updatedAt: 'desc' } });
  if (!guest || guest.convertedAt) {
    return target ?? (await createCart(customerId, guest?.countryCode ?? 'AE'));
  }
  if (guest.customerId === customerId) return guest;
  if (guest.customerId && guest.customerId !== customerId) {
    // never merge another customer's cart
    return target ?? (await createCart(customerId, guest.countryCode));
  }
  if (!target) {
    return prisma.cart.update({ where: { id: guest.id }, data: { customerId } });
  }
  for (const it of guest.items) {
    const ex = await prisma.cartItem.findUnique({ where: { cartId_variantId: { cartId: target.id, variantId: it.variantId } } });
    if (ex) await prisma.cartItem.update({ where: { id: ex.id }, data: { quantity: ex.quantity + it.quantity } });
    else await prisma.cartItem.create({ data: { cartId: target.id, variantId: it.variantId, quantity: it.quantity } });
  }
  if (!target.couponCode && guest.couponCode) target = await prisma.cart.update({ where: { id: target.id }, data: { couponCode: guest.couponCode } });
  await prisma.cart.delete({ where: { id: guest.id } });
  return target;
}
