import { env } from '../config/env.js';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import type { LinkType } from '@prisma/client';

type Messaging = import('firebase-admin/messaging').Messaging;
let messaging: Messaging | null | undefined;

export const pushConfigured = () => !!env.FIREBASE_SERVICE_ACCOUNT_B64;

async function getMessaging(): Promise<Messaging | null> {
  if (messaging !== undefined) return messaging;
  if (!pushConfigured()) return (messaging = null);
  try {
    const { initializeApp, cert, getApps } = await import('firebase-admin/app');
    const { getMessaging: gm } = await import('firebase-admin/messaging');
    const sa = JSON.parse(Buffer.from(env.FIREBASE_SERVICE_ACCOUNT_B64!, 'base64').toString('utf8'));
    const app = getApps()[0] ?? initializeApp({ credential: cert(sa) });
    messaging = gm(app);
  } catch (e) {
    logger.error({ err: (e as Error).message }, 'Firebase init failed');
    messaging = null;
  }
  return messaging;
}

export interface PushPayload {
  title: string;
  body: string;
  linkType?: LinkType;
  linkValue?: string | null;
  kind: string;
}

/**
 * Sends to all push tokens of the given customers and writes an in-app inbox entry
 * for each customer (so notifications are visible even without FCM configured).
 */
export async function deliverToCustomers(customerIds: number[], p: PushPayload, notificationId?: number) {
  const unique = [...new Set(customerIds)];
  if (unique.length === 0) return { success: 0, failure: 0, note: 'No recipients' };
  for (let i = 0; i < unique.length; i += 500) {
    await prisma.customerNotification.createMany({
      data: unique.slice(i, i + 500).map((customerId) => ({
        customerId,
        notificationId: notificationId ?? null,
        title: p.title,
        body: p.body,
        linkType: p.linkType ?? 'NONE',
        linkValue: p.linkValue ?? null,
      })),
    });
  }
  const m = await getMessaging();
  if (!m) return { success: 0, failure: 0, note: 'Push not configured (FIREBASE_SERVICE_ACCOUNT_B64 missing); saved to in-app inbox only' };

  const tokens = await prisma.pushToken.findMany({ where: { customerId: { in: unique } }, select: { token: true } });
  let success = 0;
  let failure = 0;
  for (let i = 0; i < tokens.length; i += 500) {
    const batch = tokens.slice(i, i + 500).map((t) => t.token);
    const res = await m.sendEachForMulticast({
      tokens: batch,
      notification: { title: p.title, body: p.body },
      data: { kind: p.kind, linkType: p.linkType ?? 'NONE', linkValue: p.linkValue ?? '', notificationId: String(notificationId ?? '') },
      android: { priority: 'high', notification: { channelId: 'nakhla_default', color: '#3F6B22' } },
      apns: { payload: { aps: { sound: 'default' } } },
    });
    success += res.successCount;
    failure += res.failureCount;
    const dead = res.responses
      .map((r, idx) => (!r.success && ['messaging/registration-token-not-registered', 'messaging/invalid-registration-token'].includes(r.error?.code ?? '') ? batch[idx] : null))
      .filter((t): t is string => !!t);
    if (dead.length) await prisma.pushToken.deleteMany({ where: { token: { in: dead } } });
  }
  return { success, failure, note: tokens.length ? null : 'Recipients have no registered devices; saved to in-app inbox' };
}
