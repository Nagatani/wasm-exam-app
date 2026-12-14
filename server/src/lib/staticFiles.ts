// Static files from a directory (the frontend build, statement images,
// self-hosted runtimes) on lib/web.ts's Request / Response: GET and HEAD,
// Content-Type by extension (the server sends `nosniff`, so it must be
// right), ETag / Last-Modified revalidation (304), Cache-Control. A path
// that isn't a regular file under the root — missing, a dotfile, outside it
// — goes on to the next handler.
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Handler, Request, Response } from './web.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8',
  '.py': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.zip': 'application/zip',
  '.tar': 'application/x-tar',
};

export function contentType(filePath: string): string {
  return TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

export interface FileOptions {
  // The Cache-Control header to send.
  cacheControl: string;
}

// Weak validator from size + mtime, like most static servers.
function etagOf(stat: fs.Stats): string {
  return `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
}

function notModified(req: Request, etag: string, mtime: Date): boolean {
  const ifNoneMatch = req.headers['if-none-match'];
  if (ifNoneMatch !== undefined) {
    return ifNoneMatch === '*' || ifNoneMatch.split(',').some((t) => t.trim() === etag);
  }
  const since = Date.parse(req.headers['if-modified-since'] ?? '');
  return Number.isFinite(since) && Math.floor(mtime.getTime() / 1000) * 1000 <= since;
}

// Sends one file (already known to exist as `stat`).
export async function sendFile(req: Request, res: Response, filePath: string, stat: fs.Stats, options: FileOptions): Promise<void> {
  const etag = etagOf(stat);
  res.setHeader('ETag', etag);
  res.setHeader('Last-Modified', stat.mtime.toUTCString());
  res.setHeader('Cache-Control', options.cacheControl);
  if (notModified(req, etag, stat.mtime)) {
    res.status(304).end();
    return;
  }
  res.setHeader('Content-Type', contentType(filePath));
  res.setHeader('Content-Length', stat.size);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  try {
    await pipeline(fs.createReadStream(filePath), res);
  } catch {
    // The client went away, or the file vanished mid-read: nothing to answer.
    res.destroy();
  }
}

async function statFile(filePath: string): Promise<fs.Stats | null> {
  try {
    const stat = await fs.promises.stat(filePath);
    return stat.isFile() ? stat : null;
  } catch {
    return null;
  }
}

// The file under `root` for a request path below the handler's mount point,
// or null (bad encoding, a dotfile segment, a NUL byte, escaping the root).
function resolveUnder(root: string, urlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const parts = decoded.split('/').filter(Boolean);
  if (parts.some((p) => p.startsWith('.'))) return null;
  const resolved = path.resolve(root, ...parts);
  return resolved === root || resolved.startsWith(root + path.sep) ? resolved : null;
}

// Serves files under `root`, mounted with router.use(prefix, serveStatic(…)).
// `cacheControl` picks the header per file. A directory serves its
// index.html.
export function serveStatic(root: string, cacheControl: (filePath: string) => string): Handler {
  const absRoot = path.resolve(root);
  return async (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    let filePath = resolveUnder(absRoot, req.relativePath);
    if (!filePath) return next();
    let stat = await statFile(filePath);
    if (!stat) {
      const index = path.join(filePath, 'index.html');
      stat = await statFile(index);
      if (!stat) return next();
      filePath = index;
    }
    await sendFile(req, res, filePath, stat, { cacheControl: cacheControl(filePath) });
  };
}
