import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { createGzip } from 'node:zlib';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

/**
 * Daily logical backup with mysqldump (gzip), kept for BACKUP_RETENTION_DAYS.
 * Credentials are passed via environment (MYSQL_PWD), never on the command line.
 * Restore: see docs/DEPLOYMENT.md §Backups.
 */
export async function runBackup(): Promise<string> {
  const url = new URL(env.DATABASE_URL);
  const dir = path.resolve(env.BACKUP_DIR);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `nakhla-${new Date().toISOString().replace(/[:.]/g, '-')}.sql.gz`);
  const child = spawn(
    env.MYSQLDUMP_PATH,
    ['--single-transaction', '--quick', '--routines', '--no-tablespaces', '-h', url.hostname, '-P', url.port || '3306', '-u', decodeURIComponent(url.username), url.pathname.slice(1)],
    { env: { ...process.env, MYSQL_PWD: decodeURIComponent(url.password) }, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d.toString()));
  const exit = new Promise<number>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', resolve);
  });
  await pipeline(child.stdout, createGzip(), createWriteStream(file));
  const code = await exit;
  if (code !== 0) {
    await rm(file, { force: true });
    throw new Error(`mysqldump failed (${code}): ${stderr.slice(0, 300)}`);
  }
  const cutoff = Date.now() - env.BACKUP_RETENTION_DAYS * 86400_000;
  for (const f of await readdir(dir)) {
    if (!/^nakhla-.*\.sql\.gz$/.test(f)) continue;
    const p = path.join(dir, f);
    if ((await stat(p)).mtimeMs < cutoff) await rm(p);
  }
  logger.info({ file: path.basename(file) }, 'Database backup written');
  return file;
}
