import type { FastifyPluginAsyncZod, ZodTypeProvider } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { generateSecret, generateURI, verifySync } from 'otplib';
import QRCode from 'qrcode';
import { prisma } from '../../lib/prisma.js';
import { env } from '../../config/env.js';
import { AppError, badRequest, unauthorized } from '../../lib/errors.js';
import { decrypt, encrypt, hashPassword, hashToken, newOpaqueToken, passwordProblem, safeEqual, verifyPassword } from '../../lib/security.js';
import { issueSession, revokeAllFor, revokeFamily, rotateSession } from '../../lib/sessions.js';
import { audit } from '../../lib/audit.js';
import { sendMail, mailConfigured } from '../../lib/mailer.js';
import { MODULES, ACTIONS, can, type PermissionMap } from '../../lib/permissions.js';
import { getSetupToken, clearSetupToken } from '../../services/bootstrap.js';

const email = z.string().trim().toLowerCase().email().max(190);
const LOCK_AFTER = 5;
const LOCK_MINUTES = 15;

async function meDto(id: number) {
  const u = await prisma.adminUser.findUniqueOrThrow({ where: { id }, include: { role: true } });
  const perms = u.role.permissions as PermissionMap;
  const effective = Object.fromEntries(MODULES.map((m) => [m, ACTIONS.filter((a) => can(perms, u.role.isSuperAdmin, m, a))]));
  return {
    id: u.id, email: u.email, name: u.name, role: { id: u.role.id, name: u.role.name, isSuperAdmin: u.role.isSuperAdmin },
    permissions: effective, totpEnabled: u.totpEnabled, mustChangePassword: u.mustChangePassword, themePref: u.themePref, savedViews: u.savedViews ?? {},
  };
}

function totpOk(secretEnc: string | null, code: string | undefined) {
  if (!secretEnc || !code) return false;
  try {
    return verifySync({ secret: decrypt(secretEnc), token: code.replace(/\s/g, ''), epochTolerance: 30 }).valid;
  } catch {
    return false;
  }
}

const routes: FastifyPluginAsyncZod = async (app) => {
  // ───── First-run setup (only while no admin exists; needs the token printed in the server log) ─────
  app.get('/auth/setup-status', { schema: { tags: ['admin-auth'] } }, async () => ({ needsSetup: (await prisma.adminUser.count()) === 0, emailConfigured: mailConfigured() }));

  app.post('/auth/setup', { config: { rateLimit: { max: 5, timeWindow: '15 minutes' } }, schema: { tags: ['admin-auth'], body: z.object({ setupToken: z.string().min(10), name: z.string().trim().min(2).max(120), email, password: z.string().max(128) }) } }, async (req) => {
    if ((await prisma.adminUser.count()) > 0) throw new AppError(410, 'SETUP_DONE', 'Setup has already been completed');
    const token = getSetupToken();
    if (!token || !safeEqual(token, req.body.setupToken)) throw unauthorized('Invalid setup token');
    const pp = passwordProblem(req.body.password);
    if (pp) throw badRequest('WEAK_PASSWORD', pp);
    const role = await prisma.role.findFirstOrThrow({ where: { isSuperAdmin: true } });
    const u = await prisma.adminUser.create({ data: { email: req.body.email, name: req.body.name, passwordHash: await hashPassword(req.body.password), roleId: role.id } });
    clearSetupToken();
    await audit(null, 'setup', 'admin_user', u.id, null, { email: u.email });
    return { ok: true };
  });

  // ───── Login ─────
  app.post('/auth/login', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } }, schema: { tags: ['admin-auth'], body: z.object({ email, password: z.string().max(128), totp: z.string().max(10).optional() }) } }, async (req) => {
    const u = await prisma.adminUser.findUnique({ where: { email: req.body.email } });
    const log = (success: boolean, reason?: string) =>
      prisma.loginEvent.create({ data: { subjectType: 'admin', adminUserId: u?.id, email: req.body.email, success, reason, ip: req.ip, userAgent: req.headers['user-agent']?.slice(0, 300) } });
    if (u?.lockedUntil && u.lockedUntil > new Date()) {
      await log(false, 'locked');
      throw new AppError(423, 'ACCOUNT_LOCKED', `Too many failed attempts. Try again after ${u.lockedUntil.toISOString().slice(11, 16)} UTC.`);
    }
    const ok = await verifyPassword(u?.passwordHash, req.body.password);
    if (!u || !ok || !u.isActive || u.deletedAt) {
      if (u) {
        const failed = u.failedLogins + 1;
        await prisma.adminUser.update({ where: { id: u.id }, data: { failedLogins: failed, lockedUntil: failed >= LOCK_AFTER ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null } });
      }
      await log(false, !u ? 'unknown' : !u.isActive ? 'inactive' : 'password');
      throw unauthorized('Email or password is incorrect');
    }
    if (u.totpEnabled) {
      if (!req.body.totp) return { totpRequired: true };
      if (!totpOk(u.totpSecret, req.body.totp)) {
        await prisma.adminUser.update({ where: { id: u.id }, data: { failedLogins: u.failedLogins + 1 } });
        await log(false, 'totp');
        throw unauthorized('The authentication code is incorrect');
      }
    }
    await prisma.adminUser.update({ where: { id: u.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
    await log(true);
    const tokens = await issueSession(app, req, 'admin', u.id);
    return { ...tokens, user: await meDto(u.id) };
  });

  app.post('/auth/refresh', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } }, schema: { tags: ['admin-auth'], body: z.object({ refreshToken: z.string().min(20).max(200) }) } }, async (req) => {
    const r = await rotateSession(app, req, 'admin', req.body.refreshToken);
    return { accessToken: r.accessToken, accessTokenExpiresIn: r.accessTokenExpiresIn, refreshToken: r.refreshToken };
  });

  app.post('/auth/logout', { schema: { tags: ['admin-auth'], body: z.object({ refreshToken: z.string().max(200) }) } }, async (req) => {
    const row = await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(req.body.refreshToken) } });
    if (row && row.subjectType === 'admin') await revokeFamily(row.familyId);
    return { ok: true };
  });

  app.post('/auth/forgot-password', { config: { rateLimit: { max: 5, timeWindow: '15 minutes' } }, schema: { tags: ['admin-auth'], body: z.object({ email }) } }, async (req) => {
    const u = await prisma.adminUser.findUnique({ where: { email: req.body.email } });
    if (u && u.isActive && !u.deletedAt) {
      const token = newOpaqueToken();
      await prisma.oneTimeToken.create({ data: { purpose: 'admin_reset', subjectId: u.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 60 * 60_000) } });
      await sendMail(u.email, 'Reset your Nakhla Al Madina dashboard password', `Hello ${u.name},\n\nA password reset was requested for your dashboard account. The link is valid for 1 hour.`, `${env.PUBLIC_BASE_URL}/admin/reset-password?token=${token}`, 'Reset password');
    }
    return { ok: true, emailConfigured: mailConfigured() };
  });

  /** Used by both password-reset links and team invitations. */
  app.post('/auth/reset-password', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } }, schema: { tags: ['admin-auth'], body: z.object({ token: z.string().min(20).max(200), newPassword: z.string().max(128) }) } }, async (req) => {
    const t = await prisma.oneTimeToken.findUnique({ where: { tokenHash: hashToken(req.body.token) } });
    if (!t || !['admin_reset', 'admin_invite'].includes(t.purpose) || t.usedAt || t.expiresAt < new Date()) throw badRequest('INVALID_TOKEN', 'This link is invalid or has expired');
    const pp = passwordProblem(req.body.newPassword);
    if (pp) throw badRequest('WEAK_PASSWORD', pp);
    await prisma.$transaction([
      prisma.oneTimeToken.update({ where: { id: t.id }, data: { usedAt: new Date() } }),
      prisma.adminUser.update({ where: { id: t.subjectId }, data: { passwordHash: await hashPassword(req.body.newPassword), mustChangePassword: false, failedLogins: 0, lockedUntil: null } }),
    ]);
    await revokeAllFor('admin', t.subjectId);
    await audit(null, t.purpose === 'admin_invite' ? 'accept_invite' : 'reset_password', 'admin_user', t.subjectId);
    return { ok: true };
  });

  // ───── Profile & security (any signed-in admin) ─────
  app.register(async (pRaw) => {
    const p = pRaw.withTypeProvider<ZodTypeProvider>();
    p.addHook('preHandler', app.requireAdmin());
    const uid = (req: FastifyRequest) => req.admin!.id;

    p.get('/profile', { schema: { tags: ['admin-profile'] } }, async (req) => meDto(uid(req)));

    p.patch('/profile', { schema: { tags: ['admin-profile'], body: z.object({ name: z.string().trim().min(2).max(120).optional(), themePref: z.enum(['system', 'light', 'dark']).optional(), savedViews: z.record(z.string(), z.any()).optional() }) } }, async (req) => {
      const before = await prisma.adminUser.findUniqueOrThrow({ where: { id: uid(req) } });
      const after = await prisma.adminUser.update({ where: { id: uid(req) }, data: req.body as object });
      if (req.body.name) await audit(req, 'update', 'admin_user', after.id, { name: before.name }, { name: after.name });
      return meDto(after.id);
    });

    p.post('/profile/email', { config: { rateLimit: { max: 5, timeWindow: '15 minutes' } }, schema: { tags: ['admin-profile'], body: z.object({ newEmail: email, currentPassword: z.string().max(128) }) } }, async (req) => {
      const u = await prisma.adminUser.findUniqueOrThrow({ where: { id: uid(req) } });
      if (!(await verifyPassword(u.passwordHash, req.body.currentPassword))) throw badRequest('WRONG_PASSWORD', 'Current password is incorrect');
      const after = await prisma.adminUser.update({ where: { id: u.id }, data: { email: req.body.newEmail } });
      await audit(req, 'update', 'admin_user', u.id, { email: u.email }, { email: after.email });
      return meDto(u.id);
    });

    p.post('/profile/password', { config: { rateLimit: { max: 5, timeWindow: '15 minutes' } }, schema: { tags: ['admin-profile'], body: z.object({ currentPassword: z.string().max(128), newPassword: z.string().max(128) }) } }, async (req) => {
      const u = await prisma.adminUser.findUniqueOrThrow({ where: { id: uid(req) } });
      if (!(await verifyPassword(u.passwordHash, req.body.currentPassword))) throw badRequest('WRONG_PASSWORD', 'Current password is incorrect');
      if (req.body.currentPassword === req.body.newPassword) throw badRequest('SAME_PASSWORD', 'Choose a different password');
      const pp = passwordProblem(req.body.newPassword);
      if (pp) throw badRequest('WEAK_PASSWORD', pp);
      await prisma.adminUser.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(req.body.newPassword), mustChangePassword: false } });
      await prisma.refreshToken.updateMany({ where: { adminUserId: u.id, revokedAt: null, familyId: { not: req.admin!.sessionId } }, data: { revokedAt: new Date() } });
      await audit(req, 'change_password', 'admin_user', u.id);
      return meDto(u.id);
    });

    // TOTP two-factor authentication
    p.post('/profile/totp/setup', { schema: { tags: ['admin-profile'] } }, async (req) => {
      const u = await prisma.adminUser.findUniqueOrThrow({ where: { id: uid(req) } });
      if (u.totpEnabled) throw badRequest('TOTP_ALREADY_ENABLED', 'Two-factor authentication is already on');
      const secret = generateSecret();
      await prisma.adminUser.update({ where: { id: u.id }, data: { totpSecret: encrypt(secret) } });
      const uri = generateURI({ issuer: 'Nakhla Al Madina', label: u.email, secret });
      return { secret, otpauthUrl: uri, qrDataUrl: await QRCode.toDataURL(uri, { margin: 1, width: 220 }) };
    });
    p.post('/profile/totp/enable', { schema: { tags: ['admin-profile'], body: z.object({ code: z.string().max(10) }) } }, async (req) => {
      const u = await prisma.adminUser.findUniqueOrThrow({ where: { id: uid(req) } });
      if (!totpOk(u.totpSecret, req.body.code)) throw badRequest('INVALID_CODE', 'That code is not valid. Check the time on your phone and try again.');
      await prisma.adminUser.update({ where: { id: u.id }, data: { totpEnabled: true } });
      await audit(req, 'enable_2fa', 'admin_user', u.id);
      return meDto(u.id);
    });
    p.post('/profile/totp/disable', { schema: { tags: ['admin-profile'], body: z.object({ currentPassword: z.string().max(128) }) } }, async (req) => {
      const u = await prisma.adminUser.findUniqueOrThrow({ where: { id: uid(req) } });
      if (!(await verifyPassword(u.passwordHash, req.body.currentPassword))) throw badRequest('WRONG_PASSWORD', 'Current password is incorrect');
      await prisma.adminUser.update({ where: { id: u.id }, data: { totpEnabled: false, totpSecret: null } });
      await audit(req, 'disable_2fa', 'admin_user', u.id);
      return meDto(u.id);
    });

    // Own sessions and login history
    p.get('/profile/sessions', { schema: { tags: ['admin-profile'] } }, async (req) => sessionsFor(uid(req), req.admin!.sessionId));
    p.delete('/profile/sessions/:familyId', { schema: { tags: ['admin-profile'], params: z.object({ familyId: z.string().max(40) }) } }, async (req) => {
      const own = await prisma.refreshToken.findFirst({ where: { familyId: req.params.familyId, adminUserId: uid(req) } });
      if (own) await revokeFamily(req.params.familyId);
      return { ok: true };
    });
    p.get('/profile/logins', { schema: { tags: ['admin-profile'] } }, async (req) => prisma.loginEvent.findMany({ where: { adminUserId: uid(req) }, orderBy: { createdAt: 'desc' }, take: 50 }));
  });
};

export async function sessionsFor(adminUserId: number, currentFamily?: string) {
  const rows = await prisma.refreshToken.findMany({ where: { adminUserId, revokedAt: null, expiresAt: { gt: new Date() }, replacedAt: null }, orderBy: { lastUsedAt: 'desc' } });
  return rows.map((r) => ({ familyId: r.familyId, userAgent: r.userAgent, ip: r.ip, createdAt: r.createdAt, expiresAt: r.expiresAt, current: r.familyId === currentFamily }));
}

export default routes;
