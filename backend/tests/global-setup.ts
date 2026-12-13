/** Applies the migrations to the dedicated test database once per run (tables are emptied per test file). */
import { execSync } from 'node:child_process';
import { config } from 'dotenv';

export default function setup() {
  config({ quiet: true });
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL is required to run the tests');
  if (url === process.env.DATABASE_URL) throw new Error('TEST_DATABASE_URL must differ from DATABASE_URL');
  if (!/_test(\?|$)/.test(url)) throw new Error('TEST_DATABASE_URL must point to a database whose name ends in _test');
  execSync('npx prisma migrate deploy', { stdio: 'pipe', env: { ...process.env, DATABASE_URL: url } });
}
