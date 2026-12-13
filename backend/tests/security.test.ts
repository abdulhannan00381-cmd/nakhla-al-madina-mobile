import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import type { App } from '../src/app.js';
import { adminToken, bearer, createAdmin, createProduct, makeApp, prisma, resetDb } from './helpers.js';

let app: App;
let admin: string;
beforeAll(async () => {
  await resetDb();
  app = await makeApp();
  admin = await adminToken(app, (await createAdmin('Super Admin')).email);
});
afterAll(async () => {
  await app.close();
});

function multipart(filename: string, contentType: string, data: Buffer) {
  const boundary = '----nakhlatest';
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`),
    data,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { payload: body, headers: { ...bearer(admin), 'content-type': `multipart/form-data; boundary=${boundary}` } };
}
const upload = (filename: string, type: string, data: Buffer) => app.inject({ method: 'POST', url: '/api/admin/media', ...multipart(filename, type, data) });

describe('uploads', () => {
  it('rejects a script disguised as an image', async () => {
    const r = await upload('shell.png', 'image/png', Buffer.from('<?php system($_GET["c"]); ?>'));
    expect(r.statusCode).toBe(400);
    expect(await prisma.media.count()).toBe(0);
  });

  it('rejects SVG (can carry scripts) and tiny images', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><script>alert(1)</script></svg>');
    expect((await upload('x.svg', 'image/svg+xml', svg)).statusCode).toBe(400);
    const tiny = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#fff' } }).png().toBuffer();
    expect((await upload('tiny.png', 'image/png', tiny)).statusCode).toBe(400);
  });

  it('accepts a real image, re-encodes it to WebP under a random name and strips metadata', async () => {
    const img = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#5A9232' } }).jpeg().withMetadata({ exif: { IFD0: { Artist: 'secret-person' } } }).toBuffer();
    const r = await upload('../../etc/passwd.jpg', 'image/jpeg', img);
    expect(r.statusCode).toBe(200);
    const m = await prisma.media.findFirstOrThrow({ orderBy: { id: 'desc' } });
    expect(m.storageKey).toMatch(/^[a-f0-9]{32}$/);
    expect(m.mimeType).toBe('image/webp');
    const served = await app.inject({ method: 'GET', url: `/media/${m.storageKey}/orig.webp` });
    expect(served.statusCode).toBe(200);
    expect(served.headers['x-content-type-options']).toBe('nosniff');
    expect(served.rawPayload.includes(Buffer.from('secret-person'))).toBe(false);
  });

  it('serves only processed variants from the media folder', async () => {
    expect((await app.inject({ method: 'GET', url: '/media/../.env' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/media/%2e%2e/%2e%2e/backend/.env' })).statusCode).toBe(404);
  });
});

describe('injection', () => {
  it('search input is treated as data (SQL metacharacters do not break or widen the query)', async () => {
    await createProduct(100, { name: 'Safe Apple' });
    const r = await app.inject({ method: 'GET', url: `/api/public/products?q=${encodeURIComponent("' OR 1=1 -- ")}` });
    expect(r.statusCode).toBe(200);
    expect(r.json().items).toHaveLength(0);
    const admin1 = await app.inject({ method: 'GET', url: `/api/admin/search?q=${encodeURIComponent('%" UNION SELECT passwordHash FROM AdminUser -- ')}`, headers: bearer(admin) });
    expect(admin1.statusCode).toBe(200);
    expect(admin1.body).not.toContain('$argon2');
  });

  it('rejects malformed input with a 400, not a server error', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/public/products?page=-5&pageSize=100000' });
    expect(r.statusCode).toBe(400);
    const bad = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: { $ne: null }, password: 'x' } });
    expect(bad.statusCode).toBe(400);
  });

  it('page HTML is sanitised before it is stored', async () => {
    const page = await prisma.page.findUniqueOrThrow({ where: { slug: 'terms' } });
    const r = await app.inject({
      method: 'PUT',
      url: `/api/admin/pages/${page.id}`,
      headers: bearer(admin),
      payload: { title: 'Terms', html: '<p onclick="steal()">Hello</p><script>alert(1)</script><a href="javascript:alert(1)">x</a><img src=x onerror=alert(1)>', publish: true },
    });
    expect(r.statusCode).toBe(200);
    const saved = await prisma.page.findUniqueOrThrow({ where: { id: page.id } });
    expect(saved.publishedHtml).toContain('Hello');
    expect(saved.publishedHtml).not.toMatch(/script|onclick|onerror|javascript:/i);
  });

  it('CSV exports neutralise spreadsheet formulas', async () => {
    await createProduct(100, { name: '=HYPERLINK("http://evil.example","click")' });
    const r = await app.inject({ method: 'GET', url: '/api/admin/products-export?format=csv', headers: bearer(admin) });
    expect(r.statusCode).toBe(200);
    expect(r.body).not.toMatch(/(^|,)"?=HYPERLINK/m);
    expect(r.body).toContain("'=HYPERLINK");
  });
});

describe('HTTP hardening', () => {
  it('sends security headers', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/health' });
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['content-security-policy']).toBeDefined();
    expect(r.headers['x-frame-options'] ?? r.headers['content-security-policy']).toBeDefined();
  });

  it('CORS does not allow unknown origins', async () => {
    const r = await app.inject({ method: 'OPTIONS', url: '/api/admin/auth/login', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } });
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('admin API responses are not cached', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/admin/products', headers: bearer(admin) });
    expect(r.headers['cache-control']).toContain('no-store');
  });

  it('error responses do not leak stack traces', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/public/products/does-not-exist' });
    expect(r.statusCode).toBe(404);
    expect(r.body).not.toMatch(/at .*\.ts:\d+/);
  });
});
