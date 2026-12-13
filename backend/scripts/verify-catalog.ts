/**
 * Verifies the migrated catalog: database ↔ data/catalog.verified.json, and with --live also
 * against the website's public WooCommerce Store API.
 *
 *   npm run catalog:verify
 *   npm run catalog:verify -- --live
 *
 * Checks every product's exact name, exact price, category, active status and image checksum.
 * Exits with code 1 on any mismatch. The report is printed and can be saved as test evidence.
 */
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prisma } from '../src/lib/prisma.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const live = process.argv.includes('--live');

interface CatalogProduct { wc_id: number; name: string; slug: string; price_minor: number; category_slug: string; images: { sha256: string }[] }

async function main() {
  const catalog = JSON.parse(await readFile(path.join(repoRoot, 'data/catalog.verified.json'), 'utf8')) as { source: string; products: CatalogProduct[] };
  const problems: string[] = [];
  const rows: string[] = [];

  let liveById = new Map<number, { name: string; price: number; categories: string[] }>();
  if (live) {
    const res = await fetch(catalog.source, { headers: { accept: 'application/json', 'user-agent': 'nakhla-catalog-verify' } });
    if (!res.ok) throw new Error(`Store API returned ${res.status}`);
    const data = (await res.json()) as { id: number; name: string; prices: { price: string; currency_minor_unit: number; currency_code: string }[] | { price: string; currency_minor_unit: number; currency_code: string }; categories: { slug: string }[] }[];
    liveById = new Map(
      data.map((d) => {
        const pr = Array.isArray(d.prices) ? d.prices[0] : d.prices;
        if (pr.currency_code !== 'AED' || pr.currency_minor_unit !== 2) problems.push(`live ${d.name}: unexpected currency ${pr.currency_code}/${pr.currency_minor_unit}`);
        return [d.id, { name: d.name, price: Number(pr.price), categories: d.categories.map((c) => c.slug) }];
      }),
    );
    if (liveById.size !== catalog.products.length) problems.push(`live store has ${liveById.size} products, verified file has ${catalog.products.length}`);
  }

  for (const p of catalog.products) {
    const db = await prisma.product.findUnique({
      where: { externalId: `wc-${p.wc_id}` },
      include: { variants: { where: { isDefault: true } }, categories: { include: { category: true } }, images: { include: { media: true }, orderBy: { sortOrder: 'asc' } } },
    });
    if (!db) {
      problems.push(`${p.name}: missing in database`);
      continue;
    }
    const v = db.variants[0];
    const check = (ok: boolean, msg: string) => {
      if (!ok) problems.push(`${p.name}: ${msg}`);
      return ok ? 'ok' : 'MISMATCH';
    };
    const name = check(db.name === p.name, `name "${db.name}" ≠ "${p.name}"`);
    const price = check(!!v && v.priceMinor === p.price_minor && v.salePriceMinor == null, `price ${v?.priceMinor} ≠ ${p.price_minor}`);
    const cat = check(db.categories.some((c) => c.category.slug === p.category_slug), `not in category ${p.category_slug}`);
    const status = check(db.status === 'ACTIVE' && !db.deletedAt, `status ${db.status}${db.deletedAt ? ' (trashed)' : ''}`);
    const img = check(
      p.images.every((i) => db.images.some((di) => di.media.sha256 === i.sha256)),
      'image checksum not found',
    );
    let liveCol = '';
    if (live) {
      const l = liveById.get(p.wc_id);
      liveCol = l ? check(l.name === p.name && l.price === p.price_minor && l.categories.includes(p.category_slug), `live store differs (${l.name}, ${l.price})`) : check(false, 'not on live store');
    }
    rows.push(`| ${p.name} | ${(p.price_minor / 100).toFixed(2)} | ${v ? (v.priceMinor / 100).toFixed(2) : '-'} | ${name} | ${price} | ${cat} | ${status} | ${img}${live ? ` | ${liveCol}` : ''} |`);
  }
  const extra = await prisma.product.count({ where: { externalId: null, deletedAt: null } });

  console.log(`Catalog verification ${new Date().toISOString()}${live ? ' (including live Store API)' : ''}\n`);
  console.log(`| Product | Verified AED | DB AED | Name | Price | Category | Active | Image${live ? ' | Live' : ''} |`);
  console.log(`|---|---|---|---|---|---|---|---|${live ? '---|' : ''}`);
  rows.forEach((r) => console.log(r));
  console.log(`\nProducts added in the dashboard (not from the website): ${extra}`);
  if (problems.length) {
    console.log(`\nFAILED: ${problems.length} problem(s)`);
    problems.forEach((p) => console.log(` - ${p}`));
    process.exitCode = 1;
  } else {
    console.log(`\nPASSED: ${rows.length}/${catalog.products.length} products match exactly.`);
  }
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
