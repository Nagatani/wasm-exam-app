import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { ApiError, apiDownload, apiFetch, filenameFromDisposition } from './client.ts';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function stubFetch(impl: (url: string, init: RequestInit) => Promise<Response>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return impl(url, init);
  }) as typeof fetch;
  return calls;
}

describe('apiFetch', () => {
  it('sends cookies and JSON headers, keeps caller headers, and returns the body', async () => {
    const calls = stubFetch(async () => Response.json({ ok: 1 }));
    const body = await apiFetch<{ ok: number }>('/api/x', { method: 'POST', headers: { 'X-Test': '1' } });
    assert.deepEqual(body, { ok: 1 });
    assert.equal(calls[0].url, '/api/x');
    assert.equal(calls[0].init.credentials, 'include');
    assert.equal(calls[0].init.method, 'POST');
    assert.deepEqual(calls[0].init.headers, { 'Content-Type': 'application/json', 'X-Test': '1' });
  });

  it('returns undefined for 204 No Content', async () => {
    stubFetch(async () => new Response(null, { status: 204 }));
    assert.equal(await apiFetch('/api/x'), undefined);
  });

  it('turns an error response into ApiError with the server message and status', async () => {
    stubFetch(async () => Response.json({ error: '見つかりません。' }, { status: 404 }));
    await assert.rejects(apiFetch('/api/x'), (err: unknown) => {
      assert.ok(err instanceof ApiError);
      assert.equal(err.message, '見つかりません。');
      assert.equal(err.status, 404);
      return true;
    });
  });

  it('falls back to a generic message when the error body isn’t JSON', async () => {
    stubFetch(async () => new Response('<html>Bad Gateway</html>', { status: 502 }));
    await assert.rejects(apiFetch('/api/x'), { message: 'リクエストに失敗しました。', status: 502 });
  });

  it('a network failure becomes ApiError with status 0 and a localized message', async () => {
    stubFetch(async () => {
      throw new TypeError('Failed to fetch');
    });
    await assert.rejects(apiFetch('/api/x'), (err: unknown) => {
      assert.ok(err instanceof ApiError);
      assert.equal(err.status, 0);
      assert.match(err.message, /サーバーに接続できませんでした/);
      return true;
    });
  });
});

describe('filenameFromDisposition', () => {
  it('prefers the RFC 5987 UTF-8 name, then the ASCII one, then the fallback', () => {
    const both = `attachment; filename="results.csv"; filename*=UTF-8''${encodeURIComponent('成績.csv')}`;
    assert.equal(filenameFromDisposition(both, 'x.csv'), '成績.csv');
    assert.equal(filenameFromDisposition('attachment; filename="results.csv"', 'x.csv'), 'results.csv');
    assert.equal(filenameFromDisposition(null, 'x.csv'), 'x.csv');
    assert.equal(filenameFromDisposition('attachment', 'x.csv'), 'x.csv');
  });

  it('falls back to the ASCII name when the UTF-8 one is malformed', () => {
    const header = `attachment; filename="results.csv"; filename*=UTF-8''%E3%81`;
    assert.equal(filenameFromDisposition(header, 'x.csv'), 'results.csv');
  });
});

describe('apiDownload', () => {
  it('turns an error response into ApiError with the server message, before saving anything', async () => {
    stubFetch(async () => Response.json({ error: '権限がありません。' }, { status: 403 }));
    await assert.rejects(apiDownload('/api/x', 'x.csv', '失敗しました。'), { message: '権限がありません。', status: 403 });
  });

  it('uses the given message when the error body has none', async () => {
    stubFetch(async () => new Response('nope', { status: 500 }));
    await assert.rejects(apiDownload('/api/x', 'x.csv', 'CSVのダウンロードに失敗しました。'), {
      message: 'CSVのダウンロードに失敗しました。',
      status: 500,
    });
  });
});
