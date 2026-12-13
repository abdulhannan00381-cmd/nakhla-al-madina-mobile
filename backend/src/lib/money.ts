/**
 * Money helpers. Every amount is an integer in MINOR units of its currency.
 * Never use floating point for money.
 */
export const CURRENCY_MINOR_UNITS: Record<string, number> = {
  AED: 2,
  OMR: 3,
  QAR: 2,
  BHD: 3,
  KWD: 3,
  SAR: 2,
  USD: 2,
};

export function minorUnitOf(currency: string): number {
  const m = CURRENCY_MINOR_UNITS[currency];
  if (m === undefined) throw new Error(`Unsupported currency ${currency}`);
  return m;
}

/** Integer division of a/b rounded half away from zero (BigInt). */
export function divRoundHalfUp(a: bigint, b: bigint): bigint {
  if (b === 0n) throw new Error('division by zero');
  const neg = (a < 0n) !== (b < 0n);
  const A = a < 0n ? -a : a;
  const B = b < 0n ? -b : b;
  const q = (A * 2n + B) / (2n * B);
  return neg ? -q : q;
}

/** amount * bps / 10000, rounded half-up. bps: basis points (100 = 1%). */
export function applyBps(amountMinor: number, bps: number): number {
  return Number(divRoundHalfUp(BigInt(amountMinor) * BigInt(bps), 10000n));
}

/**
 * Convert an AED amount to another currency with an admin-approved rate.
 * rateMicros = (units of target per 1 AED) * 1,000,000.
 */
export function convertFromAed(aedMinor: number, rateMicros: number, targetMinorUnit: number): number {
  const num = BigInt(aedMinor) * BigInt(rateMicros) * 10n ** BigInt(targetMinorUnit);
  const den = 100n * 1_000_000n;
  return Number(divRoundHalfUp(num, den));
}

/** "AED 20.00", "OMR 1.250" — used for invoices, PDFs, notifications. */
export function formatMoney(amountMinor: number, currency: string): string {
  const unit = minorUnitOf(currency);
  const neg = amountMinor < 0;
  const abs = Math.abs(amountMinor);
  const s = abs.toString().padStart(unit + 1, '0');
  const whole = s.slice(0, s.length - unit) || '0';
  const frac = unit ? '.' + s.slice(s.length - unit) : '';
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}${currency} ${grouped}${frac}`;
}

/** Parse "20", "20.5", "1.250" into minor units, rejecting extra precision. */
export function parseMoney(input: string, currency: string): number {
  const unit = minorUnitOf(currency);
  const m = /^(\d+)(?:\.(\d+))?$/.exec(input.trim());
  if (!m) throw new Error('Invalid amount');
  const frac = m[2] ?? '';
  if (frac.length > unit) throw new Error(`Too many decimals for ${currency}`);
  return Number(BigInt(m[1]) * 10n ** BigInt(unit) + BigInt(frac.padEnd(unit, '0') || '0'));
}
