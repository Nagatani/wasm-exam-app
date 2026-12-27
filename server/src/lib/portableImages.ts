import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from './http.ts';
import { ALLOWED_IMAGE_TYPES, isUploadName, MAX_UPLOAD_BYTES, UPLOADS_DIR, UPLOADS_URL_PREFIX } from './uploads.ts';

// The statement images inside an exported exam / task file: `images` holds
// each one's upload name and its bytes (base64), so the file is complete on
// another server. The import stores them again and rewrites the references.

export interface PortableImage {
  name: string;
  data: string;
}

// What one file carries at most. base64 adds a third, so the body limit of the
// two import routes leaves room for the text as well.
const MAX_EMBEDDED_BYTES = 30 * 1024 * 1024;
export const IMPORT_BODY_LIMIT = 50 * 1024 * 1024;

// A reference on this server (`/uploads/…`), not one in another site's URL.
const REFERENCE = /(?<![\w.-])\/uploads\/([^\s)"'<>?#]+)/g;

function referencedNames(texts: readonly string[]): Set<string> {
  return new Set(texts.flatMap((text) => [...text.matchAll(REFERENCE)].map((m) => m[1]!)));
}

/**
 * The images `texts` refer to; a missing one is left out. So is one over the
 * total, unless `tooLarge` is given: then that is refused with its message.
 */
export async function embeddedImages(texts: readonly string[], tooLarge?: string): Promise<PortableImage[]> {
  const images: PortableImage[] = [];
  let total = 0;
  for (const name of referencedNames(texts)) {
    if (!isUploadName(name)) continue;
    const file = path.join(UPLOADS_DIR, name);
    const size = (await fs.stat(file).catch(() => null))?.size;
    if (size === undefined) continue;
    if (total + size > MAX_EMBEDDED_BYTES) {
      if (tooLarge) throw new HttpError(413, tooLarge);
      continue;
    }
    total += size;
    images.push({ name, data: (await fs.readFile(file)).toString('base64') });
  }
  return images;
}

// The type is read from the bytes: the file may have been edited by hand.
function imageType(data: Buffer): string | null {
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (data.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/**
 * Stores the images `texts` refer to. `rewrite` points a text at the stored
 * copies; `missing` counts the references no image was found for, neither in
 * the file nor on this server.
 */
export async function storeImages(
  images: readonly PortableImage[],
  texts: readonly string[],
): Promise<{ rewrite: (text: string) => string; missing: number }> {
  const wanted = referencedNames(texts);
  const checked = images
    .filter((image) => wanted.has(image.name))
    .map(({ name, data }) => {
      const bytes = Buffer.from(data, 'base64');
      const type = imageType(bytes);
      if (!type) {
        throw new HttpError(400, `ファイルに含まれる画像「${name}」を読み取れません（PNG / JPEG / GIF / WebP のみ）。`);
      }
      if (bytes.length > MAX_UPLOAD_BYTES) {
        throw new HttpError(400, `ファイルに含まれる画像「${name}」が大きすぎます（1枚5MBまで）。`);
      }
      return { name, bytes, extension: ALLOWED_IMAGE_TYPES[type]! };
    });

  const stored = new Map<string, string>();
  for (const { name, bytes, extension } of checked) {
    // Imported back into the server it came from: the file is already there.
    const existing = isUploadName(name) ? await fs.readFile(path.join(UPLOADS_DIR, name)).catch(() => null) : null;
    if (existing?.equals(bytes)) continue;
    const fresh = `${crypto.randomUUID()}${extension}`;
    await fs.writeFile(path.join(UPLOADS_DIR, fresh), bytes);
    stored.set(name, fresh);
  }

  let missing = 0;
  for (const name of wanted) {
    if (stored.has(name)) continue;
    const found = isUploadName(name) && (await fs.access(path.join(UPLOADS_DIR, name)).then(() => true, () => false));
    if (!found) missing += 1;
  }
  return {
    rewrite: (text) =>
      text.replace(REFERENCE, (reference, name: string) =>
        stored.has(name) ? `${UPLOADS_URL_PREFIX}/${stored.get(name)}` : reference,
      ),
    missing,
  };
}
