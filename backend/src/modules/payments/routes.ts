import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { logger } from '../../lib/logger.js';
import { syncTapCharge } from './service.js';
import { tapWebhookSignatureValid, type TapCharge } from './tap.js';

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const routes: FastifyPluginAsyncZod = async (app) => {
  /** Server-to-server notification from Tap. */
  app.post('/tap/webhook', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } }, schema: { tags: ['payments'], hide: false } }, async (req, reply) => {
    const charge = req.body as TapCharge;
    if (!charge || typeof charge !== 'object' || typeof charge.id !== 'string' || !/^(chg|re)_[A-Za-z0-9_]+$/.test(charge.id)) {
      return reply.status(400).send({ ok: false });
    }
    const payment = await prisma.payment.findUnique({ where: { providerRef: charge.id }, include: { order: true } });
    const signatureOk = payment ? tapWebhookSignatureValid(charge, req.headers.hashstring as string | undefined, payment.order.currencyMinorUnit) : false;
    const eventKey = `tap:${charge.id}:${charge.status}`;
    try {
      await prisma.paymentEvent.create({ data: { provider: 'tap', eventKey, signatureOk, payload: { id: charge.id, status: charge.status, amount: charge.amount, currency: charge.currency } } });
    } catch {
      return { ok: true, duplicate: true }; // already processed
    }
    if (!signatureOk) logger.warn({ chargeId: charge.id }, 'Tap webhook signature did not verify; status will be confirmed via API');
    if (charge.id.startsWith('chg_') && payment) {
      try {
        await syncTapCharge(charge.id);
        await prisma.paymentEvent.update({ where: { eventKey }, data: { processedAt: new Date() } });
      } catch (e) {
        logger.error({ err: (e as Error).message }, 'Tap sync failed');
        return reply.status(500).send({ ok: false });
      }
    }
    return { ok: true };
  });

  /** Customer's browser returns here after the hosted payment page. */
  app.get('/tap/return', { schema: { tags: ['payments'], querystring: z.object({ tap_id: z.string().max(80).optional() }) } }, async (req, reply) => {
    let ok = false;
    let orderId: number | null = null;
    if (req.query.tap_id && /^chg_[A-Za-z0-9_]+$/.test(req.query.tap_id)) {
      try {
        const p = await syncTapCharge(req.query.tap_id);
        ok = !!p && (p.status === 'PAID' || p.status === 'AUTHORIZED');
        orderId = p?.orderId ?? null;
      } catch (e) {
        logger.error({ err: (e as Error).message }, 'Tap return sync failed');
      }
    }
    const deepLink = `nakhla://payment-result?order=${orderId ?? ''}&status=${ok ? 'success' : 'failed'}`;
    reply
      .header('Cache-Control', 'no-store')
      .header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'")
      .type('text/html');
    return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Payment</title>
<style>body{font-family:system-ui,sans-serif;background:#FBF8F2;color:#151D1B;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}
.c{text-align:center;padding:32px;max-width:360px}a{display:inline-block;margin-top:16px;background:#3F6B22;color:#fff;padding:14px 24px;border-radius:14px;text-decoration:none;font-weight:700}</style></head>
<body><div class="c"><h2>${ok ? 'Payment received' : 'Payment not completed'}</h2><p>${ok ? 'Thank you! You can return to the app to track your order.' : 'Your order is saved. Return to the app to try again or choose cash on delivery.'}</p>
<a href="${escape(deepLink)}">Return to the app</a></div><script>setTimeout(function(){location.href=${JSON.stringify(deepLink)}},800)</script></body></html>`;
  });
};

export default routes;
