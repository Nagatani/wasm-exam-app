#!/usr/bin/env node
// Downloads the browser runtimes the app otherwise loads from public CDNs —
// Pyodide, the Monaco editor and the clang toolchain — into a directory the
// consolidated server serves at /runtimes (RUNTIMES_DIR, default
// server/runtimes). Build the frontend with VITE_RUNTIMES_BASE_URL=/runtimes
// to use them. See docs/operations.md.
//
//   node scripts/fetch-runtimes.mjs [outDir]
//
// Versions come from src/runner/runtimeVersions.js / judge/runner/shared/limits.js,
// the same constants the browser code uses. Pyodide and Monaco come from their
// npm packages (`npm pack` verifies the registry's integrity hash; the npm
// pyodide package is also exactly what the judge runs); clang's .webc is
// checked against its pinned SHA-256. Existing complete versions are kept, so
// re-running is cheap; old versions are not deleted.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PYODIDE_VERSION } from '../judge/runner/shared/limits.js';
import {
  CLANG_WEBC_SHA256,
  MONACO_VERSION,
  RUNTIME_PATHS,
} from '../src/runner/runtimeVersions.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(process.argv[2] ?? join(repoRoot, 'server', 'runtimes'));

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

function log(msg) {
  console.log(`[fetch-runtimes] ${msg}`);
}

// Writes into a temp sibling and renames at the end, so an interrupted run
// never leaves a half-filled directory that a later run would treat as done.
function install(path, fill) {
  const target = path.replace(/[\\/]+$/, '');
  if (existsSync(target)) {
    log(`already present: ${target}`);
    return;
  }
  mkdirSync(dirname(target), { recursive: true });
  const staging = `${target}.partial-${process.pid}`;
  rmSync(staging, { recursive: true, force: true });
  try {
    fill(staging);
    renameSync(staging, target);
    log(`installed: ${target}`);
  } catch (err) {
    rmSync(staging, { recursive: true, force: true });
    throw err;
  }
}

// npm is npm.cmd on Windows, which execFile can only start through a shell.
const isWindows = process.platform === 'win32';

function npmPackage(spec) {
  const work = mkdtempSync(join(tmpdir(), 'fetch-runtimes-'));
  const cleanup = () => rmSync(work, { recursive: true, force: true });
  try {
    const file = execFileSync(
      isWindows ? 'npm.cmd' : 'npm',
      ['pack', spec, '--silent', '--pack-destination', work],
      { encoding: 'utf8', shell: isWindows },
    ).trim().split(/\r?\n/).pop();
    execFileSync('tar', ['-xzf', join(work, file), '-C', work]);
    return { dir: join(work, 'package'), cleanup };
  } catch (err) {
    // A failed pack / extract must not leave the temp dir behind.
    cleanup();
    throw err;
  }
}

async function main() {
  log(`output: ${outDir}`);
  mkdirSync(outDir, { recursive: true });

  install(join(outDir, RUNTIME_PATHS.pyodide), (staging) => {
    const pkg = npmPackage(`pyodide@${PYODIDE_VERSION}`);
    try {
      mkdirSync(staging, { recursive: true });
      for (const f of PYODIDE_FILES) cpSync(join(pkg.dir, f), join(staging, f));
    } finally {
      pkg.cleanup();
    }
  });

  // The npm package has no license file: say what it is and where its source is.
  writeFileSync(join(outDir, RUNTIME_PATHS.pyodide, 'LICENSE.txt'), PYODIDE_NOTICE);

  // RUNTIME_PATHS.monacoVs ends in min/vs; the whole min/ tree is what the AMD
  // loader needs (vs/ plus nothing else).
  install(join(outDir, RUNTIME_PATHS.monacoVs), (staging) => {
    const pkg = npmPackage(`monaco-editor@${MONACO_VERSION}`);
    try {
      cpSync(join(pkg.dir, 'min', 'vs'), staging, { recursive: true });
      // Its licenses ask to go with every copy.
      cpSync(join(pkg.dir, 'LICENSE'), join(staging, 'LICENSE.txt'));
      cpSync(join(pkg.dir, 'ThirdPartyNotices.txt'), join(staging, 'ThirdPartyNotices.txt'));
    } finally {
      pkg.cleanup();
    }
  });

  const webcTarget = join(outDir, RUNTIME_PATHS.clangWebc);
  if (existsSync(webcTarget)) {
    log(`already present: ${webcTarget}`);
  } else {
    const url = `https://cdn.wasmer.io/webcimages/${CLANG_WEBC_SHA256}.webc`;
    log(`downloading ${url} (~110MB)`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    const hex = createHash('sha256').update(bytes).digest('hex');
    if (hex !== CLANG_WEBC_SHA256) throw new Error(`SHA-256 mismatch for ${url}: ${hex}`);
    mkdirSync(dirname(webcTarget), { recursive: true });
    const staging = `${webcTarget}.partial-${process.pid}`;
    writeFileSync(staging, bytes);
    renameSync(staging, webcTarget);
    log(`installed: ${webcTarget}`);
  }
  log('done');
}

main().catch((err) => {
  console.error(`[fetch-runtimes] failed: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
