import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import authRoutes from './auth.js';
import teamRoutes from './team.js';
import catalogRoutes from './catalog.js';
import orderRoutes from './orders.js';
import marketingRoutes from './marketing.js';
import contentRoutes from './content.js';
import reportRoutes from './reports.js';

const audit: FastifyPluginAsyncZod = async (app) => {
  // ───── Audit log ─────
  app.get('/audit', { preHandler: app.requireAdmin('audit', 'view'), schema: { tags: ['admin-team'], querystring: z.object({ entity: z.string().max(60).optional(), adminUserId: z.coerce.number().int().optional(), q: z.string().max(100).optional(), from: z.string().optional(), to: z.string().optional(), page: z.coerce.number().int().min(1).default(1) }) } }, async (req) => {
    const q = req.query;
    const where = {
      ...(q.entity ? { entity: q.entity } : {}),
      ...(q.adminUserId ? { adminUserId: q.adminUserId } : {}),
      ...(q.q ? { OR: [{ actorEmail: { contains: q.q } }, { action: { contains: q.q } }, { entityId: q.q }] } : {}),
      ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(`${q.to}T23:59:59Z`) } : {}) } } : {}),
    };
    const [items, total] = await Promise.all([prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * 50, take: 50 }), prisma.auditLog.count({ where })]);
    return { items, total, page: q.page, pageSize: 50 };
  });
};

const admin: FastifyPluginAsyncZod = async (app) => {
  // Admin API responses are never cached by browsers or proxies.
  app.addHook('onSend', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store');
  });
  await app.register(authRoutes);
  await app.register(teamRoutes);
  await app.register(catalogRoutes);
  await app.register(orderRoutes);
  await app.register(marketingRoutes);
  await app.register(contentRoutes);
  await app.register(reportRoutes);
  await app.register(audit);
};

export default admin;
