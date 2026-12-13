import { createHmac } from 'node:crypto';
import { env } from '../../config/env.js';
import { safeEqual } from '../../lib/security.js';
import type { PaymentStatus } from '@prisma/client';

/** Tap Payments (tap.company) — GCC gateway supporting cards, mada, KNET, Benefit, Apple Pay. */

export const tapConfigured = () => !!env.TAP_SECRET_KEY;

export function toTapAmount(minor: number, minorUnit: number): string {
  const s = Math.abs(minor).toString().padStart(minorUnit + 1, '0');
  return minorUnit ? `${s.slice(0, -minorUnit)}.${s.slice(-minorUnit)}` : s;
}

export function fromTapAmount(amount: number | string, minorUnit: number): number {
  const [w, f = ''] = String(amount).split('.');
  return Number(BigInt(w) * 10n ** BigInt(minorUnit) + BigInt((f + '000').slice(0, minorUnit) || '0'));
}

export function mapTapStatus(s: string | undefined): PaymentStatus {
  switch ((s ?? '').toUpperCase()) {
    case 'CAPTURED':
      return 'PAID';
    case 'AUTHORIZED':
      return 'AUTHORIZED';
    case 'INITIATED':
    case 'IN_PROGRESS':
      return 'PENDING';
    default:
      return 'FAILED';
  }
}

export interface TapCharge {
  id: string;
  status: string;
  amount: number;
  currency: string;
  reference?: { order?: string; payment?: string; transaction?: string };
  gateway?: { reference?: string };
  transaction?: { url?: string; created?: string };
  metadata?: Record<string, string>;
}

async function tapFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!tapConfigured()) throw new Error('Tap is not configured');
  const res = await fetch(`${env.TAP_API_BASE}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${env.TAP_SECRET_KEY}`, 'Content-Type': 'application/json', Accept: 'application/json', ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json().catch(() => ({}))) as T & { errors?: { description?: string }[] };
  if (!res.ok) throw new Error(`Tap API ${res.status}: ${body.errors?.[0]?.description ?? 'request failed'}`);
  return body;
}

export async function createTapCharge(p: {
  orderId: number;
  orderNumber: string;
  amountMinor: number;
  currency: string;
  minorUnit: number;
  customer: { name: string; email: string; phone: string };
  idempotencyKey: string;
}): Promise<TapCharge> {
  const [first, ...rest] = p.customer.name.trim().split(/\s+/);
  const digits = p.customer.phone.replace(/[^0-9]/g, '');
  return tapFetch<TapCharge>('/charges', {
    method: 'POST',
    headers: { 'Idempotency-Key': p.idempotencyKey },
    body: JSON.stringify({
      amount: Number(toTapAmount(p.amountMinor, p.minorUnit)),
      currency: p.currency,
      threeDSecure: true,
      save_card: false,
      description: `Order ${p.orderNumber}`,
      reference: { order: p.orderNumber, transaction: `${p.orderNumber}-${Date.now()}` },
      metadata: { orderId: String(p.orderId) },
      customer: { first_name: first, last_name: rest.join(' ') || undefined, email: p.customer.email, phone: digits.length > 6 ? { country_code: digits.slice(0, 3), number: digits.slice(3) } : undefined },
      source: { id: 'src_all' },
      post: { url: env.TAP_WEBHOOK_URL ?? `${env.PUBLIC_BASE_URL}/api/payments/tap/webhook` },
      redirect: { url: `${env.PUBLIC_BASE_URL}/api/payments/tap/return` },
    }),
  });
}

export const retrieveTapCharge = (id: string) => tapFetch<TapCharge>(`/charges/${encodeURIComponent(id)}`);

export async function createTapRefund(chargeId: string, amountMinor: number, currency: string, minorUnit: number, reason: string) {
  return tapFetch<{ id: string; status: string }>('/refunds', {
    method: 'POST',
    body: JSON.stringify({ charge_id: chargeId, amount: Number(toTapAmount(amountMinor, minorUnit)), currency, reason: reason || 'requested_by_customer', post: { url: env.TAP_WEBHOOK_URL ?? `${env.PUBLIC_BASE_URL}/api/payments/tap/webhook` } }),
  });
}

/**
 * Tap signs webhook posts with an HMAC-SHA256 `hashstring` header over selected charge fields.
 * Field order per Tap's webhook documentation. The result is recorded for monitoring,
 * but payment status is ALWAYS taken from a server-side re-fetch of the charge, so an
 * unsigned or forged webhook can never mark an order as paid.
 */
export function tapWebhookSignatureValid(charge: TapCharge, header: string | undefined, minorUnit: number): boolean {
  if (!header || !env.TAP_SECRET_KEY) return false;
  const amount = Number(charge.amount).toFixed(minorUnit);
  const toHash =
    `x_id${charge.id}x_amount${amount}x_currency${charge.currency}` +
    `x_gateway_reference${charge.gateway?.reference ?? ''}x_payment_reference${charge.reference?.payment ?? ''}` +
    `x_status${charge.status}x_created${charge.transaction?.created ?? ''}`;
  const expected = createHmac('sha256', env.TAP_SECRET_KEY).update(toHash).digest('hex');
  return safeEqual(expected, header);
}
