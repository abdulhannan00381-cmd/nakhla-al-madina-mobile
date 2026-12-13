/** Runs before each test file is imported: point everything at the isolated test database. */
import { config } from 'dotenv';
import os from 'node:os';
import path from 'node:path';

config({ quiet: true });
if (!process.env.TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL is required to run the tests');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.NODE_ENV = 'test';
process.env.DISABLE_JOBS = '1';
process.env.UPLOAD_DIR = path.join(os.tmpdir(), 'nakhla-test-uploads');
