import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { RuntimeHosting, RuntimeItem } from '../../../shared/apiTypes.js';
import { config } from '../config.ts';
import { clientDistPath } from './clientDist.ts';

// Self-hosted copies of the browser runtimes (Pyodide, Monaco, clang), kept by
// scripts/fetch-runtimes.mjs: downloaded at setup, then compared with their
// checksums at every start and every RUNTIMES_CHECK_INTERVAL_HOURS, when only
// what is missing or damaged is downloaded again. Their versions are fixed by
// the code (the browser must run what the judge runs), so new versions come
// with an upgrade of the app, never from here.
// Same depth-symmetric default as UPLOADS_DIR.
export const RUNTIMES_DIR = process.env.RUNTIMES_DIR
  ? path.resolve(process.env.RUNTIMES_DIR)
  : path.resolve(import.meta.dirname, '../../runtimes');

export const RUNTIMES_URL_PREFIX = '/runtimes';

const SCRIPT = path.resolve(import.meta.dirname, '../../../scripts/fetch-runtimes.mjs');
// ~135MB over a slow line.
const TIMEOUT_MS = 20 * 60_000;

/** Whether the frontend being served loads them from here (written by vite.config.ts). */
function usedByFrontend(): boolean {
  try {
    return JSON.parse(fs.readFileSync(path.join(clientDistPath(), 'runtimes.json'), 'utf8')).selfHosted === true;
  } catch {
    return false;
  }
}

let last: Pick<RuntimeHosting, 'checkedAt' | 'items' | 'error'> = { checkedAt: null, items: [], error: null };
let running: Promise<void> | null = null;

// In a process of its own: hashing and unpacking ~135MB must not hold up requests.
function runScript(args: string[]): Promise<void> {
  running ??= new Promise<void>((resolve) => {
    execFile(
      process.execPath,
      ['--use-env-proxy', SCRIPT, RUNTIMES_DIR, '--json', ...args],
      { timeout: TIMEOUT_MS, maxBuffer: 10 * 1024 * 1024 },
      (err, stdout, stderr) => {
        let items: RuntimeItem[] = [];
        try {
          items = JSON.parse(stdout) as RuntimeItem[];
        } catch {
          // It ended before reporting; `error` says so.
        }
        const error = items.length > 0 ? null : (stderr.trim().split('\n').at(-1) || err?.message || '確認できませんでした。');
        last = { checkedAt: new Date(), items: items.length > 0 ? items : last.items, error };
        running = null;
        resolve();
      },
    );
  });
  return running;
}

export async function getRuntimeHosting(): Promise<RuntimeHosting> {
  if (!last.checkedAt && !running) await runScript(['--check']);
  return {
    ...last,
    selfHosted: usedByFrontend(),
    running: running !== null,
    intervalHours: config.runtimesCheckIntervalHours(),
  };
}

/** Compare the files with their checksums and download what is missing or damaged. */
export async function refreshRuntimes(): Promise<void> {
  await runScript([]);
  const bad = last.items.filter((i) => i.state !== 'ok');
  if (last.error || bad.length > 0) {
    console.error(`runtimes: ${last.error ?? bad.map((i) => `${i.id} is ${i.state}${i.error ? ` (${i.error})` : ''}`).join(', ')}`);
  }
}

/** From index.ts only, so tests don't start it. */
export function startRuntimesCheck(): void {
  const hours = config.runtimesCheckIntervalHours();
  if (hours <= 0 || !usedByFrontend()) return;
  void refreshRuntimes();
  setInterval(() => void refreshRuntimes(), hours * 3_600_000).unref();
}
