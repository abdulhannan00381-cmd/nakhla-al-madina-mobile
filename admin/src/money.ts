/** Money helpers. All amounts are integers in the currency's minor unit. */
export const MINOR_UNITS: Record<string, number> = { AED: 2, SAR: 2, QAR: 2, OMR: 3, BHD: 3, KWD: 3 };
export const minorUnitOf = (currency: string) => MINOR_UNITS[currency] ?? 2;

export function formatMoney(minor: number | null | undefined, currency = 'AED') {
  if (minor === null || minor === undefined) return '—';
  const mu = minorUnitOf(currency);
  const neg = minor < 0;
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 10 ** mu);
  const frac = String(abs % 10 ** mu).padStart(mu, '0');
  return `${neg ? '-' : ''}${currency} ${whole.toLocaleString('en-US')}.${frac}`;
}

/** Major-unit number (as typed in a NumberInput) to minor units, without float drift. */
export function toMinor(major: number | string | null | undefined, currency = 'AED'): number | null {
  if (major === '' || major === null || major === undefined) return null;
  const mu = minorUnitOf(currency);
  const s = String(major).trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const [w, f = ''] = s.replace('-', '').split('.');
  const minor = Number(w) * 10 ** mu + Number((f + '000').slice(0, mu));
  return s.startsWith('-') ? -minor : minor;
}

export function toMajor(minor: number | null | undefined, currency = 'AED'): number | '' {
  if (minor === null || minor === undefined) return '';
  return minor / 10 ** minorUnitOf(currency);
}

export const sumList = (list: { currency: string; amountMinor: number }[]) => (list.length ? list.map((m) => formatMoney(m.amountMinor, m.currency)).join(' · ') : formatMoney(0, 'AED'));
