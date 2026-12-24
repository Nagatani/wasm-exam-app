import { createRouter, HttpError } from '../lib/http.ts';
import { readBody } from '../lib/web.ts';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs/promises';
import { requireAuth, requireRole } from '../middleware/auth.ts';
import {
  ALLOWED_IMAGE_TYPES,
  MAX_UPLOAD_BYTES,
  UPLOADS_DIR,
  UPLOADS_URL_PREFIX,
} from '../lib/uploads.ts';

export const uploadsRouter = createRouter();

// Teacher-only — this exists for problem-statement authoring
// (TaskEditorPage's "画像を挿入"), not a general-purpose file host.
uploadsRouter.use(requireAuth, requireRole('TEACHER'));

uploadsRouter.post('/', async (req, res) => {
  const contentType = req.headers['content-type']?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!contentType) {
    res.status(400).json({ error: '画像ファイルを選択してください。' });
    return;
  }
  const ext = ALLOWED_IMAGE_TYPES[contentType];
  if (!ext) {
    res.status(400).json({ error: 'PNG / JPEG / GIF / WebP 画像のみアップロードできます。' });
    return;
  }

  // Buffers the raw image in memory (capped at MAX_UPLOAD_BYTES), only after
  // the type check above, so nothing disallowed or oversized touches disk.
  let image: Buffer;
  try {
    image = await readBody(req, MAX_UPLOAD_BYTES);
  } catch (err) {
    if (err instanceof HttpError && err.status === 413) {
      res.status(400).json({ error: `画像は${MAX_UPLOAD_BYTES / (1024 * 1024)}MB以下にしてください。` });
      return;
    }
    res.status(400).json({ error: 'アップロードに失敗しました。' });
    return;
  }
  if (image.length === 0) {
    res.status(400).json({ error: '画像ファイルを選択してください。' });
    return;
  }

  // Server-generated filename — never derived from any client-supplied
  // filename, so there's no path-traversal or extension-spoofing surface.
  const filename = `${crypto.randomUUID()}${ext}`;
  const file = path.join(UPLOADS_DIR, filename);
  try {
    await fs.writeFile(file, image);
    res.status(201).json({ url: `${UPLOADS_URL_PREFIX}/${filename}` });
  } catch (err) {
    console.error('upload: could not save the image:', err);
    await fs.rm(file, { force: true }).catch(() => {});
    const code = (err as NodeJS.ErrnoException).code ?? '';
    const reason = code === 'ENOSPC' ? 'サーバーの空き容量が足りません。' : ['EACCES', 'EPERM', 'EROFS'].includes(code) ? 'サーバーの保存先に書き込めません。' : '';
    res.status(500).json({ error: `アップロードに失敗しました。${reason && `${reason}サーバーの管理者に連絡してください。`}` });
  }
});
