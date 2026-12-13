import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { App } from '../src/app.js';
import { adminToken, bearer, createAdmin, makeApp, PASSWORD, prisma, registerCustomer, resetDb, uid } from './helpers.js';

let app: App;
beforeAll(async () => {
  await resetDb();
  app = await makeApp();
});
afterAll(async () => {
  await app.close();
});

describe('customer authentication', () => {
  it('rejects weak passwords and duplicate emails', async () => {
    const weak = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { name: 'Weak', email: `w-${uid()}@test.local`, password: 'short' } });
    expect(weak.statusCode).toBe(400);
    const c = await registerCustomer(app);
    const dup = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { name: 'Dup', email: c.email, password: PASSWORD } });
    expect(dup.statusCode).toBe(409);
  });

  it('stores passwords as argon2id hashes, never plain text', async () => {
    const c = await registerCustomer(app);
    const row = await prisma.customer.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.passwordHash).toMatch(/^\$argon2id\$/);
    expect(row.passwordHash).not.toContain(PASSWORD);
  });

  it('gives the same error for unknown email and wrong password', async () => {
    const c = await registerCustomer(app);
    const a = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: c.email, password: 'Wrong-pass-999' } });
    const b = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: `nobody-${uid()}@test.local`, password: 'Wrong-pass-999' } });
    expect(a.statusCode).toBe(401);
    expect(b.statusCode).toBe(401);
    expect(a.json().message).toBe(b.json().message);
  });

  it('locks the account after 5 failed attempts', async () => {
    const c = await registerCustomer(app);
    for (let i = 0; i < 5; i++) await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: c.email, password: 'Wrong-pass-999' } });
    const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: c.email, password: PASSWORD } });
    expect(r.statusCode).toBe(423);
  });

  it('rotates refresh tokens and revokes the family when an old token is replayed', async () => {
    const c = await registerCustomer(app);
    const r1 = await app.inject({ method: 'POST', url: '/api/auth/refresh', payload: { refreshToken: c.refreshToken } });
    expect(r1.statusCode).toBe(200);
    const next = r1.json().refreshToken as string;
    expect(next).not.toBe(c.refreshToken);
    // Simulate a replay after the 20 s concurrency grace window.
    await prisma.refreshToken.updateMany({ where: { customerId: c.id, replacedAt: { not: null } }, data: { replacedAt: new Date(Date.now() - 60_000) } });
    const replay = await app.inject({ method: 'POST', url: '/api/auth/refresh', payload: { refreshToken: c.refreshToken } });
    expect(replay.statusCode).toBe(401);
    const afterTheft = await app.inject({ method: 'POST', url: '/api/auth/refresh', payload: { refreshToken: next } });
    expect(afterTheft.statusCode).toBe(401);
  });

  it('logout revokes the refresh token', async () => {
    const c = await registerCustomer(app);
    await app.inject({ method: 'POST', url: '/api/auth/logout', payload: { refreshToken: c.refreshToken } });
    const r = await app.inject({ method: 'POST', url: '/api/auth/refresh', payload: { refreshToken: c.refreshToken } });
    expect(r.statusCode).toBe(401);
  });

  it('requires a token for /me and rejects tampered tokens', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/me' })).statusCode).toBe(401);
    const c = await registerCustomer(app);
    const tampered = c.token.slice(0, -3) + (c.token.endsWith('aaa') ? 'bbb' : 'aaa');
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: bearer(tampered) })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: bearer(c.token) })).statusCode).toBe(200);
  });
});

describe('token audiences', () => {
  it('a customer token cannot call admin endpoints and an admin token cannot call customer endpoints', async () => {
    const c = await registerCustomer(app);
    expect((await app.inject({ method: 'GET', url: '/api/admin/products', headers: bearer(c.token) })).statusCode).toBe(401);
    const admin = await createAdmin('Super Admin');
    const t = await adminToken(app, admin.email);
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: bearer(t) })).statusCode).toBe(401);
  });
});

describe('admin authentication', () => {
  it('forces a password change before anything else when required', async () => {
    const admin = await createAdmin('Super Admin', { mustChangePassword: true });
    const t = await adminToken(app, admin.email);
    const blocked = await app.inject({ method: 'GET', url: '/api/admin/products', headers: bearer(t) });
    expect(blocked.statusCode).toBe(403);
    const changed = await app.inject({ method: 'POST', url: '/api/admin/profile/password', headers: bearer(t), payload: { currentPassword: PASSWORD, newPassword: 'New-strong-pass-42' } });
    expect(changed.statusCode).toBe(200);
    const t2 = await adminToken(app, admin.email, 'New-strong-pass-42');
    expect((await app.inject({ method: 'GET', url: '/api/admin/products', headers: bearer(t2) })).statusCode).toBe(200);
  });

  it('a disabled admin loses access immediately, even with a valid access token', async () => {
    const admin = await createAdmin('Manager');
    const t = await adminToken(app, admin.email);
    await prisma.adminUser.update({ where: { id: admin.id }, data: { isActive: false } });
    expect((await app.inject({ method: 'GET', url: '/api/admin/products', headers: bearer(t) })).statusCode).toBe(401);
  });

  it('records login events', async () => {
    const admin = await createAdmin('Manager');
    await app.inject({ method: 'POST', url: '/api/admin/auth/login', payload: { email: admin.email, password: 'nope-nope-1' } });
    await adminToken(app, admin.email);
    const events = await prisma.loginEvent.findMany({ where: { adminUserId: admin.id } });
    expect(events.map((e) => e.success).sort()).toEqual([false, true]);
  });
});
