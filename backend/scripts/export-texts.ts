/**
 * Writes the default app texts to mobile/assets/texts.en.json. The app uses this file only as an
 * offline fallback on first launch; live texts always come from the API (Text Manager).
 */
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_TEXTS } from '../src/content/default-texts.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, '../../mobile/assets/texts.en.json');
await mkdir(path.dirname(out), { recursive: true });
const flat = Object.fromEntries(Object.entries(DEFAULT_TEXTS).map(([k, v]) => [k, v.value]));
await writeFile(out, JSON.stringify(flat, null, 2) + '\n');
console.log(`${Object.keys(flat).length} texts written to ${out}`);
