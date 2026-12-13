import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { env } from '../config/env.js';

// ── Passwords (argon2id, OWASP-recommended parameters) ──
const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;
export const hashPassword = (pw: string) => hash(pw, ARGON);
export async function verifyPassword(hashStr: string | null | undefined, pw: string): Promise<boolean> {
  if (!hashStr) {
    // spend similar time to avoid user enumeration via timing
    await hash(pw, ARGON);
    return false;
  }
  try {
    return await verify(hashStr, pw);
  } catch {
    return false;
  }
}

/** Password policy: 10+ chars, letters and digits; reject very common ones. */
const COMMON = new Set(['password123', '1234567890', 'qwertyuiop', 'password1234', 'admin12345', 'letmein123']);
export function passwordProblem(pw: string): string | null {
  if (pw.length < 10) return 'Password must be at least 10 characters';
  if (pw.length > 128) return 'Password is too long';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Password must contain letters and numbers';
  if (COMMON.has(pw.toLowerCase())) return 'This password is too common';
  return null;
}

export function generatePassword(): string {
  // 20 chars from an unambiguous alphabet, guaranteed letters + digits
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = randomBytes(20);
  let s = '';
  for (const b of bytes) s += alphabet[b % alphabet.length];
  return s.slice(0, 17) + 'a7' + s.slice(17, 18);
}

// ── Opaque tokens (refresh tokens, reset links) ──
export const newOpaqueToken = () => randomBytes(32).toString('base64url');
export const hashToken = (t: string) => createHmac('sha256', env.JWT_REFRESH_PEPPER).update(t).digest('hex');
export const newFamilyId = () => randomUUID();
export const sha256 = (buf: Buffer | string) => createHash('sha256').update(buf).digest('hex');

export function safeEqual(a: string, b: string): boolean {
  const A = Buffer.from(a);
  const B = Buffer.from(b);
  return A.length === B.length && timingSafeEqual(A, B);
}

// ── Field encryption (AES-256-GCM) for TOTP secrets ──
const KEY = Buffer.from(env.DATA_ENCRYPTION_KEY, 'base64');
export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', KEY, iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64url')).join('.');
}
export function decrypt(blob: string): string {
  const [iv, tag, enc] = blob.split('.').map((s) => Buffer.from(s, 'base64url'));
  const d = createDecipheriv('aes-256-gcm', KEY, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}
