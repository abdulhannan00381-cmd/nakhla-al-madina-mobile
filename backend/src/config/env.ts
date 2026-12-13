import 'dotenv/config';
import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0', ''])
  .optional()
  .transform((v) => v === 'true' || v === '1');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  HOST: z.string().default('0.0.0.0'),
  PUBLIC_BASE_URL: z.string().url(),
  DATABASE_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 chars'),
  JWT_REFRESH_PEPPER: z.string().min(32, 'JWT_REFRESH_PEPPER must be at least 32 chars'),
  /// base64 32-byte key used to encrypt TOTP secrets at rest
  DATA_ENCRYPTION_KEY: z.string().refine((v) => Buffer.from(v, 'base64').length === 32, 'must be base64 of 32 bytes'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().default(30),
  ADMIN_REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().default(7),
  ADMIN_EMAIL: z.string().email().optional().or(z.literal('')),
  ADMIN_PASSWORD: z.string().optional(),
  ADMIN_NAME: z.string().optional(),
  ADMIN_ORIGINS: z.string().default(''),
  UPLOAD_DIR: z.string().default('./uploads'),
  MAX_UPLOAD_MB: z.coerce.number().default(8),
  TRUST_PROXY: bool,
  // email (optional)
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().optional(),
  // push (optional) — base64 of the Firebase service-account JSON
  FIREBASE_SERVICE_ACCOUNT_B64: z.string().optional(),
  // payments (optional)
  TAP_SECRET_KEY: z.string().optional(),
  TAP_API_BASE: z.string().default('https://api.tap.company/v2'),
  TAP_WEBHOOK_URL: z.string().optional(),
  // backups
  BACKUP_DIR: z.string().default('./backups'),
  MYSQLDUMP_PATH: z.string().default('mysqldump'),
  BACKUP_RETENTION_DAYS: z.coerce.number().default(14),
  DISABLE_JOBS: bool,
  LOG_LEVEL: z.string().default('info'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // Print only variable names, never values.
  console.error('Invalid environment configuration:');
  for (const issue of parsed.error.issues) console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
  process.exit(1);
}

export const env = parsed.data;

if (env.NODE_ENV === 'production' && !env.PUBLIC_BASE_URL.startsWith('https://')) {
  console.error('Invalid environment configuration:\n  - PUBLIC_BASE_URL must use https:// in production');
  process.exit(1);
}
export const isProd = env.NODE_ENV === 'production';
export const adminOrigins = env.ADMIN_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
