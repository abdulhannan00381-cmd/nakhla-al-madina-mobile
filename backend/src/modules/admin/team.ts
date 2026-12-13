import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { env } from '../../config/env.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { generatePassword, hashPassword, hashToken, newOpaqueToken } from '../../lib/security.js';
import { revokeAllFor, revokeFamily } from '../../lib/sessions.js';
import { audit } from '../../lib/audit.js';
import { sendMail, mailConfigured } from '../../lib/mailer.js';
import { MODULES, ACTIONS, sanitizePermissions } from '../../lib/permissions.js';
import { sessionsFor } from './auth.js';

const id = z.object({ id: z.coerce.number().int() });
const email = z.string().trim().toLowerCase().email().max(190);

function userDto(u: { id: number; email: string; name: string; isActive: boolean; totpEnabled: boolean; mustChangePassword: boolean; lastLoginAt: Date | null; createdAt: Date; lockedUntil: Date | null; passwordHash: string | null; role: { id: number; name: string; isSuperAdmin: boolean } }) {
  return {
    id: u.id, email: u.email, name: u.name, isActive: u.isActive, totpEnabled: u.totpEnabled, mustChangePassword: u.mustChangePassword, lastLoginAt: u.lastLoginAt, createdAt: u.createdAt,
    locked: !!u.lockedUntil && u.lockedUntil > new Date(), invitePending: !u.passwordHash, role: { id: u.role.id, name: u.role.name, isSuperAdmin: u.role.isSuperAdmin },
  };
}

async function superAdminCount(excludeId?: number) {
  return prisma.adminUser.count({ where: { isActive: true, deletedAt: null, role: { isSuperAdmin: true }, ...(excludeId ? { id: { not: excludeId } } : {}) } });
}

const routes: FastifyPluginAsyncZod = async (app) => {
  // Only Super Admins pass the "users" permission check.
  app.addHook('preHandler', app.requireAdmin('users', 'view'));

  app.get('/team', { schema: { tags: ['admin-team'] } }, async () => {
    const rows = await prisma.adminUser.findMany({ where: { deletedAt: null }, include: { role: true }, orderBy: { createdAt: 'asc' } });
    return rows.map(userDto);
  });

  app.get('/team/:id', { schema: { tags: ['admin-team'], params: id } }, async (req) => {
    const u = await prisma.adminUser.findFirst({ where: { id: req.params.id, deletedAt: null }, include: { role: true } });
    if (!u) throw notFound('Team member');
    const [sessions, logins] = await Promise.all([sessionsFor(u.id), prisma.loginEvent.findMany({ where: { adminUserId: u.id }, orderBy: { createdAt: 'desc' }, take: 50 })]);
    return { ...userDto(u), sessions, logins };
  });

  /** Create with a temporary password (shown once) or invite by email (sets password via link). */
  app.post('/team', { schema: { tags: ['admin-team'], body: z.object({ name: z.string().trim().min(2).max(120), email, roleId: z.number().int(), mode: z.enum(['invite', 'temporary_password']) }) } }, async (req) => {
    const role = await prisma.role.findUnique({ where: { id: req.body.roleId } });
    if (!role) throw badRequest('INVALID_ROLE', 'Choose a valid role');
    const existing = await prisma.adminUser.findUnique({ where: { email: req.body.email } });
    if (existing && !existing.deletedAt) throw badRequest('EMAIL_TAKEN', 'A team member with this email already exists');
    if (req.body.mode === 'invite' && !mailConfigured()) throw badRequest('EMAIL_NOT_CONFIGURED', 'Email is not configured on the server. Use “temporary password” instead, or set SMTP settings.');
    const tempPassword = req.body.mode === 'temporary_password' ? generatePassword() : null;
    const data = { name: req.body.name, roleId: role.id, isActive: true, deletedAt: null, passwordHash: tempPassword ? await hashPassword(tempPassword) : null, mustChangePassword: !!tempPassword, invitedById: req.admin!.id, failedLogins: 0, lockedUntil: null, totpEnabled: false, totpSecret: null };
    const u = existing ? await prisma.adminUser.update({ where: { id: existing.id }, data, include: { role: true } }) : await prisma.adminUser.create({ data: { ...data, email: req.body.email }, include: { role: true } });
    if (req.body.mode === 'invite') {
      const token = newOpaqueToken();
      await prisma.oneTimeToken.create({ data: { purpose: 'admin_invite', subjectId: u.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 72 * 3600_000) } });
      await sendMail(u.email, 'You have been invited to the Nakhla Al Madina dashboard', `Hello ${u.name},\n\n${req.admin!.name} invited you to the Nakhla Al Madina admin dashboard as ${role.name}. Set your password to get started (link valid 72 hours).`, `${env.PUBLIC_BASE_URL}/admin/reset-password?token=${token}&invite=1`, 'Set my password');
    }
    await audit(req, 'create', 'admin_user', u.id, null, { email: u.email, name: u.name, role: role.name, mode: req.body.mode });
    return { user: userDto(u), temporaryPassword: tempPassword };
  });

  app.patch('/team/:id', { schema: { tags: ['admin-team'], params: id, body: z.object({ name: z.string().trim().min(2).max(120).optional(), email: email.optional(), roleId: z.number().int().optional(), isActive: z.boolean().optional() }) } }, async (req) => {
    const before = await prisma.adminUser.findFirst({ where: { id: req.params.id, deletedAt: null }, include: { role: true } });
    if (!before) throw notFound('Team member');
    if (req.body.roleId) {
      const role = await prisma.role.findUnique({ where: { id: req.body.roleId } });
      if (!role) throw badRequest('INVALID_ROLE', 'Choose a valid role');
      if (before.role.isSuperAdmin && !role.isSuperAdmin && (await superAdminCount(before.id)) === 0) throw badRequest('LAST_SUPER_ADMIN', 'At least one active Super Admin is required');
    }
    if (req.body.isActive === false) {
      if (before.id === req.admin!.id) throw badRequest('CANNOT_DEACTIVATE_SELF', 'You cannot deactivate your own account');
      if (before.role.isSuperAdmin && (await superAdminCount(before.id)) === 0) throw badRequest('LAST_SUPER_ADMIN', 'At least one active Super Admin is required');
    }
    const after = await prisma.adminUser.update({ where: { id: before.id }, data: req.body, include: { role: true } });
    if (req.body.isActive === false || (req.body.roleId && req.body.roleId !== before.roleId)) await revokeAllFor('admin', after.id); // forced logout
    await audit(req, 'update', 'admin_user', after.id, { name: before.name, email: before.email, role: before.role.name, isActive: before.isActive }, { name: after.name, email: after.email, role: after.role.name, isActive: after.isActive });
    return userDto(after);
  });

  app.post('/team/:id/reset-password', { schema: { tags: ['admin-team'], params: id, body: z.object({ mode: z.enum(['email_link', 'temporary_password']) }) } }, async (req) => {
    const u = await prisma.adminUser.findFirst({ where: { id: req.params.id, deletedAt: null } });
    if (!u) throw notFound('Team member');
    let temporaryPassword: string | null = null;
    if (req.body.mode === 'temporary_password') {
      temporaryPassword = generatePassword();
      await prisma.adminUser.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(temporaryPassword), mustChangePassword: true, failedLogins: 0, lockedUntil: null } });
      await revokeAllFor('admin', u.id);
    } else {
      if (!mailConfigured()) throw badRequest('EMAIL_NOT_CONFIGURED', 'Email is not configured on the server. Use “temporary password” instead.');
      const token = newOpaqueToken();
      await prisma.oneTimeToken.create({ data: { purpose: 'admin_reset', subjectId: u.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3600_000) } });
      await sendMail(u.email, 'Reset your Nakhla Al Madina dashboard password', `Hello ${u.name},\n\nAn administrator started a password reset for your account. The link is valid for 1 hour.`, `${env.PUBLIC_BASE_URL}/admin/reset-password?token=${token}`, 'Reset password');
    }
    await audit(req, 'reset_password', 'admin_user', u.id, null, { mode: req.body.mode });
    return { ok: true, temporaryPassword };
  });

  app.post('/team/:id/unlock', { schema: { tags: ['admin-team'], params: id } }, async (req) => {
    await prisma.adminUser.update({ where: { id: req.params.id }, data: { failedLogins: 0, lockedUntil: null } });
    await audit(req, 'unlock', 'admin_user', req.params.id);
    return { ok: true };
  });

  app.post('/team/:id/disable-2fa', { schema: { tags: ['admin-team'], params: id } }, async (req) => {
    await prisma.adminUser.update({ where: { id: req.params.id }, data: { totpEnabled: false, totpSecret: null } });
    await audit(req, 'disable_2fa', 'admin_user', req.params.id);
    return { ok: true };
  });

  app.delete('/team/:id/sessions/:familyId', { schema: { tags: ['admin-team'], params: id.extend({ familyId: z.string().max(40) }) } }, async (req) => {
    const s = await prisma.refreshToken.findFirst({ where: { familyId: req.params.familyId, adminUserId: req.params.id } });
    if (s) await revokeFamily(s.familyId);
    await audit(req, 'revoke_session', 'admin_user', req.params.id);
    return { ok: true };
  });

  app.delete('/team/:id', { schema: { tags: ['admin-team'], params: id } }, async (req) => {
    const u = await prisma.adminUser.findFirst({ where: { id: req.params.id, deletedAt: null }, include: { role: true } });
    if (!u) throw notFound('Team member');
    if (u.id === req.admin!.id) throw badRequest('CANNOT_DELETE_SELF', 'You cannot delete your own account');
    if (u.role.isSuperAdmin && (await superAdminCount(u.id)) === 0) throw badRequest('LAST_SUPER_ADMIN', 'At least one active Super Admin is required');
    await prisma.adminUser.update({ where: { id: u.id }, data: { deletedAt: new Date(), isActive: false, email: `deleted-${u.id}-${u.email}`.slice(0, 190), passwordHash: null, totpSecret: null, totpEnabled: false } });
    await revokeAllFor('admin', u.id);
    await audit(req, 'delete', 'admin_user', u.id, { email: u.email, name: u.name }, null);
    return { ok: true };
  });

  // ───── Roles ─────
  app.get('/roles', { schema: { tags: ['admin-team'] } }, async () => {
    const roles = await prisma.role.findMany({ orderBy: [{ isSuperAdmin: 'desc' }, { isSystem: 'desc' }, { name: 'asc' }], include: { _count: { select: { users: { where: { deletedAt: null } } } } } });
    return { modules: MODULES, actions: ACTIONS, roles: roles.map((r) => ({ id: r.id, name: r.name, description: r.description, isSystem: r.isSystem, isSuperAdmin: r.isSuperAdmin, permissions: r.permissions, userCount: r._count.users })) };
  });

  const roleBody = z.object({ name: z.string().trim().min(2).max(60), description: z.string().trim().max(300).nullish(), permissions: z.record(z.string(), z.array(z.string())) });

  app.post('/roles', { schema: { tags: ['admin-team'], body: roleBody } }, async (req) => {
    const r = await prisma.role.create({ data: { name: req.body.name, description: req.body.description, permissions: sanitizePermissions(req.body.permissions) as object } });
    await audit(req, 'create', 'role', r.id, null, r);
    return r;
  });

  app.put('/roles/:id', { schema: { tags: ['admin-team'], params: id, body: roleBody } }, async (req) => {
    const before = await prisma.role.findUnique({ where: { id: req.params.id } });
    if (!before) throw notFound('Role');
    if (before.isSuperAdmin) throw badRequest('SUPER_ADMIN_LOCKED', 'The Super Admin role always has full access and cannot be edited');
    const after = await prisma.role.update({ where: { id: before.id }, data: { name: req.body.name, description: req.body.description, permissions: sanitizePermissions(req.body.permissions) as object } });
    await audit(req, 'update', 'role', after.id, before, after);
    return after;
  });

  app.post('/roles/:id/duplicate', { schema: { tags: ['admin-team'], params: id } }, async (req) => {
    const r = await prisma.role.findUnique({ where: { id: req.params.id } });
    if (!r) throw notFound('Role');
    if (r.isSuperAdmin) throw badRequest('SUPER_ADMIN_LOCKED', 'The Super Admin role cannot be duplicated');
    let name = `${r.name} (copy)`;
    for (let i = 2; await prisma.role.findUnique({ where: { name } }); i++) name = `${r.name} (copy ${i})`;
    const c = await prisma.role.create({ data: { name, description: r.description, permissions: r.permissions as object } });
    await audit(req, 'create', 'role', c.id, null, c);
    return c;
  });

  app.delete('/roles/:id', { schema: { tags: ['admin-team'], params: id } }, async (req) => {
    const r = await prisma.role.findUnique({ where: { id: req.params.id }, include: { _count: { select: { users: { where: { deletedAt: null } } } } } });
    if (!r) throw notFound('Role');
    if (r.isSystem) throw badRequest('SYSTEM_ROLE', 'Built-in roles cannot be deleted');
    if (r._count.users > 0) throw badRequest('ROLE_IN_USE', `Move the ${r._count.users} team member(s) to another role first`);
    await prisma.role.delete({ where: { id: r.id } });
    await audit(req, 'delete', 'role', r.id, r, null);
    return { ok: true };
  });

};

export default routes;
