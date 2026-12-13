/**
 * Pricing engine — pure functions, no DB access. Used by cart, checkout and tests.
 *
 * Rules (documented in docs/ARCHITECTURE.md §Pricing):
 *  1. Base price is in AED (website currency).
 *  2. AED-side adjustments: active sale price, customer-group price (or group % discount),
 *     quantity tiers. The LOWEST applicable price wins.
 *  3. Country pricing mode "AED": price shown in AED.
 *     Country pricing mode "LOCAL": a per-country override (absolute, local currency) wins;
 *     otherwise the AED price is converted with the admin-APPROVED exchange rate.
 *     No rate and no override => product is not purchasable in that country.
 */
import { applyBps, convertFromAed } from './money.js';

export interface PricingVariant {
  id: number;
  priceMinor: number;
  salePriceMinor: number | null;
  saleStartsAt: Date | null;
  saleEndsAt: Date | null;
  groupPrices?: { groupId: number; priceMinor: number }[];
  tierPrices?: { groupId: number | null; minQty: number; priceMinor: number }[];
  countryPrices?: { countryCode: string; priceMinor: number }[];
}

export interface PricingCountry {
  code: string;
  pricingMode: string; // 'AED' | 'LOCAL'
  localCurrency: string;
  localMinorUnit: number;
  exchangeRateMicros: number | null;
}

export interface PricingContext {
  country: PricingCountry;
  groupId?: number | null;
  groupDiscountBps?: number;
  now?: Date;
}

export interface UnitPrice {
  currency: string;
  minorUnit: number;
  unitMinor: number;
  /** Regular price in the same currency, when higher than unitMinor (for strike-through). */
  compareAtMinor: number | null;
  onSale: boolean;
}

export class PriceUnavailableError extends Error {
  constructor(public variantId: number, public countryCode: string) {
    super(`Variant ${variantId} has no price for ${countryCode}`);
  }
}

export function pricingCurrency(country: PricingCountry): { currency: string; minorUnit: number } {
  return country.pricingMode === 'LOCAL'
    ? { currency: country.localCurrency, minorUnit: country.localMinorUnit }
    : { currency: 'AED', minorUnit: 2 };
}

export function isSaleActive(v: PricingVariant, now: Date): boolean {
  if (v.salePriceMinor == null) return false;
  if (v.saleStartsAt && now < v.saleStartsAt) return false;
  if (v.saleEndsAt && now > v.saleEndsAt) return false;
  return v.salePriceMinor < v.priceMinor;
}

/** Lowest applicable AED unit price for the given quantity. */
export function aedUnitPrice(v: PricingVariant, qty: number, ctx: PricingContext): { unit: number; onSale: boolean } {
  const now = ctx.now ?? new Date();
  let unit = v.priceMinor;
  let onSale = false;
  if (isSaleActive(v, now)) {
    unit = v.salePriceMinor!;
    onSale = true;
  }
  if (ctx.groupId != null) {
    const gp = v.groupPrices?.find((g) => g.groupId === ctx.groupId);
    if (gp) unit = Math.min(unit, gp.priceMinor);
    else if (ctx.groupDiscountBps && ctx.groupDiscountBps > 0) {
      unit = Math.min(unit, v.priceMinor - applyBps(v.priceMinor, ctx.groupDiscountBps));
    }
  }
  for (const t of v.tierPrices ?? []) {
    if (t.minQty <= qty && (t.groupId == null || t.groupId === ctx.groupId)) unit = Math.min(unit, t.priceMinor);
  }
  return { unit, onSale };
}

export function unitPrice(v: PricingVariant, qty: number, ctx: PricingContext): UnitPrice {
  const { currency, minorUnit } = pricingCurrency(ctx.country);
  const aed = aedUnitPrice(v, qty, ctx);
  if (ctx.country.pricingMode !== 'LOCAL') {
    return {
      currency,
      minorUnit,
      unitMinor: aed.unit,
      compareAtMinor: aed.unit < v.priceMinor ? v.priceMinor : null,
      onSale: aed.onSale,
    };
  }
  const override = v.countryPrices?.find((c) => c.countryCode === ctx.country.code);
  if (override) {
    return { currency, minorUnit, unitMinor: override.priceMinor, compareAtMinor: null, onSale: false };
  }
  const rate = ctx.country.exchangeRateMicros;
  if (!rate) throw new PriceUnavailableError(v.id, ctx.country.code);
  const unitLocal = convertFromAed(aed.unit, rate, minorUnit);
  const regularLocal = convertFromAed(v.priceMinor, rate, minorUnit);
  return {
    currency,
    minorUnit,
    unitMinor: unitLocal,
    compareAtMinor: unitLocal < regularLocal ? regularLocal : null,
    onSale: aed.onSale,
  };
}

// ───────────────────────── Totals ─────────────────────────

export type DiscountKind = 'PERCENT' | 'FIXED' | 'FREE_DELIVERY';

export interface TotalsLine {
  unitMinor: number;
  quantity: number;
  isAvocado?: boolean;
  categoryIds?: number[];
}

export interface TotalsCountry {
  deliveryFeeMinor: number;
  freeDeliveryThresholdMinor: number | null;
  minOrderMinor: number;
  taxRateBps: number;
  taxInclusive: boolean;
  taxOnDelivery: boolean;
}

export interface DiscountRule {
  id?: number;
  code?: string;
  type: DiscountKind;
  value: number; // bps for PERCENT, minor units for FIXED
  currency: string | null;
  minSubtotalMinor: number | null;
  maxDiscountMinor?: number | null;
  categoryId?: number | null;
  avocadoOnly?: boolean;
}

export interface TotalsInput {
  currency: string;
  lines: TotalsLine[];
  country: TotalsCountry;
  zoneDeliveryFeeMinor?: number | null;
  promotions?: DiscountRule[];
  coupon?: DiscountRule | null;
}

export interface Totals {
  currency: string;
  subtotalMinor: number;
  promotionDiscountMinor: number;
  couponDiscountMinor: number;
  discountMinor: number;
  deliveryFeeMinor: number;
  freeDelivery: boolean;
  taxMinor: number;
  totalMinor: number;
  appliedPromotionId: number | null;
  couponApplied: boolean;
  couponError: string | null;
  meetsMinimum: boolean;
  minOrderMinor: number;
  /** amount still needed to reach free delivery (null if not applicable) */
  freeDeliveryRemainingMinor: number | null;
}

function eligibleBase(lines: TotalsLine[], rule: DiscountRule): number {
  return lines
    .filter((l) => (!rule.avocadoOnly || l.isAvocado) && (rule.categoryId == null || (l.categoryIds ?? []).includes(rule.categoryId)))
    .reduce((s, l) => s + l.unitMinor * l.quantity, 0);
}

/** Returns discount amount, or a string error code when the rule cannot apply. */
export function evaluateDiscount(rule: DiscountRule, lines: TotalsLine[], subtotal: number, currency: string): number | string {
  const needsCurrency = rule.type === 'FIXED' || rule.minSubtotalMinor != null;
  if (needsCurrency && rule.currency && rule.currency !== currency) return 'CURRENCY_MISMATCH';
  if (rule.minSubtotalMinor != null && subtotal < rule.minSubtotalMinor) return 'MIN_SUBTOTAL_NOT_MET';
  const base = eligibleBase(lines, rule);
  if (base <= 0) return 'NO_ELIGIBLE_ITEMS';
  let amount = 0;
  if (rule.type === 'PERCENT') amount = applyBps(base, rule.value);
  else if (rule.type === 'FIXED') amount = Math.min(rule.value, base);
  if (rule.maxDiscountMinor != null) amount = Math.min(amount, rule.maxDiscountMinor);
  return amount;
}

export function calculateTotals(input: TotalsInput): Totals {
  const { lines, country, currency } = input;
  const subtotal = lines.reduce((s, l) => s + l.unitMinor * l.quantity, 0);

  // 1. best automatic promotion
  let promoDiscount = 0;
  let promoFreeDelivery = false;
  let appliedPromotionId: number | null = null;
  for (const p of input.promotions ?? []) {
    const r = evaluateDiscount(p, lines, subtotal, currency);
    if (typeof r === 'string') continue;
    if (p.type === 'FREE_DELIVERY') {
      if (!appliedPromotionId && promoDiscount === 0) {
        promoFreeDelivery = true;
        appliedPromotionId = p.id ?? null;
      }
      continue;
    }
    if (r > promoDiscount) {
      promoDiscount = r;
      promoFreeDelivery = false;
      appliedPromotionId = p.id ?? null;
    }
  }

  // 2. coupon on top of remaining amount
  let couponDiscount = 0;
  let couponFreeDelivery = false;
  let couponError: string | null = null;
  if (input.coupon) {
    const r = evaluateDiscount(input.coupon, lines, subtotal, currency);
    if (typeof r === 'string') couponError = r;
    else if (input.coupon.type === 'FREE_DELIVERY') couponFreeDelivery = true;
    else couponDiscount = Math.min(r, subtotal - promoDiscount);
  }

  const discount = Math.min(subtotal, promoDiscount + couponDiscount);
  const afterDiscount = subtotal - discount;

  // 3. delivery
  const baseFee = input.zoneDeliveryFeeMinor ?? country.deliveryFeeMinor;
  const thresholdMet = country.freeDeliveryThresholdMinor != null && afterDiscount >= country.freeDeliveryThresholdMinor;
  const freeDelivery = lines.length > 0 && (thresholdMet || promoFreeDelivery || couponFreeDelivery);
  const deliveryFee = lines.length === 0 || freeDelivery ? 0 : baseFee;

  // 4. tax
  const taxable = afterDiscount + (country.taxOnDelivery ? deliveryFee : 0);
  let tax = 0;
  let total = afterDiscount + deliveryFee;
  if (country.taxRateBps > 0) {
    if (country.taxInclusive) {
      // extract tax contained in the taxable amount
      const net = Number((BigInt(taxable) * 10000n * 2n + BigInt(10000 + country.taxRateBps)) / (2n * BigInt(10000 + country.taxRateBps)));
      tax = taxable - net;
    } else {
      tax = applyBps(taxable, country.taxRateBps);
      total += tax;
    }
  }

  return {
    currency,
    subtotalMinor: subtotal,
    promotionDiscountMinor: promoDiscount,
    couponDiscountMinor: couponDiscount,
    discountMinor: discount,
    deliveryFeeMinor: deliveryFee,
    freeDelivery,
    taxMinor: tax,
    totalMinor: total,
    appliedPromotionId,
    couponApplied: !!input.coupon && couponError === null,
    couponError,
    meetsMinimum: afterDiscount >= country.minOrderMinor,
    minOrderMinor: country.minOrderMinor,
    freeDeliveryRemainingMinor:
      country.freeDeliveryThresholdMinor != null && !thresholdMet ? country.freeDeliveryThresholdMinor - afterDiscount : null,
  };
}
