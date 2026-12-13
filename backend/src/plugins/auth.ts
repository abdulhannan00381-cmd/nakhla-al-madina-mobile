import fp from 'fastify-plugin';
import fastifyJwt from '@fastify/jwt';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { forbidden, unauthorized } from '../lib/errors.js';
import { can, type Action, type Module, type PermissionMap } from '../lib/permissions.js';
import { isFamilyActive, type AccessClaims } from '../lib/sessions.js';

export interface AdminPrincipal {
  id: number;
  email: string;
  name: string;
  isSuperAdmin: boolean;
  permissions: PermissionMap;
  sessionId: string;
  mustChangePassword: boolean;
}
export interface CustomerPrincipal {
  id: number;
  email: string;
  groupId: number | null;
  sessionId: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    admin?: AdminPrincipal;
    customer?: CustomerPrincipal;
  }
  interface FastifyInstance {
    requireAdmin: (module?: Module, action?: Action) => (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
    requireCustomer: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
    optionalCustomer: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: AccessClaims;
    user: AccessClaims;
  }
}

function bearer(req: FastifyRequest): string | null {
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) return null;
  return h.slice(7).trim() || null;
}

export default fp(async (app) => {
  await app.register(fastifyJwt, { secret: env.JWT_ACCESS_SECRET, verify: { allowedIss: 'nakhla' } });

  async function decode(req: FastifyRequest, typ: 'admin' | 'customer'): Promise<AccessClaims | null> {
    const tok = bearer(req);
    if (!tok) return null;
    try {
      const c = app.jwt.verify<AccessClaims & { aud: string }>(tok);
      if (c.typ !== typ || c.aud !== typ) return null;
      return c;
    } catch {
      return null;
    }
  }

  async function loadCustomer(req: FastifyRequest): Promise<CustomerPrincipal | null> {
    const c = await decode(req, 'customer');
    if (!c) return null;
    const row = await prisma.customer.findUnique({ where: { id: Number(c.sub) }, select: { id: true, email: true, groupId: true, isActive: true, deletedAt: true } });
    if (!row || !row.isActive || row.deletedAt) return null;
    return { id: row.id, email: row.email, groupId: row.groupId, sessionId: c.sid };
  }

  app.decorate('requireCustomer', async (req: FastifyRequest) => {
    const p = await loadCustomer(req);
    if (!p) throw unauthorized();
    req.customer = p;
  });

  app.decorate('optionalCustomer', async (req: FastifyRequest) => {
    if (!bearer(req)) return;
    const p = await loadCustomer(req);
    if (p) req.customer = p;
  });

  app.decorate('requireAdmin', (module?: Module, action: Action = 'view') => async (req: FastifyRequest) => {
    const c = await decode(req, 'admin');
    if (!c) throw unauthorized();
    const u = await prisma.adminUser.findUnique({ where: { id: Number(c.sub) }, include: { role: true } });
    // Deactivated or deleted admins are logged out immediately; revoked sessions too.
    if (!u || !u.isActive || u.deletedAt) throw unauthorized('Account disabled');
    if (!(await isFamilyActive(c.sid))) throw unauthorized('Session revoked');
    req.admin = {
      id: u.id,
      email: u.email,
      name: u.name,
      isSuperAdmin: u.role.isSuperAdmin,
      permissions: u.role.permissions as PermissionMap,
      sessionId: c.sid,
      mustChangePassword: u.mustChangePassword,
    };
    // Users forced to change their password may only reach their own profile endpoints.
    if (u.mustChangePassword && !req.url.startsWith('/api/admin/auth/') && !req.url.startsWith('/api/admin/profile')) {
      throw forbidden('You must change your password before continuing');
    }
    if (module && !can(req.admin.permissions, req.admin.isSuperAdmin, module, action)) throw forbidden();
  });
});
