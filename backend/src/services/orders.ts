import type { Order, OrderStatus, Prisma } from '@prisma/client';
import { prisma, type Tx } from '../lib/prisma.js';
import { AppError, badRequest, conflict, notFound } from '../lib/errors.js';
import { deliverToCustomers } from '../lib/push.js';
import { formatMoney } from '../lib/money.js';
import { logger } from '../lib/logger.js';
import { mediaUrls } from '../lib/images.js';
import { getCartByToken, priceCart, couponProblem, findZone } from './cart.js';
import { resolveCountry } from './catalog.js';
import { textValue } from './texts.js';

export const ORDER_FLOW: OrderStatus[] = ['RECEIVED', 'CONFIRMED', 'PROCESSING', 'PACKED', 'SHIPPED', 'OUT_FOR_DELIVERY', 'DELIVERED'];
/** Orders may be edited (items) by admins until they are packed. */
export const EDITABLE_STATUSES: OrderStatus[] = ['RECEIVED', 'CONFIRMED', 'PROCESSING'];
export const CUSTOMER_CANCELLABLE: OrderStatus[] = ['RECEIVED', 'CONFIRMED'];

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  if (from === to) return false;
  if (from === 'CANCELLED' || from === 'DELIVERED') return false;
  if (to === 'CANCELLED') return true;
  return ORDER_FLOW.indexOf(to) > ORDER_FLOW.indexOf(from);
}

export interface CheckoutInput {
  cartToken: string;
  idempotencyKey: string;
  paymentMethod: 'cod' | 'card';
  contactName: string;
  contactPhone: string;
  contactEmail: string;
  countryCode: string;
  city: string;
  area?: string | null;
  line1: string;
  line2?: string | null;
  instructions?: string | null;
  deliveryDate?: string | null; // YYYY-MM-DD
  deliverySlot?: string | null;
  saveAddress?: boolean;
}

function orderNumber(id: number) {
  const d = new Date();
  return `NAM${String(d.getUTCFullYear()).slice(2)}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(id).padStart(5, '0')}`;
}

/** Validate the delivery date/slot against the zone configuration. */
export function validateSlot(zone: { slots: unknown; weekdays: unknown; leadDays: number; maxDaysAhead: number } | null, date?: string | null, slot?: string | null, now = new Date()) {
  if (!zone) return { date: null as Date | null, slot: null as string | null };
  const slots = (Array.isArray(zone.slots) ? zone.slots : []) as string[];
  if (!date) throw badRequest('DELIVERY_DATE_REQUIRED', 'Please choose a delivery date');
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw badRequest('INVALID_DATE', 'Invalid delivery date');
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const days = Math.round((d.getTime() - today.getTime()) / 86400_000);
  if (days < zone.leadDays || days > zone.maxDaysAhead) throw badRequest('DATE_NOT_AVAILABLE', 'That delivery date is not available');
  const weekdays = (Array.isArray(zone.weekdays) ? zone.weekdays : []) as number[];
  if (weekdays.length && !weekdays.includes(d.getUTCDay())) throw badRequest('DATE_NOT_AVAILABLE', 'We do not deliver on that day');
  if (slots.length) {
    if (!slot || !slots.includes(slot)) throw badRequest('SLOT_REQUIRED', 'Please choose a delivery time slot');
  }
  return { date: d, slot: slots.length ? slot! : null };
}

/**
 * Create an order from a cart. Idempotent per (customer, idempotencyKey).
 * Prices are recomputed on the server; stock is re-checked and decremented atomically.
 */
export async function createOrderFromCart(customerId: number, input: CheckoutInput): Promise<{ order: Order; created: boolean }> {
  const existing = await prisma.order.findUnique({ where: { customerId_idempotencyKey: { customerId, idempotencyKey: input.idempotencyKey } } });
  if (existing) return { order: existing, created: false };

  const customer = await prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
  const cart = await getCartByToken(input.cartToken);
  if (!cart || cart.convertedAt) throw badRequest('CART_NOT_FOUND', 'Your cart is empty');
  if (cart.customerId && cart.customerId !== customerId) throw notFound('Cart');
  if (cart.items.length === 0) throw badRequest('CART_EMPTY', 'Your cart is empty');

  const country = await resolveCountry(input.countryCode);
  if (country.code !== input.countryCode.toUpperCase()) throw badRequest('COUNTRY_NOT_SUPPORTED', 'We do not deliver to this country yet');
  if (input.paymentMethod === 'cod' && !country.codEnabled) throw badRequest('PAYMENT_METHOD_UNAVAILABLE', 'Cash on delivery is not available for this country');
  if (input.paymentMethod === 'card' && !country.cardEnabled) throw badRequest('PAYMENT_METHOD_UNAVAILABLE', 'Card payment is not available for this country');

  try {
    return await prisma.$transaction(
      async (tx) => {
        // Re-read the cart inside the transaction and price it on the server.
        const fresh = (await getCartByToken(input.cartToken, tx))!;
        if (fresh.couponCode) {
          const coupon = await tx.coupon.findUnique({ where: { code: fresh.couponCode } });
          const problem = await couponProblem(coupon, customerId, tx);
          if (problem) throw badRequest(problem, 'The coupon in your cart can no longer be used. Remove it to continue.');
        }
        const priced = await priceCart(fresh, { country, customerId, groupId: customer.groupId, city: input.city, db: tx });
        if (priced.hasProblems) throw conflict('CART_CHANGED', 'Some items in your cart are no longer available in the requested quantity', priced.items.filter((i) => i.problems.length));
        if (priced.couponCode && priced.couponError) throw badRequest(priced.couponError, 'The coupon in your cart can no longer be used. Remove it to continue.');
        if (!priced.totals.meetsMinimum) throw badRequest('MIN_ORDER_NOT_MET', `Minimum order is ${formatMoney(priced.totals.minOrderMinor, priced.currency)}`);

        const zones = await tx.deliveryZone.findMany({ where: { countryCode: country.code, isActive: true } });
        const zone = findZone(zones, input.city);
        if (zones.length > 0 && !zone) throw badRequest('CITY_NOT_SERVED', 'We do not deliver to this city yet');
        const slot = validateSlot(zone, input.deliveryDate, input.deliverySlot);

        // Atomic stock decrement for tracked items (never below zero unless backorder).
        const variants = await tx.productVariant.findMany({ where: { id: { in: priced.items.map((i) => i.variantId) } }, include: { product: true } });
        for (const line of priced.items) {
          const v = variants.find((x) => x.id === line.variantId)!;
          if (!v.trackStock) continue;
          const allowNegative = v.product.outOfStockBehavior === 'BACKORDER';
          const res = await tx.productVariant.updateMany({
            where: { id: v.id, ...(allowNegative ? {} : { stockQty: { gte: line.quantity } }) },
            data: { stockQty: { decrement: line.quantity } },
          });
          if (res.count === 0) throw conflict('OUT_OF_STOCK', `${line.name} is out of stock`, { variantId: v.id });
          const after = await tx.productVariant.findUniqueOrThrow({ where: { id: v.id }, select: { stockQty: true } });
          await tx.inventoryMovement.create({ data: { variantId: v.id, delta: -line.quantity, balance: after.stockQty, reason: 'SALE' } });
        }

        const t = priced.totals;
        const order = await tx.order.create({
          data: {
            number: `TMP${Date.now()}${Math.random().toString(36).slice(2, 6)}`,
            customerId,
            idempotencyKey: input.idempotencyKey,
            paymentMethod: input.paymentMethod,
            currency: priced.currency,
            currencyMinorUnit: priced.minorUnit,
            subtotalMinor: t.subtotalMinor,
            discountMinor: t.discountMinor,
            deliveryFeeMinor: t.deliveryFeeMinor,
            taxMinor: t.taxMinor,
            totalMinor: t.totalMinor,
            taxLabel: country.taxLabel,
            taxRateBps: country.taxRateBps,
            taxInclusive: country.taxInclusive,
            couponCode: t.couponApplied ? priced.couponCode : null,
            promotionId: t.appliedPromotionId,
            contactName: input.contactName,
            contactPhone: input.contactPhone,
            contactEmail: input.contactEmail,
            countryCode: country.code,
            city: input.city,
            area: input.area ?? null,
            line1: input.line1,
            line2: input.line2 ?? null,
            instructions: input.instructions ?? null,
            deliveryDate: slot.date,
            deliverySlot: slot.slot,
            deliveryZoneId: zone?.id ?? null,
            items: {
              create: priced.items.map((l) => ({
                variantId: l.variantId,
                productId: l.productId,
                productName: l.name,
                variantName: l.variantName,
                sku: l.sku,
                imageKey: l.imageKey,
                unitPriceMinor: l.unitPrice!.unitMinor,
                quantity: l.quantity,
                lineTotalMinor: l.lineTotalMinor,
                isAvocado: l.isAvocado,
                categoryId: l.categoryIds[0] ?? null,
              })),
            },
            history: { create: { status: 'RECEIVED' } },
            payments: { create: { provider: input.paymentMethod === 'cod' ? 'cod' : 'tap', amountMinor: t.totalMinor, currency: priced.currency } },
          },
        });
        const numbered = await tx.order.update({ where: { id: order.id }, data: { number: orderNumber(order.id) } });

        if (t.couponApplied && priced.couponCode) {
          const coupon = (await tx.coupon.findUnique({ where: { code: priced.couponCode } }))!;
          const inc = await tx.coupon.updateMany({
            where: { id: coupon.id, ...(coupon.usageLimit != null ? { usedCount: { lt: coupon.usageLimit } } : {}) },
            data: { usedCount: { increment: 1 } },
          });
          if (inc.count === 0) throw badRequest('COUPON_USAGE_LIMIT', 'This coupon has reached its usage limit');
          await tx.couponRedemption.create({ data: { couponId: coupon.id, customerId, orderId: order.id, amountMinor: t.couponDiscountMinor, currency: priced.currency } });
        }
        for (const l of priced.items) await tx.product.update({ where: { id: l.productId }, data: { salesCount: { increment: l.quantity } } });
        await tx.cartItem.deleteMany({ where: { cartId: fresh.id } });
        await tx.cart.update({ where: { id: fresh.id }, data: { couponCode: null, convertedAt: null, reminderSentAt: null, customerId } });

        if (input.saveAddress) {
          const has = await tx.address.count({ where: { customerId, line1: input.line1, city: input.city } });
          if (!has) {
            const count = await tx.address.count({ where: { customerId } });
            await tx.address.create({
              data: { customerId, fullName: input.contactName, phone: input.contactPhone, countryCode: country.code, city: input.city, area: input.area, line1: input.line1, line2: input.line2, instructions: input.instructions, isDefault: count === 0 },
            });
          }
        }
        return { order: numbered, created: true };
      },
      { timeout: 20_000, isolationLevel: 'ReadCommitted' },
    );
  } catch (e) {
    // A concurrent duplicate submit with the same key: return the order created by the winner.
    if ((e as { code?: string }).code === 'P2002') {
      const o = await prisma.order.findUnique({ where: { customerId_idempotencyKey: { customerId, idempotencyKey: input.idempotencyKey } } });
      if (o) return { order: o, created: false };
    }
    throw e;
  }
}

async function restockOrder(tx: Tx, orderId: number, reason: 'ORDER_CANCELLED' | 'RETURN', adminUserId?: number | null) {
  const items = await tx.orderItem.findMany({ where: { orderId } });
  for (const it of items) {
    if (!it.variantId) continue;
    const v = await tx.productVariant.findUnique({ where: { id: it.variantId } });
    if (!v || !v.trackStock) continue;
    const u = await tx.productVariant.update({ where: { id: v.id }, data: { stockQty: { increment: it.quantity } } });
    await tx.inventoryMovement.create({ data: { variantId: v.id, delta: it.quantity, balance: u.stockQty, reason, orderId, adminUserId: adminUserId ?? null } });
  }
}

export async function changeOrderStatus(orderId: number, to: OrderStatus, opts: { note?: string | null; adminUserId?: number | null; cancelReason?: string | null; byCustomer?: boolean } = {}) {
  const updated = await prisma.$transaction(async (tx) => {
    const o = await tx.order.findUnique({ where: { id: orderId } });
    if (!o) throw notFound('Order');
    if (!canTransition(o.status, to)) throw badRequest('INVALID_TRANSITION', `Cannot change status from ${o.status} to ${to}`);
    if (opts.byCustomer && (to !== 'CANCELLED' || !CUSTOMER_CANCELLABLE.includes(o.status))) throw badRequest('CANNOT_CANCEL', 'This order can no longer be cancelled. Please contact support.');
    const data: Prisma.OrderUpdateInput = { status: to };
    if (to === 'CANCELLED') {
      data.cancelReason = opts.cancelReason ?? opts.note ?? null;
      await restockOrder(tx, o.id, 'ORDER_CANCELLED', opts.adminUserId);
      if (o.paymentStatus === 'PENDING' || o.paymentStatus === 'AUTHORIZED') {
        data.paymentStatus = 'CANCELLED';
        await tx.payment.updateMany({ where: { orderId: o.id, status: { in: ['PENDING', 'AUTHORIZED'] } }, data: { status: 'CANCELLED' } });
      }
      if (o.couponCode) {
        const red = await tx.couponRedemption.findUnique({ where: { orderId: o.id } });
        if (red) {
          await tx.couponRedemption.delete({ where: { id: red.id } });
          await tx.coupon.update({ where: { id: red.couponId }, data: { usedCount: { decrement: 1 } } });
        }
      }
    }
    if (to === 'DELIVERED' && o.paymentMethod === 'cod' && o.paymentStatus === 'PENDING') {
      data.paymentStatus = 'PAID';
      await tx.payment.updateMany({ where: { orderId: o.id, provider: 'cod' }, data: { status: 'PAID' } });
    }
    const res = await tx.order.update({ where: { id: o.id }, data });
    await tx.orderStatusHistory.create({ data: { orderId: o.id, status: to, note: opts.note ?? null, adminUserId: opts.adminUserId ?? null } });
    return res;
  });
  void notifyOrderStatus(updated).catch((e) => logger.error({ err: (e as Error).message }, 'order notification failed'));
  return updated;
}

export async function notifyOrderStatus(o: Order) {
  const statusName = await textValue(`order.status.${o.status}`, 'en');
  const title = (await textValue('notification.order_status.title', 'en')).replace('{number}', o.number);
  const body = (await textValue('notification.order_status.body', 'en')).replace('{number}', o.number).replace('{status}', statusName);
  await deliverToCustomers([o.customerId], { title, body, kind: 'order_status', linkType: 'URL', linkValue: `app://orders/${o.id}` });
}

export const orderDetailInclude = {
  items: true,
  history: { orderBy: { createdAt: 'asc' as const } },
  payments: { orderBy: { createdAt: 'asc' as const } },
  refunds: { orderBy: { createdAt: 'asc' as const } },
} satisfies Prisma.OrderInclude;

export function orderToCustomerDto(o: Prisma.OrderGetPayload<{ include: typeof orderDetailInclude }>) {
  return {
    id: o.id,
    number: o.number,
    status: o.status,
    paymentStatus: o.paymentStatus,
    paymentMethod: o.paymentMethod,
    currency: o.currency,
    minorUnit: o.currencyMinorUnit,
    subtotalMinor: o.subtotalMinor,
    discountMinor: o.discountMinor,
    deliveryFeeMinor: o.deliveryFeeMinor,
    taxMinor: o.taxMinor,
    taxLabel: o.taxLabel,
    taxInclusive: o.taxInclusive,
    totalMinor: o.totalMinor,
    refundedMinor: o.refundedMinor,
    couponCode: o.couponCode,
    address: { name: o.contactName, phone: o.contactPhone, email: o.contactEmail, countryCode: o.countryCode, city: o.city, area: o.area, line1: o.line1, line2: o.line2, instructions: o.instructions },
    deliveryDate: o.deliveryDate,
    deliverySlot: o.deliverySlot,
    tracking: o.trackingNumber || o.trackingUrl ? { carrier: o.trackingCarrier, number: o.trackingNumber, url: o.trackingUrl } : null,
    cancelReason: o.cancelReason,
    canCancel: CUSTOMER_CANCELLABLE.includes(o.status),
    placedAt: o.placedAt,
    items: o.items.map((i) => ({ id: i.id, productId: i.productId, variantId: i.variantId, name: i.productName, variantName: i.variantName, quantity: i.quantity, unitPriceMinor: i.unitPriceMinor, lineTotalMinor: i.lineTotalMinor, image: mediaUrls(i.imageKey) })),
    timeline: o.history.map((h) => ({ status: h.status, at: h.createdAt, note: h.note })),
    pendingPayment: o.paymentMethod === 'card' && o.paymentStatus === 'PENDING' ? o.payments.find((p) => p.provider === 'tap' && p.status === 'PENDING')?.redirectUrl ?? null : null,
  };
}

export function assertOk(cond: unknown, err: AppError): asserts cond {
  if (!cond) throw err;
}
