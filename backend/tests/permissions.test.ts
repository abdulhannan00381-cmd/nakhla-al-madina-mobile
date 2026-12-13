import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { App } from '../src/app.js';
import { adminToken, bearer, createAdmin, makeApp, prisma, resetDb } from './helpers.js';

let app: App;
const tokens: Record<string, string> = {};
beforeAll(async () => {
  await resetDb();
  app = await makeApp();
  for (const role of ['Super Admin', 'Manager', 'Order Staff', 'Inventory Staff', 'Content Editor', 'Support Agent', 'Read-only']) {
    const a = await createAdmin(role);
    tokens[role] = await adminToken(app, a.email);
  }
});
afterAll(async () => {
  await app.close();
});

const call = (role: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, headers: bearer(tokens[role]), payload }).then((r) => r.statusCode);

describe('role-based access', () => {
  it('rejects anonymous access to every admin area', async () => {
    for (const url of ['/api/admin/products', '/api/admin/orders', '/api/admin/team', '/api/admin/audit', '/api/admin/settings', '/api/admin/dashboard']) {
      expect((await app.inject({ method: 'GET', url })).statusCode, url).toBe(401);
    }
  });

  it('only the Super Admin can manage the team and roles', async () => {
    expect(await call('Super Admin', 'GET', '/api/admin/team')).toBe(200);
    for (const role of ['Manager', 'Order Staff', 'Read-only', 'Content Editor']) {
      expect(await call(role, 'GET', '/api/admin/team'), role).toBe(403);
      expect(await call(role, 'POST', '/api/admin/roles', { name: 'Escalate', permissions: { users: ['view', 'create', 'edit', 'delete'] } }), role).toBe(403);
    }
  });

  it('a Manager cannot make themselves Super Admin by editing their own account', async () => {
    const manager = await prisma.adminUser.findFirstOrThrow({ where: { role: { name: 'Manager' } } });
    const superRole = await prisma.role.findFirstOrThrow({ where: { isSuperAdmin: true } });
    const r = await app.inject({ method: 'PATCH', url: `/api/admin/team/${manager.id}`, headers: bearer(tokens.Manager), payload: { roleId: superRole.id } });
    expect(r.statusCode).toBe(403);
    expect((await prisma.adminUser.findUniqueOrThrow({ where: { id: manager.id } })).roleId).not.toBe(superRole.id);
  });

  it('Read-only can view but not change', async () => {
    expect(await call('Read-only', 'GET', '/api/admin/products')).toBe(200);
    expect(await call('Read-only', 'POST', '/api/admin/products', { name: 'X', variants: [{ priceMinor: 100 }] })).toBe(403);
    expect(await call('Read-only', 'GET', '/api/admin/audit')).toBe(403);
  });

  it('Order Staff can work orders but not products or settings', async () => {
    expect(await call('Order Staff', 'GET', '/api/admin/orders')).toBe(200);
    expect(await call('Order Staff', 'POST', '/api/admin/products', { name: 'X', variants: [{ priceMinor: 100 }] })).toBe(403);
    expect(await call('Order Staff', 'PUT', '/api/admin/settings/brand', { appName: 'Hacked', accent: 'avocado' })).toBe(403);
  });

  it('Content Editor cannot see customers', async () => {
    expect(await call('Content Editor', 'GET', '/api/admin/customers')).toBe(403);
  });

  it('custom role permissions are sanitised (unknown modules and actions are dropped)', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/admin/roles', headers: bearer(tokens['Super Admin']), payload: { name: 'Packer', permissions: { orders: ['view', 'fly'], bogus: ['view'] } } });
    expect(r.statusCode).toBe(200);
    expect(r.json().permissions).toEqual({ orders: ['view'] });
  });

  it('the last Super Admin cannot be disabled', async () => {
    const supers = await prisma.adminUser.findMany({ where: { role: { isSuperAdmin: true } } });
    expect(supers).toHaveLength(1);
    const r = await app.inject({ method: 'PATCH', url: `/api/admin/team/${supers[0].id}`, headers: bearer(tokens['Super Admin']), payload: { isActive: false } });
    expect(r.statusCode).toBe(400);
  });

  it('admin changes are written to the audit log', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/admin/products', headers: bearer(tokens.Manager), payload: { name: 'Audited product', variants: [{ priceMinor: 1234, isDefault: true }] } });
    expect(r.statusCode).toBe(200);
    const entry = await prisma.auditLog.findFirst({ where: { entity: 'product', action: 'create' }, orderBy: { id: 'desc' } });
    expect(entry).not.toBeNull();
  });
});
