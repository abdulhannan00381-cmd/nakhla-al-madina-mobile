import { prisma } from '../../lib/prisma.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { createTapCharge, createTapRefund, fromTapAmount, mapTapStatus, retrieveTapCharge, tapConfigured } from './tap.js';
import { getSetting } from '../../services/settings.js';

/** Provider-agnostic card payment entry point used by checkout and "pay again". */
export async function startCardPayment(orderId: number): Promise<{ redirectUrl: string; paymentId: number }> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, include: { payments: true } });
  if (!order) throw notFound('Order');
  if (order.paymentMethod !== 'card') throw badRequest('NOT_CARD_ORDER', 'This order is not paid by card');
  if (order.status === 'CANCELLED') throw badRequest('ORDER_CANCELLED', 'This order was cancelled');
  if (['PAID', 'AUTHORIZED', 'REFUNDED', 'PARTIALLY_REFUNDED'].includes(order.paymentStatus)) throw badRequest('ALREADY_PAID', 'This order is already paid');
  const settings = await getSetting('payments');
  if (settings.cardProvider !== 'tap' || !tapConfigured()) throw badRequest('CARD_PAYMENTS_UNAVAILABLE', 'Card payments are not available right now. Please choose cash on delivery.');

  // Reuse a recent pending charge (avoids creating duplicate charges on retries).
  const pending = order.payments.find((p) => p.provider === 'tap' && p.status === 'PENDING' && p.providerRef && p.redirectUrl && Date.now() - p.updatedAt.getTime() < 15 * 60_000);
  if (pending) return { redirectUrl: pending.redirectUrl!, paymentId: pending.id };

  const payment = order.payments.find((p) => p.provider === 'tap' && p.status === 'PENDING' && !p.providerRef) ?? (await prisma.payment.create({ data: { orderId: order.id, provider: 'tap', amountMinor: order.totalMinor, currency: order.currency } }));
  const charge = await createTapCharge({
    orderId: order.id,
    orderNumber: order.number,
    amountMinor: order.totalMinor,
    currency: order.currency,
    minorUnit: order.currencyMinorUnit,
    customer: { name: order.contactName, email: order.contactEmail, phone: order.contactPhone },
    idempotencyKey: `order-${order.id}-payment-${payment.id}`,
  });
  if (!charge.transaction?.url) throw new Error('Tap did not return a payment URL');
  await prisma.payment.update({ where: { id: payment.id }, data: { providerRef: charge.id, redirectUrl: charge.transaction.url, rawStatus: charge.status } });
  return { redirectUrl: charge.transaction.url, paymentId: payment.id };
}

/** Pull the authoritative charge state from Tap and apply it. Safe to call repeatedly. */
export async function syncTapCharge(chargeId: string) {
  const payment = await prisma.payment.findUnique({ where: { providerRef: chargeId }, include: { order: true } });
  if (!payment) return null;
  const charge = await retrieveTapCharge(chargeId);
  let status = mapTapStatus(charge.status);
  const amount = fromTapAmount(charge.amount, payment.order.currencyMinorUnit);
  if ((status === 'PAID' || status === 'AUTHORIZED') && (amount !== payment.amountMinor || charge.currency !== payment.currency)) {
    logger.error({ paymentId: payment.id }, 'Tap amount/currency mismatch — not marking paid');
    status = 'FAILED';
  }
  if (payment.status === status && payment.rawStatus === charge.status) return payment;
  if (['REFUNDED', 'PARTIALLY_REFUNDED'].includes(payment.status)) return payment; // refunds handled separately
  await prisma.$transaction(async (tx) => {
    await tx.payment.update({ where: { id: payment.id }, data: { status, rawStatus: charge.status, lastEventAt: new Date() } });
    if (status === 'PAID' || status === 'AUTHORIZED') {
      await tx.order.update({ where: { id: payment.orderId }, data: { paymentStatus: status } });
    } else if (status === 'FAILED' && payment.order.paymentStatus === 'PENDING') {
      await tx.order.update({ where: { id: payment.orderId }, data: { paymentStatus: 'FAILED' } });
    }
  });
  return prisma.payment.findUnique({ where: { id: payment.id } });
}

/** Refund through the gateway where supported, else record a manual refund (e.g. COD cash returned). */
export async function refundOrder(orderId: number, amountMinor: number, reason: string, adminUserId: number, restock: boolean) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, include: { payments: true, items: true } });
  if (!order) throw notFound('Order');
  const refundable = order.totalMinor - order.refundedMinor;
  if (amountMinor <= 0 || amountMinor > refundable) throw badRequest('INVALID_REFUND_AMOUNT', 'Refund amount exceeds the refundable balance');
  const paid = order.payments.find((p) => p.provider === 'tap' && ['PAID', 'PARTIALLY_REFUNDED'].includes(p.status) && p.providerRef);
  let method = 'manual';
  let providerRef: string | null = null;
  let status = 'succeeded';
  if (paid) {
    const r = await createTapRefund(paid.providerRef!, amountMinor, order.currency, order.currencyMinorUnit, reason);
    method = 'gateway';
    providerRef = r.id;
    status = ['REFUNDED', 'SUCCEEDED', 'CAPTURED'].includes(r.status?.toUpperCase()) ? 'succeeded' : 'pending';
  } else if (!['PAID', 'PARTIALLY_REFUNDED'].includes(order.paymentStatus)) {
    throw badRequest('NOT_PAID', 'Only paid orders can be refunded');
  }
  const newRefunded = order.refundedMinor + amountMinor;
  const full = newRefunded >= order.totalMinor;
  await prisma.$transaction(async (tx) => {
    await tx.refund.create({ data: { orderId, paymentId: paid?.id ?? null, amountMinor, reason, method, providerRef, status, restock, adminUserId } });
    await tx.order.update({ where: { id: orderId }, data: { refundedMinor: newRefunded, paymentStatus: full ? 'REFUNDED' : 'PARTIALLY_REFUNDED' } });
    if (paid) await tx.payment.update({ where: { id: paid.id }, data: { status: full ? 'REFUNDED' : 'PARTIALLY_REFUNDED' } });
    if (restock) {
      for (const it of order.items) {
        if (!it.variantId) continue;
        const v = await tx.productVariant.findUnique({ where: { id: it.variantId } });
        if (!v?.trackStock) continue;
        const u = await tx.productVariant.update({ where: { id: v.id }, data: { stockQty: { increment: it.quantity } } });
        await tx.inventoryMovement.create({ data: { variantId: v.id, delta: it.quantity, balance: u.stockQty, reason: 'RETURN', orderId, adminUserId } });
      }
    }
  });
  return { method, status, providerRef };
}
