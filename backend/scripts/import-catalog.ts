/**
 * Imports data/catalog.verified.json (the verified website catalog) into the database.
 *
 *   npm run catalog:import            create missing products (never overwrites dashboard edits)
 *   npm run catalog:import -- --dry   show what would happen
 *
 * Exact names and exact prices are copied; nothing is invented. Fields the website does not have
 * (description, weight, packaging, SKU, stock) stay empty for the owner to fill in the dashboard.
 * Images are checked against the recorded SHA-256 before import, then re-encoded to WebP variants.
 */
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prisma } from '../src/lib/prisma.js';
import { processImage } from '../src/lib/images.js';
import { sha256 } from '../src/lib/security.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const dry = process.argv.includes('--dry');

interface CatalogImage { local_path: string; sha256: string; alt: string | null }
interface CatalogProduct { wc_id: number; name: string; slug: string; price_minor: number; regular_price_minor: number; on_sale: boolean; category_slug: string; permalink: string; images: CatalogImage[] }

async function main() {
  const catalog = JSON.parse(await readFile(path.join(repoRoot, 'data/catalog.verified.json'), 'utf8')) as { currency: string; products: CatalogProduct[] };
  if (catalog.currency !== 'AED') throw new Error(`Unexpected catalog currency ${catalog.currency}`);
  const avocadoCollection = await prisma.category.findFirst({ where: { systemKey: 'avocado' } });
  if (!avocadoCollection) throw new Error('Run "npm run db:seed" first (categories are missing).');

  let created = 0;
  let skipped = 0;
  for (const p of catalog.products) {
    const externalId = `wc-${p.wc_id}`;
    if (!Number.isInteger(p.price_minor) || p.price_minor <= 0) throw new Error(`Invalid price for ${p.name}`);
    if (p.on_sale || p.regular_price_minor !== p.price_minor) throw new Error(`${p.name}: sale prices are not expected in the verified catalog; review manually`);
    const existing = await prisma.product.findFirst({ where: { OR: [{ externalId }, { slug: p.slug }] } });
    if (existing) {
      skipped++;
      console.log(`= ${p.name}: already present (id ${existing.id}), left unchanged`);
      continue;
    }
    const category = await prisma.category.findUnique({ where: { slug: p.category_slug } });
    if (!category) throw new Error(`Category ${p.category_slug} missing; run the seed first`);

    // Verify and process images before writing anything for this product.
    const media: number[] = [];
    for (const img of p.images) {
      const buf = await readFile(path.join(repoRoot, img.local_path));
      if (sha256(buf) !== img.sha256) throw new Error(`${img.local_path}: checksum does not match the verified catalog`);
      if (dry) continue;
      const known = await prisma.media.findFirst({ where: { sha256: img.sha256 } });
      if (known) {
        media.push(known.id);
        continue;
      }
      const processed = await processImage(buf, path.basename(img.local_path));
      const m = await prisma.media.create({ data: { ...processed, sha256: img.sha256, altText: img.alt ?? p.name } });
      media.push(m.id);
    }
    const isAvocado = p.slug === 'avocado';
    console.log(`${dry ? '(dry) ' : ''}+ ${p.name}  AED ${(p.price_minor / 100).toFixed(2)}  [${category.name}${isAvocado ? ', Avocado Collection' : ''}]`);
    if (dry) {
      created++;
      continue;
    }
    await prisma.product.create({
      data: {
        name: p.name,
        slug: p.slug,
        status: 'ACTIVE',
        isAvocado,
        externalId,
        externalUrl: p.permalink,
        primaryCategoryId: category.id,
        categories: { create: [{ categoryId: category.id }, ...(isAvocado ? [{ categoryId: avocadoCollection.id }] : [])] },
        images: { create: media.map((mediaId, i) => ({ mediaId, sortOrder: i })) },
        // The website does not manage stock, so neither does the import; the owner can enable tracking per product.
        variants: { create: [{ priceMinor: p.price_minor, isDefault: true, trackStock: false }] },
      },
    });
    created++;
  }
  console.log(`\n${dry ? 'Would create' : 'Created'} ${created}, skipped ${skipped}, total in file ${catalog.products.length}.`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
