import { prisma } from '../lib/prisma.js';
import { deliverToCustomers } from '../lib/push.js';
import { logger } from '../lib/logger.js';

/** Audience grammar: all | has_orders | no_orders | wholesale | retail | group:<code> | country:<CC> | customers:<id,id> */
export async function resolveAudience(audience: string): Promise<number[]> {
  const base = { isActive: true, deletedAt: null };
  const marketing = { ...base, marketingOptIn: true };
  let rows: { id: number }[] = [];
  if (audience === 'all') rows = await prisma.customer.findMany({ where: marketing, select: { id: true } });
  else if (audience === 'has_orders') rows = await prisma.customer.findMany({ where: { ...marketing, orders: { some: {} } }, select: { id: true } });
  else if (audience === 'no_orders') rows = await prisma.customer.findMany({ where: { ...marketing, orders: { none: {} } }, select: { id: true } });
  else if (audience === 'wholesale' || audience === 'retail' || audience.startsWith('group:')) {
    const code = audience.startsWith('group:') ? audience.slice(6) : audience;
    rows = await prisma.customer.findMany({ where: { ...marketing, group: { code } }, select: { id: true } });
  } else if (audience.startsWith('country:')) rows = await prisma.customer.findMany({ where: { ...marketing, countryCode: audience.slice(8) }, select: { id: true } });
  else if (audience.startsWith('customers:')) {
    const ids = audience.slice(10).split(',').map(Number).filter(Number.isInteger);
    rows = await prisma.customer.findMany({ where: { ...base, id: { in: ids } }, select: { id: true } });
  }
  return rows.map((r) => r.id);
}

export async function sendNotificationNow(id: number) {
  // claim the notification so concurrent workers don't double-send
  const claimed = await prisma.notification.updateMany({ where: { id, status: { in: ['SENDING', 'SCHEDULED'] }, sentAt: null }, data: { status: 'SENDING', sentAt: new Date() } });
  if (!claimed.count) return prisma.notification.findUniqueOrThrow({ where: { id } });
  const n = await prisma.notification.findUniqueOrThrow({ where: { id } });
  try {
    const ids = await resolveAudience(n.audience);
    const res = await deliverToCustomers(ids, { title: n.title, body: n.body, kind: n.kind, linkType: n.linkType, linkValue: n.linkValue }, n.id);
    return prisma.notification.update({ where: { id }, data: { status: 'SENT', targetCount: ids.length, successCount: res.success, failureCount: res.failure, pushProviderNote: res.note } });
  } catch (e) {
    logger.error({ err: (e as Error).message, id }, 'notification send failed');
    return prisma.notification.update({ where: { id }, data: { status: 'FAILED', pushProviderNote: (e as Error).message.slice(0, 300) } });
  }
}
