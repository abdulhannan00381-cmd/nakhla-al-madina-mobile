import type { FastifyPluginAsyncZod, ZodTypeProvider } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { randomBytes } from 'node:crypto';
import { prisma } from '../../lib/prisma.js';
import { AppError, badRequest, notFound, unauthorized } from '../../lib/errors.js';
import { hashPassword, hashToken, newOpaqueToken, passwordProblem, verifyPassword } from '../../lib/security.js';
import { issueSession, revokeAllFor, revokeFamily, rotateSession } from '../../lib/sessions.js';
import { sendMail } from '../../lib/mailer.js';
import { createCart, getCartByToken, mergeCarts, priceCart, setItemQuantity, couponProblem } from '../../services/cart.js';
import { changeOrderStatus, createOrderFromCart, orderDetailInclude, orderToCustomerDto } from '../../services/orders.js';
import { listProducts, pricingContextFor, resolveCountry } from '../../services/catalog.js';
import { startCardPayment } from '../payments/service.js';

const email = z.string().trim().toLowerCase().email().max(190);
const phone = z.string().trim().regex(/^\+?[0-9 ()-]{7,20}$/, 'Invalid phone number');
const password = z.string().min(1).max(128);
const LOCK_AFTER = 5;
const LOCK_MINUTES = 15;

function customerDto(c: { id: number; email: string; name: string; phone: string | null; locale: string; themePref: string; countryCode: string | null; marketingOptIn: boolean; groupId: number | null; mustChangePassword: boolean }) {
  return { id: c.id, email: c.email, name: c.name, phone: c.phone, locale: c.locale, themePref: c.themePref, countryCode: c.countryCode, marketingOptIn: c.marketingOptIn, isWholesale: c.groupId != null, mustChangePassword: c.mustChangePassword };
}

const addressBody = z.object({
  label: z.string().trim().max(40).nullish(),
  fullName: z.string().trim().min(2).max(120),
  phone,
  countryCode: z.string().length(2).transform((s) => s.toUpperCase()),
  city: z.string().trim().min(2).max(80),
  area: z.string().trim().max(120).nullish(),
  line1: z.string().trim().min(3).max(200),
  line2: z.string().trim().max(200).nullish(),
  instructions: z.string().trim().max(300).nullish(),
  isDefault: z.boolean().optional(),
});

async function loadOwnedCart(req: FastifyRequest, token: string) {
  const cart = await getCartByToken(token);
  if (!cart) throw notFound('Cart');
  if (cart.customerId && cart.customerId !== req.customer?.id) throw notFound('Cart');
  return cart;
}

async function pricedView(req: FastifyRequest, token: string, city?: string) {
  const cart = (await loadOwnedCart(req, token))!;
  return priceCart(cart, { customerId: req.customer?.id ?? null, groupId: req.customer?.groupId ?? null, city });
}

const routes: FastifyPluginAsyncZod = async (app) => {
  // ───────────── Auth ─────────────
  app.post('/auth/register', { config: { rateLimit: { max: 10, timeWindow: '10 minutes' } }, schema: { tags: ['customer-auth'], body: z.object({ name: z.string().trim().min(2).max(120), email, password, phone: phone.optional(), guestCartToken: z.string().max(64).optional() }) } }, async (req) => {
    const pp = passwordProblem(req.body.password);
    if (pp) throw badRequest('WEAK_PASSWORD', pp);
    const exists = await prisma.customer.findUnique({ where: { email: req.body.email } });
    if (exists) throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists');
    const group = await prisma.customerGroup.findFirst({ where: { isDefault: true } });
    const c = await prisma.customer.create({ data: { email: req.body.email, name: req.body.name, phone: req.body.phone, passwordHash: await hashPassword(req.body.password), groupId: group?.id ?? null } });
    const tokens = await issueSession(app, req, 'customer', c.id);
    const cart = req.body.guestCartToken ? await mergeCarts(req.body.guestCartToken, c.id) : null;
    return { customer: customerDto(c), ...tokens, cartToken: cart?.token ?? null };
  });

  app.post('/auth/login', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } }, schema: { tags: ['customer-auth'], body: z.object({ email, password, guestCartToken: z.string().max(64).optional() }) } }, async (req) => {
    const c = await prisma.customer.findUnique({ where: { email: req.body.email } });
    const log = (success: boolean, reason?: string) => prisma.loginEvent.create({ data: { subjectType: 'customer', customerId: c?.id, email: req.body.email, success, reason, ip: req.ip, userAgent: req.headers['user-agent']?.slice(0, 300) } });
    if (c?.lockedUntil && c.lockedUntil > new Date()) {
      await log(false, 'locked');
      throw new AppError(423, 'ACCOUNT_LOCKED', 'Too many attempts. Try again in a few minutes.');
    }
    const ok = await verifyPassword(c?.passwordHash, req.body.password);
    if (!c || !ok || !c.isActive || c.deletedAt) {
      if (c) {
        const failed = c.failedLogins + 1;
        await prisma.customer.update({ where: { id: c.id }, data: { failedLogins: failed, lockedUntil: failed >= LOCK_AFTER ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null } });
      }
      await log(false, !c ? 'unknown' : !c.isActive ? 'inactive' : 'password');
      throw unauthorized('Email or password is incorrect');
    }
    await prisma.customer.update({ where: { id: c.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
    await log(true);
    const tokens = await issueSession(app, req, 'customer', c.id);
    let cart = req.body.guestCartToken ? await mergeCarts(req.body.guestCartToken, c.id) : await prisma.cart.findFirst({ where: { customerId: c.id }, orderBy: { updatedAt: 'desc' } });
    if (!cart) cart = await createCart(c.id, c.countryCode ?? 'AE');
    return { customer: customerDto(c), ...tokens, cartToken: cart.token };
  });

  app.post('/auth/refresh', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } }, schema: { tags: ['customer-auth'], body: z.object({ refreshToken: z.string().min(20).max(200) }) } }, async (req) => {
    const r = await rotateSession(app, req, 'customer', req.body.refreshToken);
    return { accessToken: r.accessToken, accessTokenExpiresIn: r.accessTokenExpiresIn, refreshToken: r.refreshToken };
  });

  app.post('/auth/logout', { schema: { tags: ['customer-auth'], body: z.object({ refreshToken: z.string().max(200).optional(), pushToken: z.string().max(400).optional() }) } }, async (req) => {
    if (req.body.refreshToken) {
      const row = await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(req.body.refreshToken) } });
      if (row) await revokeFamily(row.familyId);
    }
    if (req.body.pushToken) await prisma.pushToken.deleteMany({ where: { token: req.body.pushToken } });
    return { ok: true };
  });

  app.post('/auth/forgot-password', { config: { rateLimit: { max: 5, timeWindow: '15 minutes' } }, schema: { tags: ['customer-auth'], body: z.object({ email }) } }, async (req) => {
    const c = await prisma.customer.findUnique({ where: { email: req.body.email } });
    if (c && c.isActive && !c.deletedAt) {
      // 8-character code typed into the app (no deep-link dependency)
      const code = randomBytes(6).toString('base64url').replace(/[-_]/g, 'x').slice(0, 8).toUpperCase();
      await prisma.oneTimeToken.create({ data: { purpose: 'customer_reset', subjectId: c.id, tokenHash: hashToken(`${c.id}:${code}`), expiresAt: new Date(Date.now() + 30 * 60_000) } });
      await sendMail(c.email, 'Your Nakhla Al Madina password reset code', `Hello ${c.name},\n\nUse this code in the app to reset your password: ${code}\n\nIt expires in 30 minutes. If you did not request this, you can ignore this email.`);
    }
    return { ok: true }; // same response whether or not the account exists
  });

  app.post('/auth/reset-password', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } }, schema: { tags: ['customer-auth'], body: z.object({ email, code: z.string().trim().min(6).max(12), newPassword: password }) } }, async (req) => {
    const c = await prisma.customer.findUnique({ where: { email: req.body.email } });
    const invalid = badRequest('INVALID_CODE', 'The code is invalid or has expired');
    if (!c) throw invalid;
    const t = await prisma.oneTimeToken.findUnique({ where: { tokenHash: hashToken(`${c.id}:${req.body.code.toUpperCase()}`) } });
    if (!t || t.purpose !== 'customer_reset' || t.usedAt || t.expiresAt < new Date() || t.subjectId !== c.id) throw invalid;
    const pp = passwordProblem(req.body.newPassword);
    if (pp) throw badRequest('WEAK_PASSWORD', pp);
    await prisma.$transaction([
      prisma.oneTimeToken.update({ where: { id: t.id }, data: { usedAt: new Date() } }),
      prisma.customer.update({ where: { id: c.id }, data: { passwordHash: await hashPassword(req.body.newPassword), failedLogins: 0, lockedUntil: null, mustChangePassword: false } }),
    ]);
    await revokeAllFor('customer', c.id);
    return { ok: true };
  });

  // ───────────── Cart (guests and customers) ─────────────
  app.register(async (cartRaw) => {
    const cartApp = cartRaw.withTypeProvider<ZodTypeProvider>();
    cartApp.addHook('preHandler', app.optionalCustomer);
    const tokenP = z.object({ token: z.string().min(20).max(64) });

    cartApp.post('/cart', { schema: { tags: ['cart'], body: z.object({ countryCode: z.string().length(2).default('AE') }) } }, async (req) => {
      const country = await resolveCountry(req.body.countryCode);
      if (req.customer) {
        const existing = await prisma.cart.findFirst({ where: { customerId: req.customer.id }, orderBy: { updatedAt: 'desc' } });
        if (existing) return pricedView(req, existing.token);
      }
      const cart = await createCart(req.customer?.id ?? null, country.code);
      return pricedView(req, cart.token);
    });

    cartApp.get('/cart/:token', { schema: { tags: ['cart'], params: tokenP, querystring: z.object({ city: z.string().max(80).optional() }) } }, async (req) => pricedView(req, req.params.token, req.query.city));

    cartApp.post('/cart/:token/items', { schema: { tags: ['cart'], params: tokenP, body: z.object({ variantId: z.number().int().positive(), quantity: z.number().int().min(1).max(10000), mode: z.enum(['add', 'set']).default('add') }) } }, async (req) => {
      const cart = await loadOwnedCart(req, req.params.token);
      await setItemQuantity(cart.id, req.body.variantId, req.body.quantity, req.body.mode);
      return pricedView(req, req.params.token);
    });

    cartApp.patch('/cart/:token/items/:variantId', { schema: { tags: ['cart'], params: tokenP.extend({ variantId: z.coerce.number().int() }), body: z.object({ quantity: z.number().int().min(0).max(10000) }) } }, async (req) => {
      const cart = await loadOwnedCart(req, req.params.token);
      await setItemQuantity(cart.id, req.params.variantId, req.body.quantity, 'set');
      return pricedView(req, req.params.token);
    });

    cartApp.delete('/cart/:token/items/:variantId', { schema: { tags: ['cart'], params: tokenP.extend({ variantId: z.coerce.number().int() }) } }, async (req) => {
      const cart = await loadOwnedCart(req, req.params.token);
      await prisma.cartItem.deleteMany({ where: { cartId: cart.id, variantId: req.params.variantId } });
      return pricedView(req, req.params.token);
    });

    cartApp.put('/cart/:token/country', { schema: { tags: ['cart'], params: tokenP, body: z.object({ countryCode: z.string().length(2) }) } }, async (req) => {
      const cart = await loadOwnedCart(req, req.params.token);
      const country = await resolveCountry(req.body.countryCode);
      await prisma.cart.update({ where: { id: cart.id }, data: { countryCode: country.code } });
      return pricedView(req, req.params.token);
    });

    cartApp.post('/cart/:token/coupon', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } }, schema: { tags: ['cart'], params: tokenP, body: z.object({ code: z.string().trim().min(2).max(40) }) } }, async (req) => {
      const cart = await loadOwnedCart(req, req.params.token);
      const code = req.body.code.toUpperCase();
      const coupon = await prisma.coupon.findUnique({ where: { code } });
      const problem = await couponProblem(coupon, req.customer?.id ?? null);
      if (problem) throw badRequest(problem, 'This code cannot be applied');
      await prisma.cart.update({ where: { id: cart.id }, data: { couponCode: code } });
      const view = await pricedView(req, req.params.token);
      if (view.couponError) {
        await prisma.cart.update({ where: { id: cart.id }, data: { couponCode: null } });
        throw badRequest(view.couponError, 'This code cannot be applied to your cart');
      }
      return view;
    });

    cartApp.delete('/cart/:token/coupon', { schema: { tags: ['cart'], params: tokenP } }, async (req) => {
      const cart = await loadOwnedCart(req, req.params.token);
      await prisma.cart.update({ where: { id: cart.id }, data: { couponCode: null } });
      return pricedView(req, req.params.token);
    });
  });

  // ───────────── Authenticated customer area ─────────────
  app.register(async (meRaw) => {
    const me = meRaw.withTypeProvider<ZodTypeProvider>();
    me.addHook('preHandler', app.requireCustomer);
    const cid = (req: FastifyRequest) => req.customer!.id;

    me.get('/me', { schema: { tags: ['customer'] } }, async (req) => customerDto(await prisma.customer.findUniqueOrThrow({ where: { id: cid(req) } })));

    me.patch('/me', { schema: { tags: ['customer'], body: z.object({ name: z.string().trim().min(2).max(120).optional(), phone: phone.nullable().optional(), locale: z.enum(['en', 'ar']).optional(), themePref: z.enum(['system', 'light', 'dark']).optional(), countryCode: z.string().length(2).optional(), marketingOptIn: z.boolean().optional() }) } }, async (req) =>
      customerDto(await prisma.customer.update({ where: { id: cid(req) }, data: req.body })),
    );

    me.post('/me/password', { config: { rateLimit: { max: 5, timeWindow: '15 minutes' } }, schema: { tags: ['customer'], body: z.object({ currentPassword: password, newPassword: password }) } }, async (req) => {
      const c = await prisma.customer.findUniqueOrThrow({ where: { id: cid(req) } });
      if (!(await verifyPassword(c.passwordHash, req.body.currentPassword))) throw badRequest('WRONG_PASSWORD', 'Current password is incorrect');
      const pp = passwordProblem(req.body.newPassword);
      if (pp) throw badRequest('WEAK_PASSWORD', pp);
      await prisma.customer.update({ where: { id: c.id }, data: { passwordHash: await hashPassword(req.body.newPassword), mustChangePassword: false } });
      // keep the current session, revoke all others
      await prisma.refreshToken.updateMany({ where: { customerId: c.id, revokedAt: null, familyId: { not: req.customer!.sessionId } }, data: { revokedAt: new Date() } });
      return { ok: true };
    });

    me.delete('/me', { schema: { tags: ['customer'], body: z.object({ password }) } }, async (req) => {
      const c = await prisma.customer.findUniqueOrThrow({ where: { id: cid(req) } });
      if (!(await verifyPassword(c.passwordHash, req.body.password))) throw badRequest('WRONG_PASSWORD', 'Password is incorrect');
      await prisma.$transaction([
        prisma.address.deleteMany({ where: { customerId: c.id } }),
        prisma.favorite.deleteMany({ where: { customerId: c.id } }),
        prisma.pushToken.deleteMany({ where: { customerId: c.id } }),
        prisma.recentlyViewed.deleteMany({ where: { customerId: c.id } }),
        prisma.cart.deleteMany({ where: { customerId: c.id } }),
        prisma.customerNotification.deleteMany({ where: { customerId: c.id } }),
        prisma.refreshToken.deleteMany({ where: { customerId: c.id } }),
        prisma.customer.update({
          where: { id: c.id },
          data: { email: `deleted-${c.id}-${newOpaqueToken().slice(0, 8)}@deleted.invalid`, name: 'Deleted customer', phone: null, passwordHash: newOpaqueToken(), isActive: false, deletedAt: new Date(), notes: null, marketingOptIn: false },
        }),
      ]);
      return { ok: true };
    });

    // Addresses
    me.get('/me/addresses', { schema: { tags: ['customer'] } }, async (req) => prisma.address.findMany({ where: { customerId: cid(req) }, orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }] }));
    me.post('/me/addresses', { schema: { tags: ['customer'], body: addressBody } }, async (req) => {
      const count = await prisma.address.count({ where: { customerId: cid(req) } });
      if (count >= 20) throw badRequest('TOO_MANY_ADDRESSES', 'You can save up to 20 addresses');
      const isDefault = req.body.isDefault || count === 0;
      if (isDefault) await prisma.address.updateMany({ where: { customerId: cid(req) }, data: { isDefault: false } });
      return prisma.address.create({ data: { ...req.body, isDefault, customerId: cid(req) } });
    });
    me.put('/me/addresses/:id', { schema: { tags: ['customer'], params: z.object({ id: z.coerce.number().int() }), body: addressBody } }, async (req) => {
      const a = await prisma.address.findFirst({ where: { id: req.params.id, customerId: cid(req) } });
      if (!a) throw notFound('Address');
      if (req.body.isDefault) await prisma.address.updateMany({ where: { customerId: cid(req) }, data: { isDefault: false } });
      return prisma.address.update({ where: { id: a.id }, data: { ...req.body, isDefault: req.body.isDefault ?? a.isDefault } });
    });
    me.delete('/me/addresses/:id', { schema: { tags: ['customer'], params: z.object({ id: z.coerce.number().int() }) } }, async (req) => {
      const a = await prisma.address.findFirst({ where: { id: req.params.id, customerId: cid(req) } });
      if (!a) throw notFound('Address');
      await prisma.address.delete({ where: { id: a.id } });
      if (a.isDefault) {
        const next = await prisma.address.findFirst({ where: { customerId: cid(req) }, orderBy: { updatedAt: 'desc' } });
        if (next) await prisma.address.update({ where: { id: next.id }, data: { isDefault: true } });
      }
      return { ok: true };
    });

    // Favorites
    me.get('/me/favorites', { schema: { tags: ['customer'], querystring: z.object({ country: z.string().length(2).optional() }) } }, async (req) => {
      const favs = await prisma.favorite.findMany({ where: { customerId: cid(req) }, orderBy: { createdAt: 'desc' } });
      if (!favs.length) return { items: [] };
      const ctx = await pricingContextFor(await resolveCountry(req.query.country), req.customer!.groupId);
      const ids = favs.map((f) => f.productId);
      const { items } = await listProducts({ ids, pageSize: 100 }, ctx, new Set(ids));
      return { items };
    });
    me.put('/me/favorites/:productId', { schema: { tags: ['customer'], params: z.object({ productId: z.coerce.number().int() }) } }, async (req) => {
      const p = await prisma.product.findFirst({ where: { id: req.params.productId, deletedAt: null } });
      if (!p) throw notFound('Product');
      await prisma.favorite.upsert({ where: { customerId_productId: { customerId: cid(req), productId: p.id } }, create: { customerId: cid(req), productId: p.id }, update: {} });
      return { ok: true };
    });
    me.delete('/me/favorites/:productId', { schema: { tags: ['customer'], params: z.object({ productId: z.coerce.number().int() }) } }, async (req) => {
      await prisma.favorite.deleteMany({ where: { customerId: cid(req), productId: req.params.productId } });
      return { ok: true };
    });

    // Orders
    me.post(
      '/me/orders',
      {
        config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
        schema: {
          tags: ['orders'],
          summary: 'Place an order (send a unique Idempotency-Key header per checkout attempt)',
          headers: z.object({ 'idempotency-key': z.string().min(8).max(80) }).passthrough(),
          body: z.object({
            cartToken: z.string().min(20).max(64),
            paymentMethod: z.enum(['cod', 'card']),
            contactName: z.string().trim().min(2).max(120),
            contactPhone: phone,
            contactEmail: email,
            countryCode: z.string().length(2).transform((s) => s.toUpperCase()),
            city: z.string().trim().min(2).max(80),
            area: z.string().trim().max(120).nullish(),
            line1: z.string().trim().min(3).max(200),
            line2: z.string().trim().max(200).nullish(),
            instructions: z.string().trim().max(500).nullish(),
            deliveryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
            deliverySlot: z.string().max(40).nullish(),
            saveAddress: z.boolean().optional(),
          }),
        },
      },
      async (req, reply) => {
        const { order, created } = await createOrderFromCart(cid(req), { ...req.body, idempotencyKey: req.headers['idempotency-key'] as string });
        let paymentUrl: string | null = null;
        if (order.paymentMethod === 'card' && order.paymentStatus === 'PENDING') {
          paymentUrl = (await startCardPayment(order.id)).redirectUrl;
        }
        const full = await prisma.order.findUniqueOrThrow({ where: { id: order.id }, include: orderDetailInclude });
        return reply.status(created ? 201 : 200).send({ order: orderToCustomerDto(full), paymentUrl, duplicate: !created });
      },
    );

    me.get('/me/orders', { schema: { tags: ['orders'], querystring: z.object({ page: z.coerce.number().int().min(1).default(1) }) } }, async (req) => {
      const where = { customerId: cid(req) };
      const [rows, total] = await Promise.all([
        prisma.order.findMany({ where, orderBy: { placedAt: 'desc' }, skip: (req.query.page - 1) * 20, take: 20, include: orderDetailInclude }),
        prisma.order.count({ where }),
      ]);
      return { total, items: rows.map(orderToCustomerDto) };
    });

    me.get('/me/orders/:id', { schema: { tags: ['orders'], params: z.object({ id: z.coerce.number().int() }) } }, async (req) => {
      const o = await prisma.order.findFirst({ where: { id: req.params.id, customerId: cid(req) }, include: orderDetailInclude });
      if (!o) throw notFound('Order');
      return orderToCustomerDto(o);
    });

    me.post('/me/orders/:id/cancel', { schema: { tags: ['orders'], params: z.object({ id: z.coerce.number().int() }), body: z.object({ reason: z.string().trim().max(300).optional() }) } }, async (req) => {
      const o = await prisma.order.findFirst({ where: { id: req.params.id, customerId: cid(req) } });
      if (!o) throw notFound('Order');
      await changeOrderStatus(o.id, 'CANCELLED', { byCustomer: true, cancelReason: req.body.reason ? `Customer: ${req.body.reason}` : 'Cancelled by customer', note: 'Cancelled by customer' });
      return orderToCustomerDto(await prisma.order.findUniqueOrThrow({ where: { id: o.id }, include: orderDetailInclude }));
    });

    me.post('/me/orders/:id/pay', { schema: { tags: ['orders'], summary: 'Start (or restart) card payment for an unpaid card order', params: z.object({ id: z.coerce.number().int() }) } }, async (req) => {
      const o = await prisma.order.findFirst({ where: { id: req.params.id, customerId: cid(req) } });
      if (!o) throw notFound('Order');
      return startCardPayment(o.id);
    });

    me.post('/me/orders/:id/reorder', { schema: { tags: ['orders'], summary: 'Add available items of a past order to the cart at current prices', params: z.object({ id: z.coerce.number().int() }), body: z.object({ cartToken: z.string().min(20).max(64) }) } }, async (req) => {
      const o = await prisma.order.findFirst({ where: { id: req.params.id, customerId: cid(req) }, include: { items: true } });
      if (!o) throw notFound('Order');
      const cart = await loadOwnedCart(req, req.body.cartToken);
      let added = 0;
      const unavailable: string[] = [];
      for (const it of o.items) {
        try {
          if (!it.variantId) throw new Error('gone');
          await setItemQuantity(cart.id, it.variantId, it.quantity, 'add');
          added++;
        } catch {
          unavailable.push(it.productName);
        }
      }
      return { added, unavailable, cart: await pricedView(req, req.body.cartToken) };
    });

    // Reviews (verified purchasers only; moderated)
    me.post('/me/reviews', { config: { rateLimit: { max: 10, timeWindow: '1 hour' } }, schema: { tags: ['customer'], body: z.object({ productId: z.number().int(), rating: z.number().int().min(1).max(5), title: z.string().trim().max(120).optional(), body: z.string().trim().max(2000).optional() }) } }, async (req) => {
      const item = await prisma.orderItem.findFirst({ where: { productId: req.body.productId, order: { customerId: cid(req), status: 'DELIVERED' } }, orderBy: { id: 'desc' } });
      if (!item) throw badRequest('NOT_VERIFIED_PURCHASE', 'Only customers who received this product can review it');
      const exists = await prisma.review.findUnique({ where: { productId_customerId: { productId: req.body.productId, customerId: cid(req) } } });
      if (exists) throw new AppError(409, 'ALREADY_REVIEWED', 'You have already reviewed this product');
      const r = await prisma.review.create({ data: { ...req.body, customerId: cid(req), orderId: item.orderId } });
      return { id: r.id, status: r.status };
    });

    // Push tokens & inbox
    me.post('/me/push-tokens', { schema: { tags: ['customer'], body: z.object({ token: z.string().min(20).max(400), platform: z.enum(['android', 'ios']) }) } }, async (req) => {
      await prisma.pushToken.upsert({ where: { token: req.body.token }, create: { token: req.body.token, platform: req.body.platform, customerId: cid(req) }, update: { customerId: cid(req), lastSeenAt: new Date(), platform: req.body.platform } });
      return { ok: true };
    });
    me.get('/me/notifications', { schema: { tags: ['customer'] } }, async (req) => {
      const items = await prisma.customerNotification.findMany({ where: { customerId: cid(req) }, orderBy: { createdAt: 'desc' }, take: 100 });
      return { unread: items.filter((i) => !i.readAt).length, items };
    });
    me.post('/me/notifications/read', { schema: { tags: ['customer'], body: z.object({ ids: z.array(z.number().int()).max(200).optional() }) } }, async (req) => {
      await prisma.customerNotification.updateMany({ where: { customerId: cid(req), readAt: null, ...(req.body.ids ? { id: { in: req.body.ids } } : {}) }, data: { readAt: new Date() } });
      return { ok: true };
    });
  });
};

export default routes;
