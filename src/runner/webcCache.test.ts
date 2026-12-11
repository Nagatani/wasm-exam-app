import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { clangCacheKey, loadVerifiedWebc, sha256Hex, type CacheLike } from './webcCache.ts';

const GOOD = new TextEncoder().encode('pretend clang package');
const URL_ = 'https://cdn.example/clang.webc';

class FakeCache implements CacheLike {
  store = new Map<string, Uint8Array<ArrayBuffer>>();
  failPut = false;
  async match(key: string) {
    const b = this.store.get(key);
    return b ? new Response(b) : undefined;
  }
  async put(key: string, res: Response) {
    if (this.failPut) throw new Error('QuotaExceededError');
    this.store.set(key, new Uint8Array(await res.arrayBuffer()));
  }
  async delete(key: string) {
    return this.store.delete(key);
  }
  async keys() {
    return [...this.store.keys()].map((url) => ({ url }));
  }
}

function deps(cache: CacheLike | null, body: Uint8Array<ArrayBuffer> = GOOD, status = 200) {
  const calls: string[] = [];
  return {
    calls,
    deps: {
      fetch: async (url: string) => {
        calls.push(url);
        return new Response(body, { status });
      },
      openCache: async () => cache,
    },
  };
}

describe('loadVerifiedWebc', async () => {
  const sha = await sha256Hex(GOOD);

  it('downloads, verifies and caches on the first load, then serves from the cache', async () => {
    const cache = new FakeCache();
    const first = deps(cache);
    const a = await loadVerifiedWebc(URL_, sha, first.deps);
    assert.equal(a.fromCache, false);
    assert.deepEqual(a.bytes, GOOD);
    assert.deepEqual(first.calls, [URL_]);
    assert.ok(cache.store.has(clangCacheKey(sha)));

    const second = deps(cache);
    const b = await loadVerifiedWebc('/runtimes/other-url.webc', sha, second.deps);
    assert.equal(b.fromCache, true, 'keyed by hash, so a different URL reuses the entry');
    assert.deepEqual(b.bytes, GOOD);
    assert.deepEqual(second.calls, []);
  });

  it('drops a corrupted cached copy and downloads again', async () => {
    const cache = new FakeCache();
    cache.store.set(clangCacheKey(sha), new TextEncoder().encode('truncated'));
    const d = deps(cache);
    const r = await loadVerifiedWebc(URL_, sha, d.deps);
    assert.equal(r.fromCache, false);
    assert.deepEqual(d.calls, [URL_]);
    assert.deepEqual(cache.store.get(clangCacheKey(sha)), GOOD);
  });

  it('removes copies of other versions when a new one is stored, leaving unrelated entries', async () => {
    const cache = new FakeCache();
    cache.store.set(clangCacheKey('0ld'), new Uint8Array([1]));
    cache.store.set('https://example.test/unrelated', new Uint8Array([2]));
    await loadVerifiedWebc(URL_, sha, deps(cache).deps);
    assert.deepEqual([...cache.store.keys()].sort(), [clangCacheKey(sha), 'https://example.test/unrelated'].sort());
  });

  it('rejects a download whose hash does not match, and caches nothing', async () => {
    const cache = new FakeCache();
    await assert.rejects(
      loadVerifiedWebc(URL_, sha, deps(cache, new TextEncoder().encode('wrong file')).deps),
      /SHA-256 mismatch/,
    );
    assert.equal(cache.store.size, 0);
  });

  it('reports an HTTP error', async () => {
    await assert.rejects(loadVerifiedWebc(URL_, sha, deps(null, GOOD, 404).deps), /HTTP 404/);
  });

  it('still works without Cache Storage, or when storing fails', async () => {
    const none = deps(null);
    assert.equal((await loadVerifiedWebc(URL_, sha, none.deps)).fromCache, false);

    const throwing = { fetch: none.deps.fetch, openCache: async () => { throw new Error('SecurityError'); } };
    assert.deepEqual((await loadVerifiedWebc(URL_, sha, throwing)).bytes, GOOD);

    const full = new FakeCache();
    full.failPut = true;
    assert.deepEqual((await loadVerifiedWebc(URL_, sha, deps(full).deps)).bytes, GOOD);
  });
});
