import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { App } from '../src/app.js';
import { adminToken, bearer, checkoutBody, createAdmin, createProduct, makeApp, newCart, prisma, registerCustomer, resetDb, uid } from './helpers.js';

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

const addItem = (cart: string, variantId: number, quantity: number, token?: string) =>
  app.inject({ method: 'POST', url: `/api/cart/${cart}/items`, payload: { variantId, quantity }, headers: token ? bearer(token) : {} });
const placeOrder = (token: string, body: object, key = `key-${uid()}${uid()}`) =>
  app.inject({ method: 'POST', url: '/api/me/orders', headers: { ...bearer(token), 'idempotency-key': key }, payload: body });

describe('cart', () => {
  it('prices on the server from database prices, in integer minor units', async () => {
    const { variantId } = await createProduct(1250);
    const cart = await newCart(app);
    const r = await addItem(cart, variantId, 3);
    expect(r.statusCode).toBe(200);
    expect(r.json().totals.subtotalMinor).toBe(3750);
    expect(r.json().currency).toBe('AED');
  });

  it('a guest cart merges into the account at login', async () => {
    const { variantId } = await createProduct(500);
    const guest = await newCart(app);
    await addItem(guest, variantId, 2);
    const c = await registerCustomer(app);
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: c.email, password: 'Test-pass-123', guestCartToken: guest } });
    const cartToken = login.json().cartToken as string;
    const view = await app.inject({ method: 'GET', url: `/api/cart/${cartToken}`, headers: bearer(login.json().accessToken) });
    expect(view.json().items.find((i: { variantId: number }) => i.variantId === variantId)?.quantity).toBe(2);
  });

  it("a customer's cart is not readable by anyone else", async () => {
    const a = await registerCustomer(app);
    const b = await registerCustomer(app);
    const cart = await newCart(app, a.token);
    expect((await app.inject({ method: 'GET', url: `/api/cart/${cart}`, headers: bearer(b.token) })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/cart/${cart}` })).statusCode).toBe(404);
  });
});

describe('checkout', () => {
  it('requires sign-in', async () => {
    const cart = await newCart(app);
    const r = await app.inject({ method: 'POST', url: '/api/me/orders', headers: { 'idempotency-key': 'abcdefgh1' }, payload: checkoutBody(cart) });
    expect(r.statusCode).toBe(401);
  });

  it('places a cash-on-delivery order once per idempotency key', async () => {
    const c = await registerCustomer(app);
    const { variantId } = await createProduct(2000);
    const cart = await newCart(app, c.token);
    await addItem(cart, variantId, 2, c.token);
    const key = `idem-${uid()}${uid()}`;
    const first = await placeOrder(c.token, checkoutBody(cart), key);
    expect(first.statusCode).toBe(201);
    const order = first.json().order;
    expect(order.totalMinor).toBe(4000);
    expect(order.status).toBe('RECEIVED');
    expect(order.paymentMethod).toBe('cod');
    const again = await placeOrder(c.token, checkoutBody(cart), key);
    expect(again.statusCode).toBe(200);
    expect(again.json().duplicate).toBe(true);
    expect(again.json().order.id).toBe(order.id);
    expect(await prisma.order.count({ where: { customerId: c.id } })).toBe(1);
  });

  it('ignores any price the client sends', async () => {
    const c = await registerCustomer(app);
    const { variantId } = await createProduct(999);
    const cart = await newCart(app, c.token);
    await addItem(cart, variantId, 1, c.token);
    const r = await placeOrder(c.token, { ...checkoutBody(cart), totalMinor: 1, priceMinor: 1 });
    expect(r.statusCode).toBe(201);
    expect(r.json().order.totalMinor).toBe(999);
  });

  it('decrements tracked stock and refuses to oversell', async () => {
    const { variantId } = await createProduct(300, { trackStock: true, stockQty: 3 });
    const a = await registerCustomer(app);
    const cartA = await newCart(app, a.token);
    await addItem(cartA, variantId, 2, a.token);
    expect((await placeOrder(a.token, checkoutBody(cartA))).statusCode).toBe(201);
    expect((await prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stockQty).toBe(1);

    const b = await registerCustomer(app);
    const cartB = await newCart(app, b.token);
    await addItem(cartB, variantId, 2, b.token);
    const over = await placeOrder(b.token, checkoutBody(cartB));
    expect(over.statusCode).toBeGreaterThanOrEqual(400);
    expect((await prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stockQty).toBe(1);
  });

  it('two customers racing for the last unit: exactly one order succeeds', async () => {
    const { variantId } = await createProduct(300, { trackStock: true, stockQty: 1 });
    const buyers = await Promise.all([registerCustomer(app), registerCustomer(app)]);
    const carts = await Promise.all(buyers.map((b) => newCart(app, b.token)));
    await Promise.all(buyers.map((b, i) => addItem(carts[i], variantId, 1, b.token)));
    const results = await Promise.all(buyers.map((b, i) => placeOrder(b.token, checkoutBody(carts[i]))));
    expect(results.map((r) => r.statusCode).filter((s) => s === 201)).toHaveLength(1);
    expect((await prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stockQty).toBe(0);
  });

  it('applies a percentage coupon and enforces its usage limit', async () => {
    const code = `SAVE${uid().toUpperCase()}`;
    const created = await app.inject({ method: 'POST', url: '/api/admin/coupons', headers: bearer(admin), payload: { code, type: 'PERCENT', value: 1000, usageLimit: 1 } });
    expect(created.statusCode).toBe(200);
    const { variantId } = await createProduct(5000);

    const a = await registerCustomer(app);
    const cartA = await newCart(app, a.token);
    await addItem(cartA, variantId, 1, a.token);
    const applied = await app.inject({ method: 'POST', url: `/api/cart/${cartA}/coupon`, headers: bearer(a.token), payload: { code } });
    expect(applied.statusCode).toBe(200);
    expect(applied.json().totals.discountMinor).toBe(500);
    const order = await placeOrder(a.token, checkoutBody(cartA));
    expect(order.json().order.totalMinor).toBe(4500);

    const b = await registerCustomer(app);
    const cartB = await newCart(app, b.token);
    await addItem(cartB, variantId, 1, b.token);
    const second = await app.inject({ method: 'POST', url: `/api/cart/${cartB}/coupon`, headers: bearer(b.token), payload: { code } });
    expect(second.statusCode).toBe(400);
  });

  it('enforces the country minimum order', async () => {
    await prisma.country.update({ where: { code: 'AE' }, data: { minOrderMinor: 10000 } });
    try {
      const c = await registerCustomer(app);
      const { variantId } = await createProduct(500);
      const cart = await newCart(app, c.token);
      await addItem(cart, variantId, 1, c.token);
      const r = await placeOrder(c.token, checkoutBody(cart));
      expect(r.statusCode).toBe(400);
    } finally {
      await prisma.country.update({ where: { code: 'AE' }, data: { minOrderMinor: 0 } });
    }
  });
});

describe('order lifecycle', () => {
  async function freshOrder(stock = 5) {
    const c = await registerCustomer(app);
    const { variantId } = await createProduct(1000, { trackStock: true, stockQty: stock });
    const cart = await newCart(app, c.token);
    await addItem(cart, variantId, 2, c.token);
    const r = await placeOrder(c.token, checkoutBody(cart));
    return { c, variantId, order: r.json().order as { id: number } };
  }
  const setStatus = (id: number, status: string, extra: object = {}) =>
    app.inject({ method: 'POST', url: `/api/admin/orders/${id}/status`, headers: bearer(admin), payload: { status, ...extra } });

  it('moves forward through the flow and refuses to go backwards', async () => {
    const { order, c } = await freshOrder();
    for (const s of ['CONFIRMED', 'PROCESSING', 'PACKED', 'SHIPPED', 'OUT_FOR_DELIVERY']) expect((await setStatus(order.id, s)).statusCode, s).toBe(200);
    expect((await setStatus(order.id, 'CONFIRMED')).statusCode).toBe(400);
    expect((await setStatus(order.id, 'DELIVERED')).statusCode).toBe(200);
    const done = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(done.paymentStatus).toBe('PAID'); // cash collected on delivery
    const history = await prisma.orderStatusHistory.count({ where: { orderId: order.id } });
    expect(history).toBeGreaterThanOrEqual(7);
    const inbox = await prisma.customerNotification.count({ where: { customerId: c.id } });
    expect(inbox).toBeGreaterThan(0);
  });

  it('cancelling restocks the items', async () => {
    const { order, variantId } = await freshOrder(5);
    expect((await prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stockQty).toBe(3);
    expect((await setStatus(order.id, 'CANCELLED')).statusCode).toBe(400); // reason required
    expect((await setStatus(order.id, 'CANCELLED', { cancelReason: 'Customer request' })).statusCode).toBe(200);
    expect((await prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stockQty).toBe(5);
  });

  it('customers can cancel only early, and only their own orders', async () => {
    const { order, c } = await freshOrder();
    const other = await registerCustomer(app);
    expect((await app.inject({ method: 'GET', url: `/api/me/orders/${order.id}`, headers: bearer(other.token) })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: `/api/me/orders/${order.id}/cancel`, headers: bearer(other.token), payload: {} })).statusCode).toBe(404);
    await setStatus(order.id, 'CONFIRMED');
    await setStatus(order.id, 'PROCESSING');
    expect((await app.inject({ method: 'POST', url: `/api/me/orders/${order.id}/cancel`, headers: bearer(c.token), payload: {} })).statusCode).toBe(400);
  });

  it('reorder puts the same items back in the cart', async () => {
    const { order, c, variantId } = await freshOrder();
    const cartToken = await newCart(app, c.token);
    const r = await app.inject({ method: 'POST', url: `/api/me/orders/${order.id}/reorder`, headers: bearer(c.token), payload: { cartToken } });
    expect(r.statusCode).toBe(200);
    const items = r.json().cart.items as { variantId: number; quantity: number }[];
    expect(items.find((i) => i.variantId === variantId)?.quantity).toBe(2);
  });
});
