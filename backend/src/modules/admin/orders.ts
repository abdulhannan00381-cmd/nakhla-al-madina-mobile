import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { OrderStatus, Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { sendExport, type Row } from '../../lib/export.js';
import { invoicePdf, packingSlipPdf } from '../../lib/pdf.js';
import { mediaUrls } from '../../lib/images.js';
import { generatePassword, hashPassword } from '../../lib/security.js';
import { revokeAllFor } from '../../lib/sessions.js';
import { calculateTotals, unitPrice } from '../../lib/pricing.js';
import { changeOrderStatus, EDITABLE_STATUSES, notifyOrderStatus } from '../../services/orders.js';
import { pricingContextFor, resolveCountry } from '../../services/catalog.js';
import { getSetting } from '../../services/settings.js';
import { refundOrder, startCardPayment } from '../payments/service.js';
import { tapConfigured } from '../payments/tap.js';

const idP = z.object({ id: z.coerce.number().int() });
const STATUSES = ['RECEIVED', 'CONFIRMED', 'PROCESSING', 'PACKED', 'SHIPPED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'] as const;
const PAY = ['PENDING', 'AUTHORIZED', 'PAID', 'PARTIALLY_REFUNDED', 'REFUNDED', 'FAILED', 'CANCELLED'] as const;

const orderQ = z.object({
  q: z.string().max(100).optional(),
  status: z.string().max(200).optional(), // comma separated
  paymentStatus: z.enum(PAY).optional(),
  paymentMethod: z.enum(['cod', 'card']).optional(),
  country: z.string().length(2).optional(),
  customerId: z.coerce.number().int().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  deliveryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  zoneId: z.coerce.number().int().optional(),
  avocado: z.enum(['true']).optional(),
  sort: z.enum(['-placedAt', 'placedAt', '-total', 'total']).default('-placedAt'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});

function orderWhere(q: z.infer<typeof orderQ>): Prisma.OrderWhereInput {
  const statuses = q.status?.split(',').filter((s): s is OrderStatus => (STATUSES as readonly string[]).includes(s));
  return {
    ...(statuses?.length ? { status: { in: statuses } } : {}),
    ...(q.paymentStatus ? { paymentStatus: q.paymentStatus } : {}),
    ...(q.paymentMethod ? { paymentMethod: q.paymentMethod } : {}),
    ...(q.country ? { countryCode: q.country.toUpperCase() } : {}),
    ...(q.customerId ? { customerId: q.customerId } : {}),
    ...(q.zoneId ? { deliveryZoneId: q.zoneId } : {}),
    ...(q.deliveryDate ? { deliveryDate: new Date(`${q.deliveryDate}T00:00:00Z`) } : {}),
    ...(q.avocado ? { items: { some: { isAvocado: true } } } : {}),
    ...(q.from || q.to ? { placedAt: { ...(q.from ? { gte: new Date(`${q.from}T00:00:00Z`) } : {}), ...(q.to ? { lte: new Date(`${q.to}T23:59:59.999Z`) } : {}) } } : {}),
    ...(q.q ? { OR: [{ number: { contains: q.q } }, { contactName: { contains: q.q } }, { contactEmail: { contains: q.q } }, { contactPhone: { contains: q.q } }, { trackingNumber: q.q }] } : {}),
  };
}

const routes: FastifyPluginAsyncZod = async (app) => {
  // ═════════════ Orders ═════════════
  app.get('/orders', { preHandler: app.requireAdmin('orders', 'view'), schema: { tags: ['admin-orders'], querystring: orderQ } }, async (req) => {
    const q = req.query;
    const where = orderWhere(q);
    const orderBy: Prisma.OrderOrderByWithRelationInput = q.sort.endsWith('total') ? { totalMinor: q.sort.startsWith('-') ? 'desc' : 'asc' } : { placedAt: q.sort.startsWith('-') ? 'desc' : 'asc' };
    const [items, total, counts] = await Promise.all([
      prisma.order.findMany({ where, orderBy, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { _count: { select: { items: true } } } }),
      prisma.order.count({ where }),
      prisma.order.groupBy({ by: ['status'], _count: true }),
    ]);
    return {
      total, page: q.page, pageSize: q.pageSize,
      statusCounts: Object.fromEntries(counts.map((c) => [c.status, c._count])),
      items: items.map((o) => ({ id: o.id, number: o.number, status: o.status, paymentStatus: o.paymentStatus, paymentMethod: o.paymentMethod, customerId: o.customerId, contactName: o.contactName, countryCode: o.countryCode, city: o.city, currency: o.currency, minorUnit: o.currencyMinorUnit, totalMinor: o.totalMinor, itemCount: o._count.items, placedAt: o.placedAt, deliveryDate: o.deliveryDate, deliverySlot: o.deliverySlot })),
    };
  });

  app.get('/orders/:id', { preHandler: app.requireAdmin('orders', 'view'), schema: { tags: ['admin-orders'], params: idP } }, async (req) => {
    const o = await prisma.order.findUnique({ where: { id: req.params.id }, include: { items: true, history: { orderBy: { createdAt: 'asc' } }, payments: true, refunds: true, notes: { orderBy: { createdAt: 'desc' } }, customer: { select: { id: true, name: true, email: true, phone: true, groupId: true } } } });
    if (!o) throw notFound('Order');
    const adminIds = [...o.history.map((h) => h.adminUserId), ...o.notes.map((n) => n.adminUserId), ...o.refunds.map((r) => r.adminUserId)].filter((x): x is number => !!x);
    const admins = await prisma.adminUser.findMany({ where: { id: { in: adminIds } }, select: { id: true, name: true } });
    const nameOf = (id: number | null) => admins.find((a) => a.id === id)?.name ?? null;
    const zone = o.deliveryZoneId ? await prisma.deliveryZone.findUnique({ where: { id: o.deliveryZoneId } }) : null;
    return {
      ...o,
      zone: zone ? { id: zone.id, name: zone.name } : null,
      items: o.items.map((i) => ({ ...i, image: mediaUrls(i.imageKey)?.thumb ?? null })),
      history: o.history.map((h) => ({ ...h, adminName: nameOf(h.adminUserId) })),
      notes: o.notes.map((n) => ({ ...n, adminName: nameOf(n.adminUserId) })),
      refunds: o.refunds.map((r) => ({ ...r, adminName: nameOf(r.adminUserId) })),
      editable: EDITABLE_STATUSES.includes(o.status),
      refundableMinor: ['PAID', 'PARTIALLY_REFUNDED'].includes(o.paymentStatus) ? o.totalMinor - o.refundedMinor : 0,
      gatewayRefund: o.payments.some((p) => p.provider === 'tap' && p.providerRef && ['PAID', 'PARTIALLY_REFUNDED'].includes(p.status)) && tapConfigured(),
    };
  });

  app.post('/orders/:id/status', { preHandler: app.requireAdmin('orders', 'edit'), schema: { tags: ['admin-orders'], params: idP, body: z.object({ status: z.enum(STATUSES), note: z.string().trim().max(300).optional(), cancelReason: z.string().trim().max(300).optional() }) } }, async (req) => {
    const before = await prisma.order.findUniqueOrThrow({ where: { id: req.params.id } });
    if (req.body.status === 'CANCELLED' && !req.body.cancelReason) throw badRequest('REASON_REQUIRED', 'Enter a cancellation reason');
    const after = await changeOrderStatus(before.id, req.body.status, { note: req.body.note, cancelReason: req.body.cancelReason, adminUserId: req.admin!.id });
    await audit(req, 'status_change', 'order', after.id, { status: before.status }, { status: after.status, note: req.body.note });
    return { ok: true, status: after.status };
  });

  app.post('/orders/bulk-status', { preHandler: app.requireAdmin('orders', 'edit'), schema: { tags: ['admin-orders'], body: z.object({ ids: z.array(z.number().int()).min(1).max(200), status: z.enum(STATUSES), note: z.string().max(300).optional(), cancelReason: z.string().max(300).optional() }) } }, async (req) => {
    if (req.body.status === 'CANCELLED' && !req.body.cancelReason) throw badRequest('REASON_REQUIRED', 'Enter a cancellation reason');
    const results: { id: number; ok: boolean; error?: string }[] = [];
    for (const id of req.body.ids) {
      try {
        const before = await prisma.order.findUniqueOrThrow({ where: { id } });
        await changeOrderStatus(id, req.body.status, { note: req.body.note, cancelReason: req.body.cancelReason, adminUserId: req.admin!.id });
        await audit(req, 'status_change', 'order', id, { status: before.status }, { status: req.body.status });
        results.push({ id, ok: true });
      } catch (e) {
        results.push({ id, ok: false, error: (e as Error).message });
      }
    }
    return { results, updated: results.filter((r) => r.ok).length };
  });

  app.patch('/orders/:id', {
    preHandler: app.requireAdmin('orders', 'edit'),
    schema: { tags: ['admin-orders'], params: idP, body: z.object({ trackingCarrier: z.string().max(80).nullish(), trackingNumber: z.string().max(120).nullish(), trackingUrl: z.string().url().max(400).nullish().or(z.literal('')), deliveryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(), deliverySlot: z.string().max(40).nullish(), paymentStatus: z.enum(PAY).optional() }) },
  }, async (req) => {
    const before = await prisma.order.findUniqueOrThrow({ where: { id: req.params.id } });
    const data: Prisma.OrderUpdateInput = { ...req.body, trackingUrl: req.body.trackingUrl || null, deliveryDate: req.body.deliveryDate === undefined ? undefined : req.body.deliveryDate ? new Date(`${req.body.deliveryDate}T00:00:00Z`) : null };
    if (req.body.paymentStatus && before.paymentMethod === 'card' && ['PAID', 'REFUNDED'].includes(req.body.paymentStatus)) {
      throw badRequest('USE_GATEWAY', 'Card payment status is synced from the gateway; use refunds for card orders');
    }
    const after = await prisma.order.update({ where: { id: before.id }, data });
    if (req.body.paymentStatus) await prisma.payment.updateMany({ where: { orderId: before.id, provider: 'cod' }, data: { status: req.body.paymentStatus } });
    await audit(req, 'update', 'order', after.id, before, after);
    if ((req.body.trackingNumber && req.body.trackingNumber !== before.trackingNumber) || (req.body.trackingUrl && req.body.trackingUrl !== before.trackingUrl)) void notifyOrderStatus(after).catch(() => undefined);
    return { ok: true };
  });

  /** Edit quantities / remove lines before the order is packed. Totals are recalculated server-side. */
  app.put('/orders/:id/items', { preHandler: app.requireAdmin('orders', 'edit'), schema: { tags: ['admin-orders'], params: idP, body: z.object({ items: z.array(z.object({ id: z.number().int().optional(), variantId: z.number().int().optional(), quantity: z.number().int().min(0).max(100000) })).min(1), note: z.string().max(300).optional() }) } }, async (req) => {
    const o = await prisma.order.findUnique({ where: { id: req.params.id }, include: { items: true, payments: true } });
    if (!o) throw notFound('Order');
    if (!EDITABLE_STATUSES.includes(o.status)) throw badRequest('NOT_EDITABLE', 'Orders can only be edited before they are packed');
    if (o.paymentMethod === 'card' && o.paymentStatus !== 'PENDING' && o.paymentStatus !== 'FAILED') throw badRequest('PAID_CARD_ORDER', 'Paid card orders cannot be edited. Refund the difference instead.');
    const country = await resolveCountry(o.countryCode);
    const customer = await prisma.customer.findUnique({ where: { id: o.customerId } });
    const ctx = await pricingContextFor(country, customer?.groupId);
    const before = o.items.map((i) => ({ name: i.productName, qty: i.quantity, unit: i.unitPriceMinor }));
    await prisma.$transaction(async (tx) => {
      for (const it of req.body.items) {
        const existing = it.id ? o.items.find((x) => x.id === it.id) : undefined;
        if (existing) {
          const delta = it.quantity - existing.quantity;
          if (delta !== 0 && existing.variantId) {
            const v = await tx.productVariant.findUnique({ where: { id: existing.variantId } });
            if (v?.trackStock) {
              if (delta > 0 && v.stockQty < delta) throw badRequest('OUT_OF_STOCK', `Not enough stock for ${existing.productName}`);
              const u = await tx.productVariant.update({ where: { id: v.id }, data: { stockQty: { decrement: delta } } });
              await tx.inventoryMovement.create({ data: { variantId: v.id, delta: -delta, balance: u.stockQty, reason: 'ORDER_EDITED', orderId: o.id, adminUserId: req.admin!.id } });
            }
          }
          if (it.quantity === 0) await tx.orderItem.delete({ where: { id: existing.id } });
          else await tx.orderItem.update({ where: { id: existing.id }, data: { quantity: it.quantity, lineTotalMinor: existing.unitPriceMinor * it.quantity } });
        } else if (it.variantId && it.quantity > 0) {
          const v = await tx.productVariant.findUnique({ where: { id: it.variantId }, include: { product: { include: { images: { take: 1, orderBy: { sortOrder: 'asc' }, include: { media: true } } } }, groupPrices: true, tierPrices: true, countryPrices: true } });
          if (!v) throw notFound('Product');
          const price = unitPrice(v, it.quantity, ctx);
          if (price.currency !== o.currency) throw badRequest('CURRENCY_MISMATCH', 'Product price is in a different currency from the order');
          if (v.trackStock) {
            if (v.stockQty < it.quantity) throw badRequest('OUT_OF_STOCK', `Not enough stock for ${v.product.name}`);
            const u = await tx.productVariant.update({ where: { id: v.id }, data: { stockQty: { decrement: it.quantity } } });
            await tx.inventoryMovement.create({ data: { variantId: v.id, delta: -it.quantity, balance: u.stockQty, reason: 'ORDER_EDITED', orderId: o.id, adminUserId: req.admin!.id } });
          }
          await tx.orderItem.create({ data: { orderId: o.id, variantId: v.id, productId: v.productId, productName: v.product.name, variantName: v.name, sku: v.sku, imageKey: v.product.images[0]?.media.storageKey, unitPriceMinor: price.unitMinor, quantity: it.quantity, lineTotalMinor: price.unitMinor * it.quantity, isAvocado: v.product.isAvocado } });
        }
      }
      const items = await tx.orderItem.findMany({ where: { orderId: o.id } });
      if (!items.length) throw badRequest('EMPTY_ORDER', 'An order needs at least one item. Cancel the order instead.');
      const subtotal = items.reduce((s, i) => s + i.lineTotalMinor, 0);
      const discount = Math.min(o.discountMinor, subtotal);
      const totals = calculateTotals({
        currency: o.currency,
        lines: [{ unitMinor: subtotal - discount, quantity: 1 }],
        country: { deliveryFeeMinor: o.deliveryFeeMinor, freeDeliveryThresholdMinor: null, minOrderMinor: 0, taxRateBps: o.taxRateBps, taxInclusive: o.taxInclusive, taxOnDelivery: country.taxOnDelivery },
      });
      await tx.order.update({ where: { id: o.id }, data: { subtotalMinor: subtotal, discountMinor: discount, taxMinor: totals.taxMinor, totalMinor: totals.totalMinor } });
      await tx.payment.updateMany({ where: { orderId: o.id, status: 'PENDING' }, data: { amountMinor: totals.totalMinor, ...(o.paymentMethod === 'card' ? { providerRef: null, redirectUrl: null } : {}) } });
      await tx.orderNote.create({ data: { orderId: o.id, adminUserId: req.admin!.id, body: `Items edited${req.body.note ? `: ${req.body.note}` : ''}` } });
    });
    const after = await prisma.order.findUniqueOrThrow({ where: { id: o.id }, include: { items: true } });
    await audit(req, 'edit_items', 'order', o.id, { items: before, totalMinor: o.totalMinor }, { items: after.items.map((i) => ({ name: i.productName, qty: i.quantity, unit: i.unitPriceMinor })), totalMinor: after.totalMinor });
    return { ok: true, totalMinor: after.totalMinor };
  });

  app.post('/orders/:id/notes', { preHandler: app.requireAdmin('orders', 'edit'), schema: { tags: ['admin-orders'], params: idP, body: z.object({ body: z.string().trim().min(1).max(4000) }) } }, async (req) => {
    const n = await prisma.orderNote.create({ data: { orderId: req.params.id, adminUserId: req.admin!.id, body: req.body.body } });
    await audit(req, 'create', 'order_note', n.id, null, { orderId: req.params.id });
    return n;
  });

  app.post('/orders/:id/refund', { preHandler: app.requireAdmin('orders', 'edit'), schema: { tags: ['admin-orders'], params: idP, body: z.object({ amountMinor: z.number().int().min(1), reason: z.string().trim().min(2).max(300), restock: z.boolean().default(false) }) } }, async (req) => {
    const r = await refundOrder(req.params.id, req.body.amountMinor, req.body.reason, req.admin!.id, req.body.restock);
    await audit(req, 'refund', 'order', req.params.id, null, { ...req.body, ...r });
    return r;
  });

  app.post('/orders/:id/payment-link', { preHandler: app.requireAdmin('orders', 'edit'), schema: { tags: ['admin-orders'], params: idP } }, async (req) => startCardPayment(req.params.id));

  app.get('/orders/:id/invoice.pdf', { preHandler: app.requireAdmin('orders', 'view'), schema: { tags: ['admin-orders'], params: idP } }, async (req, reply) => {
    const o = await prisma.order.findUnique({ where: { id: req.params.id }, include: { items: true } });
    if (!o) throw notFound('Order');
    const [contact, store] = await Promise.all([getSetting('contact'), getSetting('store')]);
    return reply.type('application/pdf').header('Content-Disposition', `inline; filename="invoice-${o.number}.pdf"`).send(await invoicePdf(o, contact, store.taxRegistrationNumber, store.invoiceFooter));
  });

  app.get('/orders/:id/packing-slip.pdf', { preHandler: app.requireAdmin('orders', 'view'), schema: { tags: ['admin-orders'], params: idP } }, async (req, reply) => {
    const o = await prisma.order.findUnique({ where: { id: req.params.id }, include: { items: true } });
    if (!o) throw notFound('Order');
    return reply.type('application/pdf').header('Content-Disposition', `inline; filename="packing-slip-${o.number}.pdf"`).send(await packingSlipPdf(o, await getSetting('contact')));
  });

  app.get('/orders-export', { preHandler: app.requireAdmin('orders', 'export'), schema: { tags: ['admin-orders'], querystring: orderQ.extend({ format: z.enum(['csv', 'xlsx']).default('csv'), lines: z.enum(['true', 'false']).default('false') }) } }, async (req, reply) => {
    const rows = await prisma.order.findMany({ where: orderWhere(req.query), orderBy: { placedAt: 'desc' }, include: { items: true }, take: 50000 });
    const amt = (m: number, u: number) => (m / 10 ** u).toFixed(u);
    let out: Row[];
    if (req.query.lines === 'true') {
      out = rows.flatMap((o) => o.items.map((i) => ({ order: o.number, placed_at: o.placedAt, status: o.status, customer: o.contactName, country: o.countryCode, product: i.productName, variant: i.variantName, sku: i.sku, quantity: i.quantity, unit_price: amt(i.unitPriceMinor, o.currencyMinorUnit), line_total: amt(i.lineTotalMinor, o.currencyMinorUnit), currency: o.currency })));
    } else {
      out = rows.map((o) => ({
        order: o.number, placed_at: o.placedAt, status: o.status, payment_method: o.paymentMethod, payment_status: o.paymentStatus, customer: o.contactName, email: o.contactEmail, phone: o.contactPhone,
        country: o.countryCode, city: o.city, items: o.items.reduce((s, i) => s + i.quantity, 0), currency: o.currency, subtotal: amt(o.subtotalMinor, o.currencyMinorUnit), discount: amt(o.discountMinor, o.currencyMinorUnit),
        delivery: amt(o.deliveryFeeMinor, o.currencyMinorUnit), tax: amt(o.taxMinor, o.currencyMinorUnit), total: amt(o.totalMinor, o.currencyMinorUnit), refunded: amt(o.refundedMinor, o.currencyMinorUnit), coupon: o.couponCode,
        delivery_date: o.deliveryDate?.toISOString().slice(0, 10), delivery_slot: o.deliverySlot, tracking: o.trackingNumber,
      }));
    }
    await audit(req, 'export', 'order', null, null, { count: rows.length });
    return sendExport(reply, req.query.lines === 'true' ? 'order-lines' : 'orders', req.query.format, out);
  });

  // ═════════════ Customers ═════════════
  const custQ = z.object({ q: z.string().max(100).optional(), groupId: z.coerce.number().int().optional(), status: z.enum(['active', 'inactive', 'all']).default('all'), country: z.string().length(2).optional(), sort: z.enum(['-createdAt', 'createdAt', 'name', '-lastLoginAt']).default('-createdAt'), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(200).default(25) });
  const custWhere = (q: z.infer<typeof custQ>): Prisma.CustomerWhereInput => ({
    deletedAt: null,
    ...(q.status === 'active' ? { isActive: true } : q.status === 'inactive' ? { isActive: false } : {}),
    ...(q.groupId ? { groupId: q.groupId } : {}),
    ...(q.country ? { countryCode: q.country } : {}),
    ...(q.q ? { OR: [{ name: { contains: q.q } }, { email: { contains: q.q } }, { phone: { contains: q.q } }] } : {}),
  });

  async function lifetime(ids: number[]) {
    const agg = await prisma.order.groupBy({ by: ['customerId', 'currency'], where: { customerId: { in: ids }, status: { not: 'CANCELLED' } }, _sum: { totalMinor: true, refundedMinor: true }, _count: true });
    const map = new Map<number, { orders: number; ltv: { currency: string; amountMinor: number }[] }>();
    for (const a of agg) {
      const e = map.get(a.customerId) ?? { orders: 0, ltv: [] };
      e.orders += a._count;
      e.ltv.push({ currency: a.currency, amountMinor: (a._sum.totalMinor ?? 0) - (a._sum.refundedMinor ?? 0) });
      map.set(a.customerId, e);
    }
    return map;
  }

  app.get('/customers', { preHandler: app.requireAdmin('customers', 'view'), schema: { tags: ['admin-customers'], querystring: custQ } }, async (req) => {
    const q = req.query;
    const where = custWhere(q);
    const orderBy: Prisma.CustomerOrderByWithRelationInput = q.sort === 'name' ? { name: 'asc' } : q.sort === '-lastLoginAt' ? { lastLoginAt: 'desc' } : { createdAt: q.sort === 'createdAt' ? 'asc' : 'desc' };
    const [rows, total] = await Promise.all([prisma.customer.findMany({ where, orderBy, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { group: true } }), prisma.customer.count({ where })]);
    const lt = await lifetime(rows.map((r) => r.id));
    return { total, page: q.page, pageSize: q.pageSize, items: rows.map((c) => ({ id: c.id, name: c.name, email: c.email, phone: c.phone, isActive: c.isActive, group: c.group ? { id: c.group.id, name: c.group.name } : null, countryCode: c.countryCode, createdAt: c.createdAt, lastLoginAt: c.lastLoginAt, orders: lt.get(c.id)?.orders ?? 0, ltv: lt.get(c.id)?.ltv ?? [] })) };
  });

  app.get('/customers/:id', { preHandler: app.requireAdmin('customers', 'view'), schema: { tags: ['admin-customers'], params: idP } }, async (req) => {
    const c = await prisma.customer.findFirst({ where: { id: req.params.id }, include: { group: true, addresses: true } });
    if (!c) throw notFound('Customer');
    const orders = await prisma.order.findMany({ where: { customerId: c.id }, orderBy: { placedAt: 'desc' }, take: 100 });
    const lt = (await lifetime([c.id])).get(c.id);
    const { passwordHash: _p, ...rest } = c;
    return { ...rest, orders: orders.map((o) => ({ id: o.id, number: o.number, status: o.status, paymentStatus: o.paymentStatus, totalMinor: o.totalMinor, currency: o.currency, minorUnit: o.currencyMinorUnit, placedAt: o.placedAt })), orderCount: lt?.orders ?? 0, ltv: lt?.ltv ?? [], favoritesCount: await prisma.favorite.count({ where: { customerId: c.id } }) };
  });

  const custBody = z.object({ name: z.string().trim().min(2).max(120), email: z.string().trim().toLowerCase().email(), phone: z.string().trim().max(30).nullish(), groupId: z.number().int().nullish(), countryCode: z.string().length(2).nullish(), notes: z.string().max(4000).nullish(), isActive: z.boolean().default(true) });

  /** Manual account creation, e.g. for hotel / restaurant wholesale buyers. */
  app.post('/customers', { preHandler: app.requireAdmin('customers', 'create'), schema: { tags: ['admin-customers'], body: custBody } }, async (req) => {
    const exists = await prisma.customer.findUnique({ where: { email: req.body.email } });
    if (exists) throw badRequest('EMAIL_TAKEN', 'A customer with this email already exists');
    const temporaryPassword = generatePassword();
    const c = await prisma.customer.create({ data: { ...req.body, passwordHash: await hashPassword(temporaryPassword), mustChangePassword: true, createdById: req.admin!.id } });
    await audit(req, 'create', 'customer', c.id, null, { email: c.email, name: c.name, groupId: c.groupId });
    return { id: c.id, temporaryPassword };
  });

  app.patch('/customers/:id', { preHandler: app.requireAdmin('customers', 'edit'), schema: { tags: ['admin-customers'], params: idP, body: custBody.partial() } }, async (req) => {
    const before = await prisma.customer.findUnique({ where: { id: req.params.id } });
    if (!before || before.deletedAt) throw notFound('Customer');
    const after = await prisma.customer.update({ where: { id: before.id }, data: req.body });
    if (req.body.isActive === false) await revokeAllFor('customer', after.id);
    await audit(req, 'update', 'customer', after.id, before, after);
    return { ok: true };
  });

  app.post('/customers/:id/reset-password', { preHandler: app.requireAdmin('customers', 'edit'), schema: { tags: ['admin-customers'], params: idP } }, async (req) => {
    const temporaryPassword = generatePassword();
    await prisma.customer.update({ where: { id: req.params.id }, data: { passwordHash: await hashPassword(temporaryPassword), mustChangePassword: true, failedLogins: 0, lockedUntil: null } });
    await revokeAllFor('customer', req.params.id);
    await audit(req, 'reset_password', 'customer', req.params.id);
    return { temporaryPassword };
  });

  app.get('/customers-export', { preHandler: app.requireAdmin('customers', 'export'), schema: { tags: ['admin-customers'], querystring: custQ.extend({ format: z.enum(['csv', 'xlsx']).default('csv') }) } }, async (req, reply) => {
    const rows = await prisma.customer.findMany({ where: custWhere(req.query), include: { group: true }, orderBy: { createdAt: 'desc' } });
    const lt = await lifetime(rows.map((r) => r.id));
    await audit(req, 'export', 'customer', null, null, { count: rows.length });
    return sendExport(reply, 'customers', req.query.format, rows.map((c) => ({ id: c.id, name: c.name, email: c.email, phone: c.phone, group: c.group?.name, country: c.countryCode, active: c.isActive, orders: lt.get(c.id)?.orders ?? 0, lifetime_value: (lt.get(c.id)?.ltv ?? []).map((l) => `${l.currency} ${(l.amountMinor / (l.currency === 'AED' || l.currency === 'QAR' ? 100 : 1000)).toFixed(l.currency === 'AED' || l.currency === 'QAR' ? 2 : 3)}`).join(' + '), marketing_opt_in: c.marketingOptIn, created_at: c.createdAt })));
  });

  // Customer groups
  app.get('/customer-groups', { preHandler: app.requireAdmin('customers', 'view'), schema: { tags: ['admin-customers'] } }, async () => {
    const g = await prisma.customerGroup.findMany({ orderBy: { name: 'asc' }, include: { _count: { select: { customers: true } } } });
    return g.map((x) => ({ ...x, customerCount: x._count.customers }));
  });
  const groupBody = z.object({ name: z.string().trim().min(2).max(80), code: z.string().trim().regex(/^[a-z0-9_]{2,40}$/), discountBps: z.number().int().min(0).max(9000).default(0), isDefault: z.boolean().default(false) });
  app.post('/customer-groups', { preHandler: app.requireAdmin('customers', 'create'), schema: { tags: ['admin-customers'], body: groupBody } }, async (req) => {
    if (req.body.isDefault) await prisma.customerGroup.updateMany({ data: { isDefault: false } });
    const g = await prisma.customerGroup.create({ data: req.body });
    await audit(req, 'create', 'customer_group', g.id, null, g);
    return g;
  });
  app.put('/customer-groups/:id', { preHandler: app.requireAdmin('customers', 'edit'), schema: { tags: ['admin-customers'], params: idP, body: groupBody } }, async (req) => {
    const before = await prisma.customerGroup.findUniqueOrThrow({ where: { id: req.params.id } });
    if (req.body.isDefault) await prisma.customerGroup.updateMany({ where: { id: { not: before.id } }, data: { isDefault: false } });
    const g = await prisma.customerGroup.update({ where: { id: before.id }, data: req.body });
    await audit(req, 'update', 'customer_group', g.id, before, g);
    return g;
  });
  app.delete('/customer-groups/:id', { preHandler: app.requireAdmin('customers', 'delete'), schema: { tags: ['admin-customers'], params: idP } }, async (req) => {
    const g = await prisma.customerGroup.findUniqueOrThrow({ where: { id: req.params.id }, include: { _count: { select: { customers: true } } } });
    if (g._count.customers) throw badRequest('GROUP_IN_USE', `Move the ${g._count.customers} customer(s) to another group first`);
    if (g.isDefault) throw badRequest('DEFAULT_GROUP', 'Make another group the default first');
    await prisma.customerGroup.delete({ where: { id: g.id } });
    await audit(req, 'delete', 'customer_group', g.id, g, null);
    return { ok: true };
  });

  // ═════════════ Reviews moderation ═════════════
  app.get('/reviews', { preHandler: app.requireAdmin('reviews', 'view'), schema: { tags: ['admin-reviews'], querystring: z.object({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(), page: z.coerce.number().int().min(1).default(1) }) } }, async (req) => {
    const where = req.query.status ? { status: req.query.status } : {};
    const [items, total] = await Promise.all([
      prisma.review.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (req.query.page - 1) * 50, take: 50, include: { product: { select: { id: true, name: true } }, customer: { select: { id: true, name: true, email: true } } } }),
      prisma.review.count({ where }),
    ]);
    return { items, total };
  });
  app.post('/reviews/:id/moderate', { preHandler: app.requireAdmin('reviews', 'edit'), schema: { tags: ['admin-reviews'], params: idP, body: z.object({ status: z.enum(['APPROVED', 'REJECTED']) }) } }, async (req) => {
    const before = await prisma.review.findUniqueOrThrow({ where: { id: req.params.id } });
    const r = await prisma.review.update({ where: { id: before.id }, data: { status: req.body.status, moderatedById: req.admin!.id, moderatedAt: new Date() } });
    const agg = await prisma.review.aggregate({ where: { productId: r.productId, status: 'APPROVED' }, _avg: { rating: true }, _count: true });
    await prisma.product.update({ where: { id: r.productId }, data: { ratingAvg: Math.round((agg._avg.rating ?? 0) * 100), ratingCount: agg._count } });
    await audit(req, 'moderate', 'review', r.id, { status: before.status }, { status: r.status });
    return r;
  });
  app.delete('/reviews/:id', { preHandler: app.requireAdmin('reviews', 'delete'), schema: { tags: ['admin-reviews'], params: idP } }, async (req) => {
    const r = await prisma.review.delete({ where: { id: req.params.id } });
    const agg = await prisma.review.aggregate({ where: { productId: r.productId, status: 'APPROVED' }, _avg: { rating: true }, _count: true });
    await prisma.product.update({ where: { id: r.productId }, data: { ratingAvg: Math.round((agg._avg.rating ?? 0) * 100), ratingCount: agg._count } });
    await audit(req, 'delete', 'review', r.id, r, null);
    return { ok: true };
  });
};

export default routes;
