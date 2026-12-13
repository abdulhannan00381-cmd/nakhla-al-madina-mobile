import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import sharp, { type Metadata } from 'sharp';
import { env } from '../config/env.js';
import { badRequest } from './errors.js';
import { sha256 } from './security.js';

export const VARIANTS = { orig: 2400, detail: 1200, card: 600, thumb: 240 } as const;
export type Variant = keyof typeof VARIANTS;

const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp', 'avif', 'heif']);
export const uploadRoot = () => path.resolve(env.UPLOAD_DIR);

/**
 * Validate by decoding the actual bytes (not the extension or client MIME type),
 * then re-encode to WebP. Re-encoding strips EXIF/GPS data and neutralises any
 * payload smuggled in the original file. File names are random.
 */
export async function processImage(buf: Buffer, originalName: string) {
  if (buf.length === 0) throw badRequest('EMPTY_FILE', 'The file is empty');
  if (buf.length > env.MAX_UPLOAD_MB * 1024 * 1024) throw badRequest('FILE_TOO_LARGE', `Images must be under ${env.MAX_UPLOAD_MB} MB`);
  let meta: Metadata;
  try {
    meta = await sharp(buf, { limitInputPixels: 50_000_000 }).metadata();
  } catch {
    throw badRequest('INVALID_IMAGE', 'The file is not a valid image');
  }
  if (!meta.format || !ALLOWED_FORMATS.has(meta.format)) throw badRequest('UNSUPPORTED_IMAGE', 'Only JPEG, PNG, WebP, AVIF or HEIC images are allowed');
  if (!meta.width || !meta.height || meta.width < 64 || meta.height < 64) throw badRequest('IMAGE_TOO_SMALL', 'Images must be at least 64×64 pixels');

  const storageKey = randomBytes(16).toString('hex');
  const dir = path.join(uploadRoot(), storageKey);
  await mkdir(dir, { recursive: true });
  let width = meta.width;
  let height = meta.height;
  try {
    for (const [name, max] of Object.entries(VARIANTS) as [Variant, number][]) {
      const out = await sharp(buf, { limitInputPixels: 50_000_000 })
        .rotate()
        .resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: name === 'thumb' ? 78 : 84, alphaQuality: 90, effort: 4 })
        .toBuffer({ resolveWithObject: true });
      await writeFile(path.join(dir, `${name}.webp`), out.data);
      if (name === 'orig') {
        width = out.info.width;
        height = out.info.height;
      }
    }
  } catch (e) {
    await rm(dir, { recursive: true, force: true });
    throw e;
  }
  return {
    storageKey,
    originalName: path.basename(originalName).slice(0, 255),
    mimeType: 'image/webp',
    width,
    height,
    sizeBytes: buf.length,
    sha256: sha256(buf),
  };
}

export async function deleteImageFiles(storageKey: string) {
  if (!/^[a-f0-9]{32}$/.test(storageKey)) return;
  await rm(path.join(uploadRoot(), storageKey), { recursive: true, force: true });
}

export function mediaUrls(storageKey: string | null | undefined) {
  if (!storageKey) return null;
  const base = `${env.PUBLIC_BASE_URL}/media/${storageKey}`;
  return { thumb: `${base}/thumb.webp`, card: `${base}/card.webp`, detail: `${base}/detail.webp`, orig: `${base}/orig.webp` };
}
