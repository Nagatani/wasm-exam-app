#!/usr/bin/env node
// Lists the runtimes that are bumped by hand (Dependabot leaves them out — see
// docs/development.md「依存の更新」) with the newest release and the end of
// support. Read-only: it changes nothing and needs no install.
//
//   node scripts/check-runtimes.mjs            a Markdown table
//   node scripts/check-runtimes.mjs --check    also exits 2 when something is behind
import { readFileSync } from 'node:fs';
import { PYODIDE_VERSION } from '../judge/runner/shared/limits.js';
import { MONACO_VERSION } from '../src/runner/runtimeVersions.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

function pinned(path, pattern) {
  const found = read(path).match(pattern)?.[1];
  if (!found) throw new Error(`${path} から版を読み取れません（${pattern}）`);
  return found;
}

async function json(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// `25.0.5.1_2`: the release first, then the build after the underscore.
function compare(a, b) {
  const [x, y] = [a, b].map((version) => version.split('_').map((part) => part.split('.').map(Number)));
  for (const part of [0, 1]) {
    for (let i = 0; i < 6; i++) {
      const difference = (x[part]?.[i] ?? 0) - (y[part]?.[i] ?? 0);
      if (difference !== 0) return difference;
    }
  }
  return 0;
}

const newest = (versions) => versions.toSorted(compare).at(-1);

async function npmVersions(name) {
  const { versions } = await json(`https://registry.npmjs.org/${name}`);
  return Object.keys(versions).filter((v) => /^\d+\.\d+\.\d+$/.test(v));
}

/** A product's release line on endoflife.date: its newest release and end of support. */
async function cycle(product, name) {
  const found = (await json(`https://endoflife.date/api/${product}.json`)).find((c) => String(c.cycle) === name);
  if (!found) throw new Error(`endoflife.date に ${product} ${name} がありません`);
  return { latest: found.latest, eol: String(found.eol) };
}

const sameMinor = (version) => (v) => v.startsWith(`${version.split('.').slice(0, 2).join('.')}.`);

const judgeNode = pinned('judge/Dockerfile', /^FROM node:([\d.]+)-/m);
const jdk = pinned('judge/Dockerfile', /^FROM eclipse-temurin:([\d._]+)-jdk-noble/m);
const postgres = pinned('docker-compose.yml', /image: postgres:(\d+)/);

// `reviewed`: a newer version looked at and passed over, with the reason; it is
// reported again when a later one appears.
const items = [
  {
    name: 'Pyodide（Python）',
    current: PYODIDE_VERSION,
    reviewed: ['0.28.3', '標準ライブラリだけを使う範囲に関わる修正がない'],
    async look() {
      const versions = await npmVersions('pyodide');
      return { latest: newest(versions.filter(sameMinor(PYODIDE_VERSION))), note: `全体の最新は ${newest(versions)}` };
    },
  },
  {
    name: 'Monaco エディタ',
    current: MONACO_VERSION,
    look: async () => ({ latest: newest(await npmVersions('monaco-editor')) }),
  },
  ...['sucrase', '@wasmer/sdk'].map((name) => ({
    name,
    current: JSON.parse(read('package-lock.json')).packages[`node_modules/${name}`].version,
    look: async () => ({ latest: newest(await npmVersions(name)) }),
  })),
  {
    name: 'Demitasse（ブラウザの Java）',
    current: pinned('package.json', /Demitasse\/releases\/download\/v([\d.]+)\//),
    look: async () => ({
      latest: (await json('https://api.github.com/repos/Nagatani/Demitasse/releases/latest')).tag_name.replace(/^v/, ''),
    }),
  },
  {
    name: 'judge の Node.js',
    current: judgeNode,
    async look() {
      const { latest, eol } = await cycle('nodejs', judgeNode.split('.')[0]);
      return { latest, eol };
    },
  },
  {
    name: 'judge の JDK',
    current: jdk,
    async look() {
      const major = jdk.split('.')[0];
      const { results } = await json(
        `https://hub.docker.com/v2/repositories/library/eclipse-temurin/tags?page_size=100&name=${major}.`,
      );
      const versions = results.map((t) => t.name.match(/^([\d._]+)-jdk-noble$/)?.[1]).filter((v) => v?.startsWith(`${major}.`));
      return { latest: newest(versions) };
    },
  },
  {
    name: '開発用の PostgreSQL',
    current: postgres,
    // Only the major version is pinned.
    look: async () => ({ latest: postgres, eol: (await cycle('postgresql', postgres)).eol }),
  },
];

const HALF_YEAR_MS = 183 * 24 * 60 * 60 * 1000;

const rows = await Promise.all(
  items.map(async ({ name, current, look, reviewed }) => {
    try {
      const { latest, eol, note = '' } = await look();
      if (!latest) throw new Error('最新の版が見つかりません');
      const passedOver = reviewed && compare(latest, reviewed[0]) <= 0;
      const behind = compare(current, latest) < 0 && !passedOver;
      const ending = eol !== undefined && Date.parse(eol) - Date.now() < HALF_YEAR_MS;
      const state = [behind && '**更新あり**', ending && '**サポート終了が近い**'].filter(Boolean).join('・') || (passedOver ? '見送り' : '最新');
      const notes = [note, passedOver && reviewed[1]].filter(Boolean).join('。');
      return { attention: behind || ending, cells: [name, current, latest, eol ?? '—', state, notes] };
    } catch (err) {
      return { attention: true, cells: [name, current, '?', '—', '**確認できませんでした**', err.message] };
    }
  }),
);

console.log('| 対象 | 使っている版 | 最新の版 | サポート期限 | 状態 | 補足 |');
console.log('|---|---|---|---|---|---|');
for (const { cells } of rows) console.log(`| ${cells.join(' | ')} |`);
if (process.argv.includes('--check') && rows.some((r) => r.attention)) process.exitCode = 2;
