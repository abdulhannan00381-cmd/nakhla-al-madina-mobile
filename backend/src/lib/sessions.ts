import type { FastifyInstance, FastifyRequest } from 'fastify';
import { env } from '../config/env.js';
import { prisma } from './prisma.js';
import { hashToken, newFamilyId, newOpaqueToken } from './security.js';
import { unauthorized } from './errors.js';

export type SubjectType = 'customer' | 'admin';

export interface AccessClaims {
  sub: string;
  typ: SubjectType;
  sid: string; // refresh family id
}

export interface TokenPair {
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
}

function ttlDays(t: SubjectType) {
  return t === 'admin' ? env.ADMIN_REFRESH_TOKEN_TTL_DAYS : env.REFRESH_TOKEN_TTL_DAYS;
}

function signAccess(app: FastifyInstance, claims: AccessClaims) {
  return app.jwt.sign(claims, { expiresIn: env.ACCESS_TOKEN_TTL_SECONDS, aud: claims.typ, iss: 'nakhla' });
}

export async function issueSession(app: FastifyInstance, req: FastifyRequest, typ: SubjectType, subjectId: number): Promise<TokenPair> {
  const familyId = newFamilyId();
  const refreshToken = newOpaqueToken();
  await prisma.refreshToken.create({
    data: {
      subjectType: typ,
      customerId: typ === 'customer' ? subjectId : null,
      adminUserId: typ === 'admin' ? subjectId : null,
      familyId,
      tokenHash: hashToken(refreshToken),
      userAgent: req.headers['user-agent']?.slice(0, 300),
      ip: req.ip,
      expiresAt: new Date(Date.now() + ttlDays(typ) * 86400_000),
    },
  });
  return { accessToken: signAccess(app, { sub: String(subjectId), typ, sid: familyId }), accessTokenExpiresIn: env.ACCESS_TOKEN_TTL_SECONDS, refreshToken };
}

/**
 * Rotate a refresh token. Reusing an already-rotated token revokes the whole family
 * (token theft detection, OWASP recommendation).
 */
export async function rotateSession(app: FastifyInstance, req: FastifyRequest, typ: SubjectType, presented: string): Promise<TokenPair & { subjectId: number }> {
  const row = await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(presented) } });
  if (!row || row.subjectType !== typ) throw unauthorized('Session expired, please sign in again');
  if (row.revokedAt || row.expiresAt < new Date()) throw unauthorized('Session expired, please sign in again');
  if (row.replacedAt) {
    // grace window of 20s for concurrent refreshes from the same device
    if (Date.now() - row.replacedAt.getTime() > 20_000) {
      await prisma.refreshToken.updateMany({ where: { familyId: row.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
      throw unauthorized('Session was revoked, please sign in again');
    }
  }
  const subjectId = (typ === 'admin' ? row.adminUserId : row.customerId)!;
  if (typ === 'admin') {
    const u = await prisma.adminUser.findUnique({ where: { id: subjectId } });
    if (!u || !u.isActive || u.deletedAt) throw unauthorized('Account disabled');
  } else {
    const c = await prisma.customer.findUnique({ where: { id: subjectId } });
    if (!c || !c.isActive || c.deletedAt) throw unauthorized('Account disabled');
  }
  const refreshToken = newOpaqueToken();
  await prisma.$transaction([
    prisma.refreshToken.update({ where: { id: row.id }, data: { replacedAt: row.replacedAt ?? new Date() } }),
    prisma.refreshToken.create({
      data: {
        subjectType: typ,
        customerId: row.customerId,
        adminUserId: row.adminUserId,
        familyId: row.familyId,
        tokenHash: hashToken(refreshToken),
        userAgent: req.headers['user-agent']?.slice(0, 300),
        ip: req.ip,
        expiresAt: new Date(Date.now() + ttlDays(typ) * 86400_000),
      },
    }),
  ]);
  return {
    subjectId,
    accessToken: signAccess(app, { sub: String(subjectId), typ, sid: row.familyId }),
    accessTokenExpiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
    refreshToken,
  };
}

export async function revokeFamily(familyId: string) {
  await prisma.refreshToken.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: new Date() } });
}

export async function revokeAllFor(typ: SubjectType, subjectId: number) {
  await prisma.refreshToken.updateMany({
    where: typ === 'admin' ? { adminUserId: subjectId, revokedAt: null } : { customerId: subjectId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function isFamilyActive(familyId: string): Promise<boolean> {
  const n = await prisma.refreshToken.count({ where: { familyId, revokedAt: null, expiresAt: { gt: new Date() } } });
  return n > 0;
}
