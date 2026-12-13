import { randomBytes } from 'node:crypto';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { generatePassword, hashPassword, passwordProblem } from '../lib/security.js';
import { BUILT_IN_ROLES } from '../lib/permissions.js';
import { logger } from '../lib/logger.js';

let setupToken: string | null = null;
export const getSetupToken = () => setupToken;
export const clearSetupToken = () => {
  setupToken = null;
};

export async function ensureRoles() {
  for (const r of BUILT_IN_ROLES) {
    const existing = await prisma.role.findUnique({ where: { name: r.name } });
    if (!existing) await prisma.role.create({ data: { name: r.name, description: r.description, isSystem: true, isSuperAdmin: !!r.isSuperAdmin, permissions: r.permissions as object } });
  }
}

/**
 * Creates the first Super Admin from ADMIN_EMAIL / ADMIN_PASSWORD / ADMIN_NAME.
 * - No password supplied: a strong one is generated, printed ONCE, and must be changed at first login.
 * - No email supplied: a one-time setup token is printed; open /admin/setup to create the account.
 * Nothing happens once any admin exists, so .env changes later never override dashboard changes.
 */
export async function ensureFirstAdmin() {
  await ensureRoles();
  if ((await prisma.adminUser.count()) > 0) return;
  const role = await prisma.role.findFirstOrThrow({ where: { isSuperAdmin: true } });
  if (env.ADMIN_EMAIL) {
    let password = env.ADMIN_PASSWORD ?? '';
    let generated = false;
    if (!password) {
      password = generatePassword();
      generated = true;
    } else if (passwordProblem(password)) {
      throw new Error(`ADMIN_PASSWORD is too weak: ${passwordProblem(password)}`);
    }
    await prisma.adminUser.create({ data: { email: env.ADMIN_EMAIL.toLowerCase(), name: env.ADMIN_NAME || 'Super Admin', passwordHash: await hashPassword(password), roleId: role.id, mustChangePassword: generated } });
    if (generated) {
      // Printed once to the console only (not to the structured log file).
      console.log('\n================ FIRST ADMIN CREATED ================');
      console.log(`  Email:    ${env.ADMIN_EMAIL}`);
      console.log(`  Password: ${password}`);
      console.log('  You will be asked to change it at first sign-in.');
      console.log('=====================================================\n');
    } else {
      logger.info('First Super Admin created from ADMIN_EMAIL / ADMIN_PASSWORD');
    }
  } else {
    setupToken = randomBytes(12).toString('base64url');
    console.log('\n================ FIRST-RUN SETUP ================');
    console.log('  No admin exists and ADMIN_EMAIL is not set.');
    console.log(`  Open ${env.PUBLIC_BASE_URL}/admin/setup and enter this setup token:`);
    console.log(`  ${setupToken}`);
    console.log('=================================================\n');
  }
}
