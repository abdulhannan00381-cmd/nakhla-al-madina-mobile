import { randomBytes } from 'node:crypto';
import { buildApp, type App } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { hashPassword } from '../src/lib/security.js';
import { seedReferenceData } from '../src/services/seed-data.js';

export { prisma };

/** Empties every table, then loads the same reference data as production seeding. */
export async function resetDb() {
  const [{ db }] = await prisma.$queryRaw<{ db: string }[]>`SELECT DATABASE() AS db`;
  if (!db.endsWith('_test')) throw new Error(`Refusing to empty database "${db}": tests only run against a *_test database`);
  const tables = await prisma.$queryRaw<{ t: string }[]>`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 0');
  for (const { t } of tables) await prisma.$executeRawUnsafe(`TRUNCATE TABLE \`${t}\``);
  await prisma.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 1');
  await seedReferenceData();
}

export async function makeApp(): Promise<App> {
  const app = await buildApp();
  await app.ready();
  return app;
}

export const uid = () => randomBytes(4).toString('hex');
export const PASSWORD = 'Test-pass-123';

export async function createAdmin(roleName: string, opts: { mustChangePassword?: boolean } = {}) {
  const role = await prisma.role.findUniqueOrThrow({ where: { name: roleName } });
  return prisma.adminUser.create({
    data: { email: `admin-${uid()}@test.local`, name: `${roleName} tester`, passwordHash: await hashPassword(PASSWORD), roleId: role.id, mustChangePassword: opts.mustChangePassword ?? false },
  });
}

export async function adminToken(app: App, email: string, password = PASSWORD) {
  const r = await app.inject({ method: 'POST', url: '/api/admin/auth/login', payload: { email, password } });
  if (r.statusCode !== 200) throw new Error(`admin login failed: ${r.body}`);
  return r.json().accessToken as string;
}

export async function registerCustomer(app: App) {
  const email = `cust-${uid()}@test.local`;
  const r = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { name: 'Test Customer', email, password: PASSWORD } });
  if (r.statusCode !== 200) throw new Error(`register failed: ${r.body}`);
  const body = r.json();
  return { email, id: body.customer.id as number, token: body.accessToken as string, refreshToken: body.refreshToken as string };
}

export const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

/** A product with one default variant, priced in AED fils. */
export async function createProduct(priceMinor: number, opts: { trackStock?: boolean; stockQty?: number; name?: string } = {}) {
  const name = opts.name ?? `Product ${uid()}`;
  const p = await prisma.product.create({
    data: {
      name,
      slug: `p-${uid()}`,
      status: 'ACTIVE',
      variants: { create: [{ priceMinor, isDefault: true, trackStock: opts.trackStock ?? false, stockQty: opts.stockQty ?? 0 }] },
    },
    include: { variants: true },
  });
  return { product: p, variantId: p.variants[0].id };
}

export async function newCart(app: App, token?: string) {
  const r = await app.inject({ method: 'POST', url: '/api/cart', payload: { countryCode: 'AE' }, headers: token ? bearer(token) : {} });
  if (r.statusCode !== 200) throw new Error(`cart failed: ${r.body}`);
  return r.json().token as string;
}

export const checkoutBody = (cartToken: string, extra: Record<string, unknown> = {}) => ({
  cartToken,
  paymentMethod: 'cod',
  contactName: 'Test Customer',
  contactPhone: '+971 50 000 0000',
  contactEmail: 'buyer@test.local',
  countryCode: 'AE',
  city: 'Dubai',
  line1: 'Test street 1',
  ...extra,
});
