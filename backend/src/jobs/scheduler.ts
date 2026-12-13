import cron from 'node-cron';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { deliverToCustomers } from '../lib/push.js';
import { sendMail } from '../lib/mailer.js';
import { sendNotificationNow } from '../services/notifications.js';
import { getSetting } from '../services/settings.js';
import { textValue } from '../services/texts.js';
import { runBackup } from './backup.js';

export async function applyDuePriceSchedules(now = new Date()) {
  const due = await prisma.priceSchedule.findMany({ where: { appliedAt: null, effectiveAt: { lte: now } }, orderBy: { effectiveAt: 'asc' } });
  for (const s of due) {
    await prisma.$transaction(async (tx) => {
      const v = await tx.productVariant.findUnique({ where: { id: s.variantId } });
      if (!v) return;
      await tx.productVariant.update({ where: { id: v.id }, data: { priceMinor: s.newPriceMinor } });
      await tx.priceSchedule.update({ where: { id: s.id }, data: { appliedAt: now } });
      await tx.auditLog.create({ data: { action: 'scheduled_price_change', entity: 'variant', entityId: String(v.id), before: { priceMinor: v.priceMinor }, after: { priceMinor: s.newPriceMinor }, actorEmail: 'system' } });
    });
  }
  return due.length;
}

export async function sendDueNotifications(now = new Date()) {
  const due = await prisma.notification.findMany({ where: { status: 'SCHEDULED', scheduledAt: { lte: now } } });
  for (const n of due) await sendNotificationNow(n.id);
  return due.length;
}

export async function sendAbandonedCartReminders(now = new Date()) {
  const store = await getSetting('store');
  if (!store.abandonedCartEnabled) return 0;
  const cutoff = new Date(now.getTime() - store.abandonedCartHours * 3600_000);
  const carts = await prisma.cart.findMany({
    where: { customerId: { not: null }, reminderSentAt: null, updatedAt: { lte: cutoff, gte: new Date(now.getTime() - 7 * 86400_000) }, items: { some: {} }, customer: { isActive: true, marketingOptIn: true } },
    take: 200,
  });
  if (!carts.length) return 0;
  const [title, body] = await Promise.all([textValue('notification.abandoned_cart.title'), textValue('notification.abandoned_cart.body')]);
  for (const c of carts) {
    await deliverToCustomers([c.customerId!], { title, body, kind: 'abandoned_cart', linkType: 'URL', linkValue: 'app://cart' });
    await prisma.cart.update({ where: { id: c.id }, data: { reminderSentAt: now } });
  }
  return carts.length;
}

export async function lowStockDigest() {
  const store = await getSetting('store');
  if (!store.lowStockAlertEmail) return;
  const vs = await prisma.productVariant.findMany({ where: { isActive: true, trackStock: true, product: { deletedAt: null, status: 'ACTIVE' } }, include: { product: true } });
  const low = vs.filter((v) => v.stockQty <= v.lowStockThreshold);
  if (!low.length) return;
  await sendMail(store.lowStockAlertEmail, `Low stock: ${low.length} item(s)`, low.map((v) => `• ${v.product.name}${v.name ? ` — ${v.name}` : ''}: ${v.stockQty} left (alert at ${v.lowStockThreshold})`).join('\n'));
}

export async function cleanupTokens() {
  const old = new Date(Date.now() - 7 * 86400_000);
  await prisma.refreshToken.deleteMany({ where: { OR: [{ expiresAt: { lt: new Date() } }, { revokedAt: { lt: old } }, { replacedAt: { lt: old } }] } });
  await prisma.oneTimeToken.deleteMany({ where: { expiresAt: { lt: old } } });
  await prisma.loginEvent.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 180 * 86400_000) } } });
}

function guard(name: string, fn: () => Promise<unknown>) {
  let running = false;
  return async () => {
    if (running) return;
    running = true;
    try {
      await fn();
    } catch (e) {
      logger.error({ job: name, err: (e as Error).message }, 'job failed');
    } finally {
      running = false;
    }
  };
}

export function startScheduler() {
  cron.schedule('* * * * *', guard('price-schedules', applyDuePriceSchedules));
  cron.schedule('* * * * *', guard('scheduled-notifications', sendDueNotifications));
  cron.schedule('*/15 * * * *', guard('abandoned-carts', sendAbandonedCartReminders));
  cron.schedule('0 8 * * *', guard('low-stock-digest', lowStockDigest), { timezone: 'Asia/Dubai' });
  cron.schedule('30 2 * * *', guard('backup', runBackup), { timezone: 'Asia/Dubai' });
  cron.schedule('15 3 * * *', guard('cleanup', cleanupTokens), { timezone: 'Asia/Dubai' });
  logger.info('Scheduler started');
}
