#!/usr/bin/env node
// 動作確認（スモークテスト）: checks a running deployment from the outside —
// what a student's browser and the grading path need — and exits non-zero on
// any failure, so it fits a cron job or a post-deploy step. No dependencies.
//
//   npm run smoke -- http://localhost:4000
//   SMOKE_USER=<teacher 学籍番号> SMOKE_PASSWORD=... npm run smoke -- https://exam.example.ac.jp
//
// Checks: process liveness (/health), DB + judge (/api/health), the SPA's
// index.html with the cross-origin-isolation and security headers the
// runtimes need, a hashed /assets file with immutable caching, and — when the
// build points at /runtimes — the self-hosted Pyodide / Monaco / clang. With a
// teacher's credentials it also runs 採点環境の自己診断 (every language through
// the judge and the server's verdict logic).
//
// Options: --runtimes (require the self-hosted runtimes even if the build
// doesn't reference them).

import { RUNTIME_PATHS } from '../src/runner/runtimeVersions.js';

const args = process.argv.slice(2);
const base = (args.find((a) => !a.startsWith('--')) ?? 'http://localhost:4000').replace(/\/+$/, '');
const forceRuntimes = args.includes('--runtimes');

let failures = 0;
const ok = (msg) => console.log(`  ✓ ${msg}`);
const fail = (msg) => {
  failures += 1;
  console.log(`  ✗ ${msg}`);
};
const check = (cond, msg, detail = '') => (cond ? ok(msg) : fail(detail ? `${msg} — ${detail}` : msg));

async function get(path, init) {
  return fetch(base + path, { redirect: 'manual', signal: AbortSignal.timeout(15_000), ...init });
}

async function section(title, fn) {
  console.log(title);
  try {
    await fn();
  } catch (err) {
    fail(`${title}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

console.log(`smoke test: ${base}\n`);

await section('サーバー', async () => {
  const live = await get('/health');
  // The Date header counts whole seconds.
  const clockOff = Math.round(Math.abs(Date.now() - Date.parse(live.headers.get('date') ?? '')) / 1000);
  check(!(clockOff > 5), 'サーバーの時計が、確認している端末と合っている', `${clockOff} 秒の差（試験の開始・終了がずれます。NTP を確認してください）`);
  check(live.ok, 'プロセスが応答する（/health）', `HTTP ${live.status}`);
  const res = await get('/api/health');
  const body = await res.json().catch(() => ({}));
  check(body.db === 'ok', 'DB に接続できる', `db=${body.db}`);
  check(body.judge === 'ok', 'judge に接続できる（試験の採点・Java の実行）', `judge=${body.judge}`);
  check(Math.abs(body.dbClockOffsetMs ?? 0) <= 2000, 'DB の時計がサーバーと合っている', `${body.dbClockOffsetMs} ミリ秒の差（NTP を確認してください）`);
  // An empty login: refused by the app itself (400, JSON) whatever its size.
  const large = await get('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ padding: 'x'.repeat(6 * 1024 * 1024) }),
  }).catch((err) => ({ status: err.message, headers: new Headers() }));
  check(
    large.status === 400 && (large.headers.get('content-type') ?? '').includes('json'),
    '6MB の本文が届く（画像の追加・取り込みに必要）',
    `HTTP ${large.status}。リバースプロキシの本文サイズの上限を確認してください（nginx は client_max_body_size）`,
  );
  check(body.grading !== 'delayed', '採点が滞っていない', '10分以上採点待ちの受験があります（管理者メニューで確認）');
});

let indexHtml = '';
await section('フロントエンド', async () => {
  const res = await get('/');
  indexHtml = await res.text();
  check(res.ok && /<div id="root">/.test(indexHtml), 'index.html を配信している', `HTTP ${res.status}`);
  const h = (name) => res.headers.get(name) ?? '';
  check(h('cross-origin-opener-policy') === 'same-origin', 'COOP: same-origin（C / Python の実行に必須）', h('cross-origin-opener-policy') || 'なし');
  check(h('cross-origin-embedder-policy') === 'require-corp', 'COEP: require-corp（C / Python の実行に必須）', h('cross-origin-embedder-policy') || 'なし');
  check(h('x-content-type-options') === 'nosniff', 'X-Content-Type-Options: nosniff');
  const csp = h('content-security-policy') || h('content-security-policy-report-only');
  check(csp !== '', `CSP ヘッダー（${h('content-security-policy') ? 'enforce' : csp ? 'report-only' : 'なし'}）`);

  const asset = indexHtml.match(/(?:src|href)="(\/assets\/[^"]+\.js)"/)?.[1];
  check(Boolean(asset), 'ビルド済みの JS を参照している');
  if (asset) {
    const a = await get(asset);
    check(a.ok, `${asset} を取得できる`, `HTTP ${a.status}`);
    check((a.headers.get('cache-control') ?? '').includes('immutable'), '/assets に長期キャッシュが付いている', a.headers.get('cache-control') ?? 'なし');
  }
});

// The runtime base URL is bundled into a lazy chunk (the runners), not the
// entry: walk the chunks the entry imports, transitively (bounded).
async function bundleMentionsRuntimes() {
  const queue = [...indexHtml.matchAll(/(?:src|href)="\/assets\/([^"]+\.js)"/g)].map((m) => m[1]);
  const seen = new Set(queue);
  for (let i = 0; i < queue.length && i < 400; i++) {
    const res = await get(`/assets/${queue[i]}`);
    if (!res.ok) continue;
    const text = await res.text();
    if (text.includes('/runtimes')) return true;
    for (const m of text.matchAll(/[\w$-]+-[\w-]{8}\.js/g)) {
      if (!seen.has(m[0])) {
        seen.add(m[0]);
        queue.push(m[0]);
      }
    }
  }
  return false;
}

await section('実行環境の学内配信（/runtimes）', async () => {
  // Built with VITE_RUNTIMES_BASE_URL=/runtimes? The path then appears in the bundle.
  let selfHosted = forceRuntimes;
  if (!selfHosted) selfHosted = await bundleMentionsRuntimes();
  if (!selfHosted) {
    ok('使っていない（CDN から取得する設定）');
    return;
  }
  for (const [name, path] of [
    ['Pyodide', `${RUNTIME_PATHS.pyodide}pyodide.js`],
    ['Monaco', `${RUNTIME_PATHS.monacoVs}/loader.js`],
    ['clang', RUNTIME_PATHS.clangWebc],
  ]) {
    const res = await get(`/runtimes/${path}`, { method: 'HEAD' });
    check(res.ok, `${name}（/runtimes/${path}）`, `HTTP ${res.status}`);
  }
});

const user = process.env.SMOKE_USER;
const password = process.env.SMOKE_PASSWORD;
if (user && password) {
  await section('採点環境の自己診断（教員アカウント）', async () => {
    const login = await get('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ studentNumber: user, password }),
    });
    if (!login.ok) {
      fail(`ログインできない（HTTP ${login.status}）`);
      return;
    }
    const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
    const res = await fetch(`${base}/api/admin/self-test`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: '{}',
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) {
      fail(`自己診断を実行できない（HTTP ${res.status}。教員アカウントか確認してください）`);
    } else {
      const report = await res.json();
      if (report.languages.length === 0) fail(`judge が使えないため実行できない（judge=${report.judge}）`);
      for (const l of report.languages) {
        check(l.ok, `${l.language}: ${l.status}（${(l.ms / 1000).toFixed(1)}秒）`, l.error ?? '');
      }
    }
    await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { cookie } }).catch(() => {});
  });
} else {
  console.log('採点環境の自己診断\n  - 省略（SMOKE_USER / SMOKE_PASSWORD に教員アカウントを指定すると実行します）');
}

console.log(failures === 0 ? '\nすべて正常です。' : `\n${failures} 件の問題があります。`);
process.exit(failures === 0 ? 0 : 1);
