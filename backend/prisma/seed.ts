/**
 * Seed: reference data only. Safe to run repeatedly — it creates rows that are missing and
 * never overwrites anything an admin has edited in the dashboard.
 *
 * Products are NOT created here; they come from the verified catalog via `npm run catalog:import`.
 * No demo customers, orders, reviews or coupons are created (the brief forbids fake data).
 */
import 'dotenv/config';
import { prisma } from '../src/lib/prisma.js';
import { seedReferenceData } from '../src/services/seed-data.js';

async function main() {
  const { texts } = await seedReferenceData();
  console.log(`Seed complete (${texts} new text entries). Run "npm run catalog:import" to load the verified catalog.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
