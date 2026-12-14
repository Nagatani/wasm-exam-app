// lib/web.ts (routing, bodies, cookies, client IP) and lib/staticFiles.ts,
// through a real server on an ephemeral port.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { expect } from './expect.ts';
import { errorHandler } from '../src/lib/http.ts';
import { clientIp, createServer, jsonBody, readBody, Router } from '../src/lib/web.ts';
import { serveStatic } from '../src/lib/staticFiles.ts';

let base = '';
let close: () => void = () => {};
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'web-test-'));
const seen: string[] = [];

before(async () => {
  fs.writeFileSync(path.join(root, 'app.js'), 'console.log(1)');
  fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html>');
  fs.writeFileSync(path.join(root, '.env'), 'SECRET=1');
  fs.writeFileSync(path.join(root, 'blob.bin'), Buffer.from([1, 2, 3]));
  fs.writeFileSync(path.join(os.tmpdir(), 'web-test-outside.txt'), 'outside');

  const guarded = new Router();
  guarded.use((req, _res, next) => {
    seen.push(`guard ${req.relativePath}`);
    next();
  });
  guarded.get('/inside', (_req, res) => res.json({ where: 'guarded' }));

  const app = new Router();
  app.use(jsonBody({ limit: 64 }));
  app.get('/items/:id', (req, res) => res.json({ id: req.params.id, query: req.query }));
  app.post('/echo', (req, res) => res.json({ body: req.body }));
  app.post('/raw', async (req, res) => res.json({ bytes: (await readBody(req, 8)).length }));
  app.get('/cookie', (_req, res) => {
    res.cookie('session_token', 'a b', { httpOnly: true, sameSite: 'lax', maxAge: 60_000, path: '/' });
    res.json({ ok: true });
  });
  app.use('/area', guarded);
  app.get('/area/after', (_req, res) => res.json({ where: 'after' }));
  app.use('/static', serveStatic(root, (f) => (f.endsWith('.js') ? 'public, max-age=31536000, immutable' : 'no-cache')));
  const server = createServer(app, errorHandler).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => server.close();
});

after(() => {
  close();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('routing', () => {
  it('matches :params (decoded), case-insensitively and with a trailing slash', async () => {
    const res = await fetch(`${base}/ITEMS/a%20b/?tag=x&tag=y&q=1`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: 'a b', query: { tag: ['x', 'y'], q: '1' } });
  });

  it('answers a param that is not valid percent-encoding with a 400', async () => {
    expect((await fetch(`${base}/items/%E0%A4%A`)).status).toBe(400);
  });

  it('runs HEAD through the GET route without a body', async () => {
    const res = await fetch(`${base}/items/1`, { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('');
  });

  it("runs a mounted router's middleware even when none of its routes answers, then falls through", async () => {
    seen.length = 0;
    expect(await (await fetch(`${base}/area/inside`)).json()).toEqual({ where: 'guarded' });
    expect(await (await fetch(`${base}/area/after`)).json()).toEqual({ where: 'after' });
    expect(seen).toEqual(['guard /inside', 'guard /after']);
  });

  it('answers an unknown path with a plain 404', async () => {
    const res = await fetch(`${base}/nowhere`, { method: 'POST' });
    expect(res.status).toBe(404);
    expect(await res.text()).toBe('');
  });
});

describe('bodies', () => {
  const post = (url: string, body: string, type = 'application/json') =>
    fetch(`${base}${url}`, { method: 'POST', headers: { 'content-type': type }, body });

  it('parses a JSON object or array; anything else is left as {}', async () => {
    expect(await (await post('/echo', '{"a":1}')).json()).toEqual({ body: { a: 1 } });
    expect(await (await post('/echo', '[1]', 'application/json; charset=utf-8')).json()).toEqual({ body: [1] });
    expect(await (await post('/echo', 'a=1', 'application/x-www-form-urlencoded')).json()).toEqual({ body: {} });
  });

  it('refuses malformed JSON, a bare JSON value and an oversized body', async () => {
    expect((await post('/echo', '{"a":')).status).toBe(400);
    expect((await post('/echo', '"just a string"')).status).toBe(400);
    const big = await post('/echo', JSON.stringify({ pad: 'x'.repeat(100) }));
    expect(big.status).toBe(413);
    expect(await big.json()).toEqual({ error: '送信するデータが大きすぎます。' });
  });

  it('readBody: a non-JSON body is left for the route, within its own limit', async () => {
    expect(await (await post('/raw', 'abc', 'image/png')).json()).toEqual({ bytes: 3 });
    expect((await post('/raw', '0123456789', 'image/png')).status).toBe(413);
  });
});

describe('cookies', () => {
  it('serializes the options', async () => {
    const res = await fetch(`${base}/cookie`);
    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie).toMatch(/^session_token=a%20b; Max-Age=60; Expires=[^;]+; Path=\/; HttpOnly; SameSite=Lax$/);
  });
});

describe('clientIp', () => {
  it('is the socket address unless proxy hops are trusted', () => {
    expect(clientIp('10.0.0.1', '1.1.1.1, 2.2.2.2', 0)).toBe('10.0.0.1');
    // One proxy: the address it saw (the last X-Forwarded-For entry).
    expect(clientIp('10.0.0.1', '1.1.1.1, 2.2.2.2', 1)).toBe('2.2.2.2');
    expect(clientIp('10.0.0.1', '1.1.1.1, 2.2.2.2', 2)).toBe('1.1.1.1');
    // More hops than entries (or `true`): the farthest one.
    expect(clientIp('10.0.0.1', '1.1.1.1', Infinity)).toBe('1.1.1.1');
    expect(clientIp('10.0.0.1', undefined, 1)).toBe('10.0.0.1');
  });
});

describe('static files', () => {
  it('serves a file with its type, length and cache policy', async () => {
    const res = await fetch(`${base}/static/app.js`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(res.headers.get('content-length')).toBe('14');
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(await res.text()).toBe('console.log(1)');
    expect((await fetch(`${base}/static/blob.bin`)).headers.get('content-type')).toBe('application/octet-stream');
  });

  it('answers a matching ETag or an unchanged date with 304', async () => {
    const first = await fetch(`${base}/static/app.js`);
    const etag = first.headers.get('etag')!;
    expect((await fetch(`${base}/static/app.js`, { headers: { 'if-none-match': etag } })).status).toBe(304);
    const lastModified = first.headers.get('last-modified')!;
    expect((await fetch(`${base}/static/app.js`, { headers: { 'if-modified-since': lastModified } })).status).toBe(304);
  });

  it('serves a directory’s index.html', async () => {
    const res = await fetch(`${base}/static/`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-cache');
  });

  it('never serves a dotfile or anything outside the root', async () => {
    expect((await fetch(`${base}/static/.env`)).status).toBe(404);
    expect((await fetch(`${base}/static/%2e%2e/web-test-outside.txt`)).status).toBe(404);
    expect((await fetch(`${base}/static/..%2fweb-test-outside.txt`)).status).toBe(404);
    expect((await fetch(`${base}/static/a%00.js`)).status).toBe(404);
  });
});
