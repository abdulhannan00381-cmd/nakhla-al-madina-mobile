import { describe, expect, it } from 'vitest';
import { applyBps, convertFromAed, formatMoney, parseMoney, divRoundHalfUp } from '../src/lib/money.js';
import { calculateTotals, unitPrice, PriceUnavailableError, type PricingCountry, type PricingVariant } from '../src/lib/pricing.js';

const AE: PricingCountry = { code: 'AE', pricingMode: 'AED', localCurrency: 'AED', localMinorUnit: 2, exchangeRateMicros: null };
const OM_AED: PricingCountry = { code: 'OM', pricingMode: 'AED', localCurrency: 'OMR', localMinorUnit: 3, exchangeRateMicros: null };
const OM_LOCAL: PricingCountry = { ...OM_AED, pricingMode: 'LOCAL', exchangeRateMicros: 104_800 }; // 1 AED = 0.1048 OMR
const KW_NO_RATE: PricingCountry = { code: 'KW', pricingMode: 'LOCAL', localCurrency: 'KWD', localMinorUnit: 3, exchangeRateMicros: null };

const avocado: PricingVariant = { id: 1, priceMinor: 2000, salePriceMinor: null, saleStartsAt: null, saleEndsAt: null };

describe('money', () => {
  it('rounds half up', () => {
    expect(divRoundHalfUp(5n, 2n)).toBe(3n);
    expect(divRoundHalfUp(4n, 3n)).toBe(1n);
    expect(applyBps(999, 500)).toBe(50); // 49.95 -> 50
    expect(applyBps(2000, 1000)).toBe(200);
  });
  it('converts AED to 3-decimal currencies without floats', () => {
    expect(convertFromAed(2000, 104_800, 3)).toBe(2096); // AED 20.00 -> OMR 2.096
    expect(convertFromAed(14000, 83_600, 3)).toBe(11704); // AED 140 -> KWD 11.704
    expect(convertFromAed(300, 990_000, 2)).toBe(297); // AED 3.00 -> QAR 2.97
  });
  it('formats and parses', () => {
    expect(formatMoney(2000, 'AED')).toBe('AED 20.00');
    expect(formatMoney(1250, 'OMR')).toBe('OMR 1.250');
    expect(formatMoney(123456789, 'AED')).toBe('AED 1,234,567.89');
    expect(formatMoney(5, 'KWD')).toBe('KWD 0.005');
    expect(parseMoney('20', 'AED')).toBe(2000);
    expect(parseMoney('1.25', 'BHD')).toBe(1250);
    expect(() => parseMoney('1.2345', 'OMR')).toThrow();
    expect(() => parseMoney('-1', 'AED')).toThrow();
  });
});

describe('unit price', () => {
  it('uses the exact website AED price by default (all GCC countries)', () => {
    expect(unitPrice(avocado, 1, { country: AE })).toMatchObject({ currency: 'AED', unitMinor: 2000, compareAtMinor: null });
    // Oman without explicit local pricing still shows AED — no invented conversion
    expect(unitPrice(avocado, 1, { country: OM_AED })).toMatchObject({ currency: 'AED', unitMinor: 2000 });
  });
  it('applies an active sale and shows compare-at', () => {
    const now = new Date('2026-12-13T10:00:00Z');
    const v = { ...avocado, salePriceMinor: 1800, saleStartsAt: new Date('2026-12-01'), saleEndsAt: new Date('2026-12-31') };
    expect(unitPrice(v, 1, { country: AE, now })).toMatchObject({ unitMinor: 1800, compareAtMinor: 2000, onSale: true });
    expect(unitPrice(v, 1, { country: AE, now: new Date('2027-01-02') })).toMatchObject({ unitMinor: 2000, onSale: false });
  });
  it('lowest of group price, group discount and tiers wins', () => {
    const v = { ...avocado, groupPrices: [{ groupId: 2, priceMinor: 1700 }], tierPrices: [{ groupId: null, minQty: 10, priceMinor: 1600 }] };
    expect(unitPrice(v, 1, { country: AE, groupId: 2 }).unitMinor).toBe(1700);
    expect(unitPrice(v, 10, { country: AE, groupId: 2 }).unitMinor).toBe(1600);
    expect(unitPrice(v, 9, { country: AE }).unitMinor).toBe(2000);
    expect(unitPrice(avocado, 1, { country: AE, groupId: 3, groupDiscountBps: 1000 }).unitMinor).toBe(1800);
  });
  it('LOCAL mode: override wins, else approved rate, else unavailable', () => {
    const withOverride = { ...avocado, countryPrices: [{ countryCode: 'OM', priceMinor: 2100 }] };
    expect(unitPrice(withOverride, 1, { country: OM_LOCAL })).toMatchObject({ currency: 'OMR', minorUnit: 3, unitMinor: 2100 });
    expect(unitPrice(avocado, 1, { country: OM_LOCAL })).toMatchObject({ currency: 'OMR', unitMinor: 2096 });
    expect(() => unitPrice(avocado, 1, { country: KW_NO_RATE })).toThrow(PriceUnavailableError);
  });
});

const uae = { deliveryFeeMinor: 1500, freeDeliveryThresholdMinor: 20000, minOrderMinor: 5000, taxRateBps: 0, taxInclusive: false, taxOnDelivery: true };

describe('cart totals', () => {
  it('subtotal + delivery, minimum order', () => {
    const t = calculateTotals({ currency: 'AED', country: uae, lines: [{ unitMinor: 2000, quantity: 2 }, { unitMinor: 300, quantity: 3 }] });
    expect(t.subtotalMinor).toBe(4900);
    expect(t.deliveryFeeMinor).toBe(1500);
    expect(t.totalMinor).toBe(6400);
    expect(t.meetsMinimum).toBe(false);
    expect(t.freeDeliveryRemainingMinor).toBe(15100);
  });
  it('free delivery threshold applies after discount', () => {
    const lines = [{ unitMinor: 14000, quantity: 2 }];
    const t = calculateTotals({ currency: 'AED', country: uae, lines });
    expect(t.deliveryFeeMinor).toBe(0);
    const t2 = calculateTotals({ currency: 'AED', country: uae, lines, coupon: { type: 'FIXED', value: 9000, currency: 'AED', minSubtotalMinor: null } });
    expect(t2.discountMinor).toBe(9000);
    expect(t2.deliveryFeeMinor).toBe(1500); // 19000 < 20000
    expect(t2.totalMinor).toBe(28000 - 9000 + 1500);
  });
  it('percent coupon, min spend, currency mismatch, max discount cap', () => {
    const lines = [{ unitMinor: 2000, quantity: 5 }];
    const pct = { type: 'PERCENT' as const, value: 1500, currency: null, minSubtotalMinor: null };
    expect(calculateTotals({ currency: 'AED', country: uae, lines, coupon: pct }).couponDiscountMinor).toBe(1500);
    expect(calculateTotals({ currency: 'AED', country: uae, lines, coupon: { ...pct, maxDiscountMinor: 1000 } }).couponDiscountMinor).toBe(1000);
    expect(calculateTotals({ currency: 'AED', country: uae, lines, coupon: { ...pct, minSubtotalMinor: 50000, currency: 'AED' } }).couponError).toBe('MIN_SUBTOTAL_NOT_MET');
    expect(calculateTotals({ currency: 'OMR', country: uae, lines, coupon: { type: 'FIXED', value: 500, currency: 'AED', minSubtotalMinor: null } }).couponError).toBe('CURRENCY_MISMATCH');
  });
  it('avocado-only promotion only discounts avocado lines; best promotion wins', () => {
    const lines = [{ unitMinor: 2000, quantity: 2, isAvocado: true }, { unitMinor: 500, quantity: 4 }];
    const t = calculateTotals({
      currency: 'AED', country: uae, lines,
      promotions: [
        { id: 1, type: 'PERCENT', value: 2000, currency: null, minSubtotalMinor: null, avocadoOnly: true }, // 800
        { id: 2, type: 'PERCENT', value: 500, currency: null, minSubtotalMinor: null }, // 300
      ],
    });
    expect(t.promotionDiscountMinor).toBe(800);
    expect(t.appliedPromotionId).toBe(1);
  });
  it('exclusive tax on goods + delivery (configurable rate)', () => {
    const c = { ...uae, taxRateBps: 500 };
    const t = calculateTotals({ currency: 'AED', country: c, lines: [{ unitMinor: 2000, quantity: 3 }] });
    // taxable = 6000 + 1500 = 7500 -> 375
    expect(t.taxMinor).toBe(375);
    expect(t.totalMinor).toBe(7875);
  });
  it('inclusive tax extracts contained tax and does not change total', () => {
    const c = { ...uae, taxRateBps: 500, taxInclusive: true, taxOnDelivery: false, deliveryFeeMinor: 0 };
    const t = calculateTotals({ currency: 'AED', country: c, lines: [{ unitMinor: 2100, quantity: 1 }] });
    expect(t.taxMinor).toBe(100);
    expect(t.totalMinor).toBe(2100);
  });
  it('3-decimal currency (KWD) totals stay exact', () => {
    const kw = { deliveryFeeMinor: 1250, freeDeliveryThresholdMinor: null, minOrderMinor: 0, taxRateBps: 0, taxInclusive: false, taxOnDelivery: true };
    const t = calculateTotals({ currency: 'KWD', country: kw, lines: [{ unitMinor: 1675, quantity: 3 }, { unitMinor: 251, quantity: 1 }], coupon: { type: 'PERCENT', value: 1000, currency: null, minSubtotalMinor: null } });
    expect(t.subtotalMinor).toBe(5276);
    expect(t.couponDiscountMinor).toBe(528); // 527.6 -> 528
    expect(t.totalMinor).toBe(5276 - 528 + 1250);
    expect(formatMoney(t.totalMinor, 'KWD')).toBe('KWD 5.998');
  });
  it('empty cart has no delivery fee', () => {
    expect(calculateTotals({ currency: 'AED', country: uae, lines: [] }).totalMinor).toBe(0);
  });
});
