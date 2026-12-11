// Loads the pinned clang .webc (~110MB) and keeps a verified copy in Cache
// Storage, so later page loads — and later browser sessions — skip the
// download entirely.
//
// Why not just the HTTP cache: Chrome won't store a single entry larger than
// 1/8 of its disk cache, whose size depends on free disk space, so on a lab PC
// with little free space the 110MB package may never be cached and every page
// load downloads it again. Cache Storage is bounded only by the origin's quota.
//
// The cache key is the content hash, not the URL, so switching between the
// public CDN and a self-hosted /runtimes copy reuses the same entry. Every
// copy — fresh or cached — is checked against the pinned SHA-256 before use;
// a bad cached copy is dropped and downloaded again.

export const RUNTIME_CACHE_NAME = 'wasm-exam-runtimes';

// Never fetched: only a Cache Storage key (it must be an http(s) URL).
const KEY_PREFIX = 'https://runtime-cache.invalid/clang/';

export function clangCacheKey(sha256: string): string {
  return `${KEY_PREFIX}${sha256}.webc`;
}

// The subset of the Cache API used here (lets tests pass an in-memory fake).
export interface CacheLike {
  match(key: string): Promise<Response | undefined>;
  put(key: string, response: Response): Promise<void>;
  delete(key: string): Promise<boolean>;
  keys(): Promise<ReadonlyArray<{ url: string }>>;
}

export interface WebcLoadDeps {
  fetch: (url: string) => Promise<Response>;
  // null when Cache Storage is unavailable (e.g. blocked by browser settings):
  // the package is then simply downloaded on every page load, as before.
  openCache: () => Promise<CacheLike | null>;
}

export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function openCacheSafely(deps: WebcLoadDeps): Promise<CacheLike | null> {
  try {
    return await deps.openCache();
  } catch {
    return null;
  }
}

export async function loadVerifiedWebc(
  url: string,
  sha256: string,
  deps: WebcLoadDeps,
): Promise<{ bytes: Uint8Array<ArrayBuffer>; fromCache: boolean }> {
  const key = clangCacheKey(sha256);
  const cache = await openCacheSafely(deps);

  if (cache) {
    try {
      const hit = await cache.match(key);
      if (hit) {
        const bytes = new Uint8Array(await hit.arrayBuffer());
        if ((await sha256Hex(bytes)) === sha256) return { bytes, fromCache: true };
        await cache.delete(key);
      }
    } catch {
      // A broken cache entry is no reason to fail: download instead.
    }
  }

  const res = await deps.fetch(url);
  if (!res.ok) throw new Error(`clang package: HTTP ${res.status} for ${url}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const got = await sha256Hex(bytes);
  if (got !== sha256) {
    throw new Error(`clang package: SHA-256 mismatch for ${url} (got ${got})`);
  }

  if (cache) {
    try {
      // Drop copies of other (older) versions first, then store this one.
      for (const req of await cache.keys()) {
        if (req.url.startsWith(KEY_PREFIX) && req.url !== key) await cache.delete(req.url);
      }
      await cache.put(key, new Response(bytes));
    } catch {
      // Over quota or storage blocked: still usable for this page load.
    }
  }
  return { bytes, fromCache: false };
}
