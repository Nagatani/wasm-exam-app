import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import { getBaseUrl, resetDb, signupTeacher, startServer, stopServer } from './helpers.ts';
import { RUNTIMES_DIR } from '../../src/lib/runtimes.ts';

// /runtimes serves the self-hosted browser runtimes (scripts/fetch-runtimes.mjs).
before(async () => {
  fs.rmSync(RUNTIMES_DIR, { recursive: true, force: true });
  fs.mkdirSync(path.join(RUNTIMES_DIR, 'pyodide', '9.9.9'), { recursive: true });
  fs.writeFileSync(path.join(RUNTIMES_DIR, 'pyodide', '9.9.9', 'pyodide.asm.wasm'), Buffer.from([0, 0x61, 0x73, 0x6d]));
  await startServer();
});
after(async () => {
  await stopServer();
  fs.rmSync(RUNTIMES_DIR, { recursive: true, force: true });
});

describe('GET /api/admin/runtimes', () => {
  it('says which runtimes this server has, without downloading any', async () => {
    await resetDb();
    const { client } = await signupTeacher();
    const { status, body } = await client.get('/api/admin/runtimes');
    expect(status).toBe(200);
    expect(body.items.map((i: { id: string; state: string }) => [i.id, i.state])).toEqual([
      ['monaco', 'missing'], ['pyodide', 'missing'], ['clang', 'missing'],
    ]);
    // The stub build has no runtimes.json: as one that uses the CDNs.
    expect(body).toMatchObject({ selfHosted: false, running: false, intervalHours: 24, error: null });
    expect(fs.existsSync(path.join(RUNTIMES_DIR, 'clang'))).toBe(false);
  });
});

describe('GET /runtimes/*', () => {
  it('is served from RUNTIMES_DIR (test temp dir), unauthenticated, cached immutably, with the right wasm type', async () => {
    expect(RUNTIMES_DIR).not.toMatch(/server[\\/]runtimes$/);
    const res = await fetch(`${getBaseUrl()}/runtimes/pyodide/9.9.9/pyodide.asm.wasm`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/wasm');
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    // Same-origin under COEP require-corp: the global isolation headers still apply.
    expect(res.headers.get('cross-origin-embedder-policy')).toBe('require-corp');
    expect(Buffer.from(await res.arrayBuffer())).toEqual(Buffer.from([0, 0x61, 0x73, 0x6d]));
  });

  it('answers a missing runtime file with a 404, never the SPA index.html', async () => {
    // The stub build is there: a client route does get index.html…
    const page = await fetch(`${getBaseUrl()}/student`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('<div id="root">');
    // …but a missing runtime file doesn't.
    const res = await fetch(`${getBaseUrl()}/runtimes/pyodide/9.9.9/missing.js`);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain('<div id="root">');
  });

  it('does not escape RUNTIMES_DIR', async () => {
    const res = await fetch(`${getBaseUrl()}/runtimes/..%2f..%2fpackage.json`);
    expect([400, 403, 404]).toContain(res.status);
  });
});
