import type { FastifyRequest } from 'fastify';
import { prisma, type Tx } from './prisma.js';

const REDACT = new Set(['passwordHash', 'totpSecret', 'tokenHash', 'password']);

function scrub(v: unknown): unknown {
  if (v == null || typeof v !== 'object') return v;
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(scrub);
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v)) out[k] = REDACT.has(k) ? '[redacted]' : scrub(val);
  return out;
}

/** Only keep changed keys in before/after for updates. */
export function diff(before: Record<string, unknown> | null, after: Record<string, unknown> | null) {
  if (!before || !after) return { before: scrub(before), after: scrub(after) };
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (k === 'updatedAt') continue;
    if (JSON.stringify(scrub(before[k])) !== JSON.stringify(scrub(after[k]))) {
      b[k] = scrub(before[k]);
      a[k] = scrub(after[k]);
    }
  }
  return { before: b, after: a };
}

export async function audit(
  req: FastifyRequest | null,
  action: string,
  entity: string,
  entityId: string | number | null,
  before: unknown = null,
  after: unknown = null,
  tx: Tx | typeof prisma = prisma,
) {
  const d = action === 'update' ? diff(before as Record<string, unknown>, after as Record<string, unknown>) : { before: scrub(before), after: scrub(after) };
  await tx.auditLog.create({
    data: {
      adminUserId: req?.admin?.id ?? null,
      actorEmail: req?.admin?.email ?? null,
      action,
      entity,
      entityId: entityId == null ? null : String(entityId),
      before: (d.before ?? undefined) as object | undefined,
      after: (d.after ?? undefined) as object | undefined,
      ip: req?.ip ?? null,
      userAgent: req?.headers['user-agent']?.slice(0, 300) ?? null,
    },
  });
}
