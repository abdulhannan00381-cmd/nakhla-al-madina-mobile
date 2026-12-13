/** Writes the OpenAPI document to docs/openapi.json. Usage: npm run openapi */
import 'dotenv/config';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = await buildApp();
await app.ready();
const doc = app.swagger();
const out = path.resolve(here, '../../docs/openapi.json');
await writeFile(out, JSON.stringify(doc, null, 2) + '\n');
console.log(`OpenAPI written to ${out} (${Object.keys((doc as { paths: object }).paths).length} paths)`);
await app.close();
