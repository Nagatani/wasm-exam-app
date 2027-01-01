#!/usr/bin/env node
// Keeps the self-hosted browser runtimes — Pyodide, the Monaco editor and the
// clang toolchain — in the directory the server serves at /runtimes
// (RUNTIMES_DIR, default server/runtimes). Run at setup (`npm run build:full`,
// server/Dockerfile) and by the running server every day
// (server/src/lib/runtimes.ts). See docs/operations.md.
//
//   node --use-env-proxy scripts/fetch-runtimes.mjs [outDir]
//     --check      only look, download nothing
//     --json       print the state of each runtime as one line of JSON
//     --for-build  do nothing if the frontend's settings use another source
//
// Versions come from src/runner/runtimeVersions.js / judge/runner/shared/limits.js,
// the same constants the browser code uses. Pyodide and Monaco come from their
// npm packages (`npm pack` verifies the registry's integrity hash; the npm
// pyodide package is also exactly what the judge runs); clang's .webc is
// checked against its pinned SHA-256. Every run compares the files with their
// checksums and downloads only what is missing or damaged, so with everything
// in place it needs no network. Old versions are not deleted.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, parseEnv } from 'node:util';
import { PYODIDE_VERSION } from '../judge/runner/shared/limits.js';
import { CLANG_VERSION, CLANG_WEBC_SHA256, MONACO_VERSION, RUNTIME_PATHS } from '../src/runner/runtimeVersions.js';
import { runtimeStore } from './lib/runtimeStore.mjs';

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: { check: { type: 'boolean' }, json: { type: 'boolean' }, 'for-build': { type: 'boolean' } },
});
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Where the server will look: its own setting, from the shell or server/.env.
function serverRuntimesDir() {
  const envFile = join(repoRoot, 'server', '.env');
  const dir = process.env.RUNTIMES_DIR || (existsSync(envFile) && parseEnv(readFileSync(envFile, 'utf8')).RUNTIMES_DIR);
  return resolve(repoRoot, 'server', dir || 'runtimes');
}
const outDir = positionals[0] ? resolve(positionals[0]) : serverRuntimesDir();

// Files Pyodide's loader fetches for a plain `loadPyodide()` (no extra packages
// are ever loaded — see judge/runner/shared/pyodideProgram.js).
const PYODIDE_FILES = [
  'pyodide.js',
  'pyodide.mjs',
  'pyodide.asm.js',
  'pyodide.asm.wasm',
  'python_stdlib.zip',
  'pyodide-lock.json',
  'package.json',
];

const PYODIDE_NOTICE = `Pyodide ${PYODIDE_VERSION}
https://pyodide.org/

These files are distributed, unmodified, under the Mozilla Public License 2.0:
https://www.mozilla.org/MPL/2.0/
Source code: https://github.com/pyodide/pyodide/tree/${PYODIDE_VERSION}

They include CPython and its standard library, under the Python Software
Foundation License: https://docs.python.org/3/license.html
`;

// stderr: stdout is for --json.
function log(msg) {
  console.error(`[fetch-runtimes] ${msg}`);
}

// npm is npm.cmd on Windows, which execFile can only start through a shell.
const isWindows = process.platform === 'win32';

function withNpmPackage(spec, copy) {
  const work = mkdtempSync(join(tmpdir(), 'fetch-runtimes-'));
  try {
    const file = execFileSync(
      isWindows ? 'npm.cmd' : 'npm',
      ['pack', spec, '--silent', '--pack-destination', work],
      { encoding: 'utf8', shell: isWindows },
    ).trim().split(/\r?\n/).pop();
    execFileSync('tar', ['-xzf', join(work, file), '-C', work]);
    copy(join(work, 'package'));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const RUNTIMES = [
  {
    id: 'monaco',
    version: MONACO_VERSION,
    // Ends in min/vs: the whole tree the AMD loader needs.
    path: RUNTIME_PATHS.monacoVs,
    fill: (staging) =>
      withNpmPackage(`monaco-editor@${MONACO_VERSION}`, (pkg) => {
        cpSync(join(pkg, 'min', 'vs'), staging, { recursive: true });
        // Its licenses ask to go with every copy.
        cpSync(join(pkg, 'LICENSE'), join(staging, 'LICENSE.txt'));
        cpSync(join(pkg, 'ThirdPartyNotices.txt'), join(staging, 'ThirdPartyNotices.txt'));
      }),
  },
  {
    id: 'pyodide',
    version: PYODIDE_VERSION,
    path: RUNTIME_PATHS.pyodide,
    fill: (staging) =>
      withNpmPackage(`pyodide@${PYODIDE_VERSION}`, (pkg) => {
        mkdirSync(staging, { recursive: true });
        for (const f of PYODIDE_FILES) cpSync(join(pkg, f), join(staging, f));
        // The npm package has no license file: say what it is and where its source is.
        writeFileSync(join(staging, 'LICENSE.txt'), PYODIDE_NOTICE);
      }),
  },
  {
    id: 'clang',
    version: CLANG_VERSION,
    path: RUNTIME_PATHS.clangWebc,
    sums: { '': CLANG_WEBC_SHA256 },
    fill: async (staging) => {
      const url = `https://registry.wasmer.io/webcimages/${CLANG_WEBC_SHA256}.webc`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      const hex = createHash('sha256').update(bytes).digest('hex');
      if (hex !== CLANG_WEBC_SHA256) throw new Error(`SHA-256 mismatch for ${url}: ${hex}`);
      writeFileSync(staging, bytes);
    },
  },
];

async function main() {
  if (options['for-build']) {
    const { loadEnv } = await import('vite');
    if (loadEnv('production', repoRoot, 'VITE_').VITE_RUNTIMES_BASE_URL !== '/runtimes') {
      log('VITE_RUNTIMES_BASE_URL is not /runtimes: nothing to download');
      return;
    }
  }
  log(`directory: ${outDir}`);
  const store = runtimeStore(outDir);
  const items = [];
  for (const { id, version, path, sums, fill } of RUNTIMES) {
    let found = await store.inspect(path, sums);
    let error;
    if (found.state !== 'ok' && !options.check) {
      log(`${id} ${version} is ${found.state}: downloading`);
      try {
        await store.install(path, fill);
        found = await store.inspect(path, sums);
      } catch (err) {
        // The others may still work: each comes from another place.
        error = err instanceof Error ? err.message : String(err);
      }
    }
    log(`${id} ${version}: ${error ? `failed: ${error}` : found.state}`);
    items.push({ id, version, ...found, ...(error ? { error } : {}) });
  }
  if (options.json) console.log(JSON.stringify(items));
  if (!options.check && items.some((i) => i.state !== 'ok')) process.exitCode = 1;
}

main().catch((err) => {
  log(`failed: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
