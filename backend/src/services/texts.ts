import { prisma } from '../lib/prisma.js';
import { DEFAULT_TEXTS } from '../content/default-texts.js';

let cache: { at: number; map: Map<string, string> } | null = null;

export function invalidateTexts() {
  cache = null;
}

async function load(): Promise<Map<string, string>> {
  if (cache && Date.now() - cache.at < 30_000) return cache.map;
  const rows = await prisma.textEntry.findMany();
  const map = new Map(rows.map((r) => [`${r.locale}:${r.key}`, r.value]));
  cache = { at: Date.now(), map };
  return map;
}

/** Locale value → English value → built-in default → key. */
export async function textValue(key: string, locale = 'en'): Promise<string> {
  const m = await load();
  return m.get(`${locale}:${key}`) ?? m.get(`en:${key}`) ?? DEFAULT_TEXTS[key]?.value ?? key;
}

export async function textBundle(locale: string): Promise<Record<string, string>> {
  const m = await load();
  const out: Record<string, string> = {};
  for (const [k, d] of Object.entries(DEFAULT_TEXTS)) out[k] = d.value;
  for (const [compound, value] of m) {
    const [loc, ...rest] = compound.split(':');
    if (loc === 'en') out[rest.join(':')] = value;
  }
  if (locale !== 'en') {
    for (const [compound, value] of m) {
      const [loc, ...rest] = compound.split(':');
      if (loc === locale) out[rest.join(':')] = value;
    }
  }
  return out;
}
