import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import type { FastifyReply } from 'fastify';
import { prisma } from '../../lib/prisma.js';
import { sendExport, type Row } from '../../lib/export.js';
import { audit } from '../../lib/audit.js';
import { mediaUrls } from '../../lib/images.js';
import { can, type Module } from '../../lib/permissions.js';
import { badRequest } from '../../lib/errors.js';

const range = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  interval: z.enum(['day', 'week', 'month']).default('day'),
  format: z.enum(['json', 'csv', 'xlsx']).default('json'),
});
type Range = z.infer<typeof range>;

function bounds(q: Range) {
  const to = q.to ? new Date(`${q.to}T23:59:59.999Z`) : new Date();
  const from = q.from ? new Date(`${q.from}T00:00:00Z`) : new Date(to.getTime() - 29 * 86400_000);
  from.setUTCHours(0, 0, 0, 0);
  if (to.getTime() - from.getTime() > 3 * 366 * 86400_000) throw badRequest('RANGE_TOO_LONG', 'Choose a range of up to 3 years');
  return { from, to };
}

function bucket(d: Date, interval: Range['interval']) {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  if (interval === 'week') x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  if (interval === 'month') x.setUTCDate(1);
  return x.toISOString().slice(0, interval === 'month' ? 7 : 10);
}

function buckets(from: Date, to: Date, interval: Range['interval']) {
  const out: string[] = [];
  const d = new Date(from);
  while (d <= to) {
    const b = bucket(d, interval);
    if (out[out.length - 1] !== b) out.push(b);
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

const countable: Prisma.OrderWhereInput = { status: { not: 'CANCELLED' } };
const net = (o: { totalMinor: number; refundedMinor: number }) => o.totalMinor - o.refundedMinor;

function addMoney(map: Map<string, number>, currency: string, v: number) {
  map.set(currency, (map.get(currency) ?? 0) + v);
}
const moneyList = (m: Map<string, number>) => [...m].map(([currency, amountMinor]) => ({ currency, amountMinor }));
const minor = (c: string) => (['OMR', 'BHD', 'KWD'].includes(c) ? 3 : 2);
const fmt = (v: number, c: string) => (v / 10 ** minor(c)).toFixed(minor(c));

async function respond(reply: FastifyReply, q: Range, name: string, data: unknown, rows: Row[]) {
  if (q.format === 'json') return data;
  return sendExport(reply, name, q.format, rows);
}

const routes: FastifyPluginAsyncZod = async (app) => {
  // ═════════════ Dashboard overview ═════════════
  app.get('/dashboard', { preHandler: app.requireAdmin('dashboard', 'view'), schema: { tags: ['admin-reports'], querystring: range } }, async (req) => {
    const { from, to } = bounds(req.query);
    const [orders, productCount, customerCount, statusCounts, lowStock, recent, newCustomers] = await Promise.all([
      prisma.order.findMany({ where: { placedAt: { gte: from, lte: to } }, include: { items: true } }),
      prisma.product.count({ where: { status: 'ACTIVE', deletedAt: null } }),
      prisma.customer.count({ where: { deletedAt: null } }),
      prisma.order.groupBy({ by: ['status'], _count: true }),
      prisma.productVariant.findMany({ where: { isActive: true, trackStock: true, product: { deletedAt: null } }, include: { product: { select: { id: true, name: true } } } }),
      prisma.order.findMany({ orderBy: { placedAt: 'desc' }, take: 8 }),
      prisma.customer.count({ where: { createdAt: { gte: from, lte: to }, deletedAt: null } }),
    ]);
    const live = orders.filter((o) => o.status !== 'CANCELLED');
    const revenue = new Map<string, number>();
    const avoRevenue = new Map<string, number>();
    let avoQty = 0;
    const productQty = new Map<number, { name: string; qty: number; isAvocado: boolean }>();
    const days = buckets(from, to, 'day');
    const series = new Map<string, Map<string, number>>();
    const orderSeries = new Map<string, number>(days.map((d) => [d, 0]));
    for (const o of live) {
      addMoney(revenue, o.currency, net(o));
      const day = bucket(o.placedAt, 'day');
      if (!series.has(o.currency)) series.set(o.currency, new Map(days.map((d) => [d, 0])));
      series.get(o.currency)!.set(day, (series.get(o.currency)!.get(day) ?? 0) + net(o));
      orderSeries.set(day, (orderSeries.get(day) ?? 0) + 1);
      for (const i of o.items) {
        const e = productQty.get(i.productId) ?? { name: i.productName, qty: 0, isAvocado: i.isAvocado };
        e.qty += i.quantity;
        productQty.set(i.productId, e);
        if (i.isAvocado) {
          avoQty += i.quantity;
          addMoney(avoRevenue, o.currency, i.lineTotalMinor);
        }
      }
    }
    const sc = Object.fromEntries(statusCounts.map((s) => [s.status, s._count]));
    const pending = ['RECEIVED', 'CONFIRMED', 'PROCESSING', 'PACKED', 'SHIPPED', 'OUT_FOR_DELIVERY'].reduce((s, k) => s + (sc[k] ?? 0), 0);
    const itemsRevenue = new Map<string, number>();
    for (const o of live) for (const i of o.items) addMoney(itemsRevenue, o.currency, i.lineTotalMinor);
    return {
      range: { from, to },
      totals: { products: productCount, customers: customerCount, orders: orders.length, newCustomers, revenue: moneyList(revenue), averageOrder: moneyList(new Map([...revenue].map(([c, v]) => [c, Math.round(v / Math.max(1, live.filter((o) => o.currency === c).length))]))) },
      orderStatus: { pending, completed: sc.DELIVERED ?? 0, cancelled: sc.CANCELLED ?? 0, byStatus: sc },
      lowStock: lowStock.filter((v) => v.stockQty <= v.lowStockThreshold).sort((a, b) => a.stockQty - b.stockQty).slice(0, 10).map((v) => ({ variantId: v.id, productId: v.product.id, name: v.product.name + (v.name ? ` — ${v.name}` : ''), stockQty: v.stockQty, threshold: v.lowStockThreshold })),
      bestSellers: [...productQty].sort((a, b) => b[1].qty - a[1].qty).slice(0, 8).map(([id, v]) => ({ productId: id, ...v })),
      avocado: {
        quantity: avoQty,
        revenue: moneyList(avoRevenue),
        shareOfRevenue: moneyList(new Map([...itemsRevenue].map(([c, v]) => [c, v ? Math.round(((avoRevenue.get(c) ?? 0) / v) * 10000) : 0]))), // basis points
      },
      salesChart: { days, series: [...series].map(([currency, m]) => ({ currency, values: days.map((d) => m.get(d) ?? 0) })), orders: days.map((d) => orderSeries.get(d) ?? 0) },
      recentOrders: recent.map((o) => ({ id: o.id, number: o.number, contactName: o.contactName, status: o.status, totalMinor: o.totalMinor, currency: o.currency, minorUnit: o.currencyMinorUnit, placedAt: o.placedAt })),
    };
  });

  // ═════════════ Reports ═════════════
  app.get('/reports/sales', { preHandler: app.requireAdmin('reports', 'view'), schema: { tags: ['admin-reports'], querystring: range } }, async (req, reply) => {
    const { from, to } = bounds(req.query);
    const orders = await prisma.order.findMany({ where: { ...countable, placedAt: { gte: from, lte: to } } });
    const bs = buckets(from, to, req.query.interval);
    const rows = new Map<string, { period: string; currency: string; orders: number; gross: number; discounts: number; delivery: number; tax: number; refunds: number; net: number }>();
    for (const o of orders) {
      const k = `${bucket(o.placedAt, req.query.interval)}|${o.currency}`;
      const r = rows.get(k) ?? { period: k.split('|')[0], currency: o.currency, orders: 0, gross: 0, discounts: 0, delivery: 0, tax: 0, refunds: 0, net: 0 };
      r.orders++;
      r.gross += o.subtotalMinor;
      r.discounts += o.discountMinor;
      r.delivery += o.deliveryFeeMinor;
      r.tax += o.taxMinor;
      r.refunds += o.refundedMinor;
      r.net += net(o);
      rows.set(k, r);
    }
    const currencies = [...new Set(orders.map((o) => o.currency))];
    const data = { periods: bs, currencies, rows: [...rows.values()].sort((a, b) => a.period.localeCompare(b.period)) };
    if (req.query.format !== 'json') await audit(req, 'export', 'report', 'sales');
    return respond(reply, req.query, 'sales', data, data.rows.map((r) => ({ period: r.period, currency: r.currency, orders: r.orders, gross: fmt(r.gross, r.currency), discounts: fmt(r.discounts, r.currency), delivery: fmt(r.delivery, r.currency), tax: fmt(r.tax, r.currency), refunds: fmt(r.refunds, r.currency), net: fmt(r.net, r.currency) })));
  });

  async function lineAgg(q: Range, where: Prisma.OrderItemWhereInput = {}) {
    const { from, to } = bounds(q);
    return prisma.orderItem.findMany({ where: { ...where, order: { ...countable, placedAt: { gte: from, lte: to } } }, include: { order: { select: { currency: true, placedAt: true, countryCode: true } } } });
  }

  app.get('/reports/products', { preHandler: app.requireAdmin('reports', 'view'), schema: { tags: ['admin-reports'], querystring: range.extend({ avocado: z.enum(['true']).optional() }) } }, async (req, reply) => {
    const lines = await lineAgg(req.query, req.query.avocado ? { isAvocado: true } : {});
    const m = new Map<string, { productId: number; name: string; currency: string; quantity: number; revenueMinor: number; orders: Set<number> }>();
    for (const l of lines) {
      const k = `${l.productId}|${l.order.currency}`;
      const e = m.get(k) ?? { productId: l.productId, name: l.productName, currency: l.order.currency, quantity: 0, revenueMinor: 0, orders: new Set<number>() };
      e.quantity += l.quantity;
      e.revenueMinor += l.lineTotalMinor;
      e.orders.add(l.orderId);
      m.set(k, e);
    }
    const rows = [...m.values()].map((e) => ({ productId: e.productId, name: e.name, currency: e.currency, quantity: e.quantity, revenueMinor: e.revenueMinor, orders: e.orders.size })).sort((a, b) => b.revenueMinor - a.revenueMinor);
    return respond(reply, req.query, req.query.avocado ? 'avocado-products' : 'sales-by-product', { rows }, rows.map((r) => ({ product: r.name, currency: r.currency, quantity: r.quantity, orders: r.orders, revenue: fmt(r.revenueMinor, r.currency) })));
  });

  app.get('/reports/categories', { preHandler: app.requireAdmin('reports', 'view'), schema: { tags: ['admin-reports'], querystring: range } }, async (req, reply) => {
    const lines = await lineAgg(req.query);
    const cats = await prisma.category.findMany({ select: { id: true, name: true } });
    const m = new Map<string, { category: string; currency: string; quantity: number; revenueMinor: number }>();
    for (const l of lines) {
      const name = cats.find((c) => c.id === l.categoryId)?.name ?? 'Uncategorised';
      const k = `${name}|${l.order.currency}`;
      const e = m.get(k) ?? { category: name, currency: l.order.currency, quantity: 0, revenueMinor: 0 };
      e.quantity += l.quantity;
      e.revenueMinor += l.lineTotalMinor;
      m.set(k, e);
    }
    const rows = [...m.values()].sort((a, b) => b.revenueMinor - a.revenueMinor);
    return respond(reply, req.query, 'sales-by-category', { rows }, rows.map((r) => ({ category: r.category, currency: r.currency, quantity: r.quantity, revenue: fmt(r.revenueMinor, r.currency) })));
  });

  app.get('/reports/countries', { preHandler: app.requireAdmin('reports', 'view'), schema: { tags: ['admin-reports'], querystring: range } }, async (req, reply) => {
    const { from, to } = bounds(req.query);
    const orders = await prisma.order.findMany({ where: { ...countable, placedAt: { gte: from, lte: to } } });
    const m = new Map<string, { country: string; currency: string; orders: number; revenueMinor: number }>();
    for (const o of orders) {
      const k = `${o.countryCode}|${o.currency}`;
      const e = m.get(k) ?? { country: o.countryCode, currency: o.currency, orders: 0, revenueMinor: 0 };
      e.orders++;
      e.revenueMinor += net(o);
      m.set(k, e);
    }
    const rows = [...m.values()].sort((a, b) => b.revenueMinor - a.revenueMinor);
    return respond(reply, req.query, 'sales-by-country', { rows }, rows.map((r) => ({ country: r.country, currency: r.currency, orders: r.orders, revenue: fmt(r.revenueMinor, r.currency) })));
  });

  app.get('/reports/avocado', { preHandler: app.requireAdmin('reports', 'view'), schema: { tags: ['admin-reports'], querystring: range } }, async (req, reply) => {
    const { from, to } = bounds(req.query);
    const lines = await lineAgg(req.query, { isAvocado: true });
    const bs = buckets(from, to, req.query.interval);
    const qty = new Map(bs.map((b) => [b, 0]));
    const rev = new Map<string, Map<string, number>>();
    for (const l of lines) {
      const b = bucket(l.order.placedAt, req.query.interval);
      qty.set(b, (qty.get(b) ?? 0) + l.quantity);
      if (!rev.has(l.order.currency)) rev.set(l.order.currency, new Map(bs.map((x) => [x, 0])));
      rev.get(l.order.currency)!.set(b, (rev.get(l.order.currency)!.get(b) ?? 0) + l.lineTotalMinor);
    }
    const products = await prisma.product.findMany({ where: { isAvocado: true, deletedAt: null }, include: { variants: { where: { isActive: true } } } });
    const coupons = await prisma.couponRedemption.findMany({ where: { createdAt: { gte: from, lte: to }, coupon: { campaign: { isAvocado: true } } } });
    const data = {
      periods: bs,
      quantity: bs.map((b) => qty.get(b) ?? 0),
      revenue: [...rev].map(([currency, m]) => ({ currency, values: bs.map((b) => m.get(b) ?? 0) })),
      totals: { quantity: lines.reduce((s, l) => s + l.quantity, 0), orders: new Set(lines.map((l) => l.orderId)).size },
      catalog: products.map((p) => ({ id: p.id, name: p.name, status: p.status, variety: p.variety, origin: p.origin, stock: p.variants.filter((v) => v.trackStock).reduce((s, v) => s + v.stockQty, 0), tracked: p.variants.some((v) => v.trackStock), salesCount: p.salesCount })),
      campaignRedemptions: coupons.length,
    };
    return respond(reply, req.query, 'avocado-performance', data, bs.map((b, i) => ({ period: b, quantity: data.quantity[i], ...Object.fromEntries(data.revenue.map((r) => [`revenue_${r.currency}`, fmt(r.values[i], r.currency)])) })));
  });

  app.get('/reports/customers', { preHandler: app.requireAdmin('reports', 'view'), schema: { tags: ['admin-reports'], querystring: range } }, async (req, reply) => {
    const { from, to } = bounds(req.query);
    const bs = buckets(from, to, req.query.interval);
    const [before, created, buyers] = await Promise.all([
      prisma.customer.count({ where: { createdAt: { lt: from } } }),
      prisma.customer.findMany({ where: { createdAt: { gte: from, lte: to } }, select: { createdAt: true } }),
      prisma.order.groupBy({ by: ['customerId'], where: { ...countable, placedAt: { gte: from, lte: to } }, _count: true }),
    ]);
    const m = new Map(bs.map((b) => [b, 0]));
    for (const c of created) m.set(bucket(c.createdAt, req.query.interval), (m.get(bucket(c.createdAt, req.query.interval)) ?? 0) + 1);
    let cum = before;
    const rows = bs.map((b) => ({ period: b, newCustomers: m.get(b) ?? 0, total: (cum += m.get(b) ?? 0) }));
    const data = { rows, activeBuyers: buyers.length, repeatBuyers: buyers.filter((b) => b._count > 1).length };
    return respond(reply, req.query, 'customer-growth', data, rows);
  });

  app.get('/reports/coupons', { preHandler: app.requireAdmin('reports', 'view'), schema: { tags: ['admin-reports'], querystring: range } }, async (req, reply) => {
    const { from, to } = bounds(req.query);
    const reds = await prisma.couponRedemption.findMany({ where: { createdAt: { gte: from, lte: to } }, include: { coupon: { select: { code: true } } } });
    const orders = await prisma.order.findMany({ where: { id: { in: reds.map((r) => r.orderId) } }, select: { id: true, totalMinor: true } });
    const m = new Map<string, { code: string; currency: string; uses: number; discountMinor: number; salesMinor: number }>();
    for (const r of reds) {
      const k = `${r.coupon.code}|${r.currency}`;
      const e = m.get(k) ?? { code: r.coupon.code, currency: r.currency, uses: 0, discountMinor: 0, salesMinor: 0 };
      e.uses++;
      e.discountMinor += r.amountMinor;
      e.salesMinor += orders.find((o) => o.id === r.orderId)?.totalMinor ?? 0;
      m.set(k, e);
    }
    const rows = [...m.values()].sort((a, b) => b.uses - a.uses);
    return respond(reply, req.query, 'coupon-usage', { rows }, rows.map((r) => ({ code: r.code, currency: r.currency, uses: r.uses, discount: fmt(r.discountMinor, r.currency), order_sales: fmt(r.salesMinor, r.currency) })));
  });

  app.get('/reports/inventory', { preHandler: app.requireAdmin('reports', 'view'), schema: { tags: ['admin-reports'], querystring: range } }, async (req, reply) => {
    const vs = await prisma.productVariant.findMany({ where: { isActive: true, trackStock: true, product: { deletedAt: null } }, include: { product: { select: { name: true, isAvocado: true } } } });
    const rows = vs.map((v) => ({ product: v.product.name, variant: v.name, sku: v.sku, stock: v.stockQty, priceMinor: v.priceMinor, valueMinor: Math.max(0, v.stockQty) * v.priceMinor, isAvocado: v.product.isAvocado })).sort((a, b) => b.valueMinor - a.valueMinor);
    const untracked = await prisma.productVariant.count({ where: { isActive: true, trackStock: false, product: { deletedAt: null } } });
    const data = { currency: 'AED', note: 'Valued at current AED selling price (cost prices are not recorded).', totalValueMinor: rows.reduce((s, r) => s + r.valueMinor, 0), untrackedVariants: untracked, rows };
    return respond(reply, req.query, 'inventory-valuation', data, rows.map((r) => ({ product: r.product, variant: r.variant, sku: r.sku, stock: r.stock, price_aed: fmt(r.priceMinor, 'AED'), value_aed: fmt(r.valueMinor, 'AED') })));
  });

  // ═════════════ Global search (Ctrl/⌘+K) ═════════════
  app.get('/search', { preHandler: app.requireAdmin(), schema: { tags: ['admin-reports'], querystring: z.object({ q: z.string().trim().min(1).max(80) }) } }, async (req) => {
    const q = req.query.q;
    const allowed = (m: Module) => can(req.admin!.permissions, req.admin!.isSuperAdmin, m, 'view');
    const [products, orders, customers] = await Promise.all([
      allowed('products') ? prisma.product.findMany({ where: { deletedAt: null, OR: [{ name: { contains: q } }, { variants: { some: { sku: { contains: q } } } }] }, take: 6, include: { images: { take: 1, include: { media: true } } } }) : [],
      allowed('orders') ? prisma.order.findMany({ where: { OR: [{ number: { contains: q } }, { contactName: { contains: q } }, { contactEmail: { contains: q } }, { contactPhone: { contains: q } }] }, take: 6, orderBy: { placedAt: 'desc' } }) : [],
      allowed('customers') ? prisma.customer.findMany({ where: { deletedAt: null, OR: [{ name: { contains: q } }, { email: { contains: q } }, { phone: { contains: q } }] }, take: 6 }) : [],
    ]);
    return {
      products: products.map((p) => ({ id: p.id, name: p.name, status: p.status, image: mediaUrls(p.images[0]?.media.storageKey)?.thumb ?? null })),
      orders: orders.map((o) => ({ id: o.id, number: o.number, contactName: o.contactName, status: o.status, totalMinor: o.totalMinor, currency: o.currency, minorUnit: o.currencyMinorUnit })),
      customers: customers.map((c) => ({ id: c.id, name: c.name, email: c.email })),
    };
  });
};

export default routes;
