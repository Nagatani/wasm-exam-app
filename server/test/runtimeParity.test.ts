import { readFileSync } from 'node:fs';
import {
  JUDGE_COMPILE_TIMEOUT_MS,
  JUDGE_MAX_KILLED_RERUNS,
  JUDGE_NODE_RUNNER_BASE_MS,
  JUDGE_SLOT_WAIT_MS,
} from '../src/lib/judgeClient.ts';
import { OUTPUT_LIMIT_BYTES, OUTPUT_TRUNCATED_MARKER } from '../../judge/runner/shared/output.js';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { expect } from './expect.ts';
import {
  JAVA_MEMORY_LIMIT_MB,
  MAX_CODE_BYTES,
  MAX_JUDGE_REQUEST_BYTES,
  JAVA_TIME_LIMIT_MS,
  PYODIDE_VERSION,
  RUN_TIME_LIMIT_MS,
} from '../../judge/runner/shared/limits.js';

// The judge grades with the same runtimes the browser previews with (see
// judge/runner/shared/README.md). Versions installed separately on each side
// must stay identical, or a program could behave differently in the preview
// than in the grading.
const root = resolve(import.meta.dirname, '../..');
const read = (path: string) => readFileSync(resolve(root, path), 'utf8');
const json = (path: string) => JSON.parse(read(path));

describe('browser ↔ judge runtime parity', () => {
  it('sucrase (TS type-stripping) is the same exact version', () => {
    const browser = json('package-lock.json').packages['node_modules/sucrase'].version;
    const judge = json('judge/runner/package-lock.json').packages['node_modules/sucrase'].version;
    expect(judge).toBe(browser);
    expect(json('judge/runner/package.json').dependencies.sucrase).toBe(browser);
  });

  it('Pyodide: the judge bundles the version the browser loads from the CDN', () => {
    expect(json('judge/runner/package.json').dependencies.pyodide).toBe(PYODIDE_VERSION);
    expect(json('judge/runner/package-lock.json').packages['node_modules/pyodide'].version).toBe(PYODIDE_VERSION);
    // The browser derives its CDN / self-hosted URL from the same constant, and
    // scripts/fetch-runtimes.mjs downloads that same npm package.
    expect(read('src/runner/runtimeSources.ts')).toContain('/pyodide/v${PYODIDE_VERSION}/full/');
    expect(read('src/runner/runtimeVersions.js')).toContain('pyodide/${PYODIDE_VERSION}/');
    expect(read('scripts/fetch-runtimes.mjs')).toContain('`pyodide@${PYODIDE_VERSION}`');
  });

  it('both sides take their limits and shared code from judge/runner/shared', () => {
    expect(RUN_TIME_LIMIT_MS).toEqual({ C: 10_000, JS: 10_000, TS: 10_000, PYTHON: 15_000 });
    expect(read('src/runner/cRunner.ts')).toContain("from '../../judge/runner/shared/limits.js'");
    expect(read('src/runner/js.worker.ts')).toContain("from '../../judge/runner/shared/jsHarness.js'");
    expect(read('src/runner/py.worker.ts')).toContain("from '../../judge/runner/shared/pyodideProgram.js'");
    expect(read('judge/runner/run.mjs')).toContain("from './shared/jsPrepare.js'");
    expect(read('judge/runner/pyWorker.mjs')).toContain("from './shared/pyodideProgram.js'");
  });

  it('development, CI and the images run the same Node release', () => {
    const version = read('.node-version').trim();
    for (const file of ['server/Dockerfile', 'judge/Dockerfile']) {
      const used = [...read(file).matchAll(/^FROM node:([\d.]+)/gm)].map((m) => m[1]);
      expect(used.length).toBeGreaterThan(0);
      expect([...new Set(used)]).toEqual([version]);
    }
  });

  // The column defaults are checked against these by test/integration/schema.test.ts.
  it("Java's per-test limits: each default lies within its range", () => {
    for (const r of [JAVA_TIME_LIMIT_MS, JAVA_MEMORY_LIMIT_MB]) {
      expect(r.min).toBeLessThanOrEqual(r.default);
      expect(r.default).toBeLessThanOrEqual(r.max);
    }
  });

  it('the app server’s judge request budget matches the judge’s own timeouts', () => {
    const java = read('judge/Judge.java');
    const ms = (n: number) => n.toLocaleString('en-US').replace(/,/g, '_');
    expect(java).toContain(`COMPILE_TIMEOUT_MS = ${ms(JUDGE_COMPILE_TIMEOUT_MS)};`);
    expect(java).toContain(`NODE_RUNNER_BASE_TIMEOUT_MS = ${ms(JUDGE_NODE_RUNNER_BASE_MS)};`);
    expect(java).toContain(`MAX_KILLED_RERUNS = ${JUDGE_MAX_KILLED_RERUNS};`);
    expect(java).toContain(`RUN_SLOTS.tryAcquire(${JUDGE_SLOT_WAIT_MS / 1000}, TimeUnit.SECONDS)`);
  });

  it('the judge cuts output at the shared limit with the shared marker', () => {
    const java = read('judge/Judge.java');
    const grouped = (n: number) => n.toLocaleString('en-US').replace(/,/g, '_');
    expect(java).toContain(`MAX_CODE_BYTES = ${grouped(MAX_CODE_BYTES)};`);
    expect(java).toContain(`MAX_REQUEST_BYTES = ${grouped(MAX_JUDGE_REQUEST_BYTES)};`);
    expect(java).toContain(`MAX_STREAM_BYTES = ${OUTPUT_LIMIT_BYTES / 1024} * 1024;`);
    expect(java).toContain(`TRUNCATED_MARKER = ${JSON.stringify(OUTPUT_TRUNCATED_MARKER)};`);
    expect(read('judge/runner/run.mjs')).toContain("from './shared/output.js'");
    expect(read('src/runner/clientRunner.ts')).toContain("from '../../judge/runner/shared/output.js'");
  });

  it('the judge\'s JDK and the browser\'s Demitasse run with the same default locale', () => {
    const browser = read('src/runner/javaResult.ts').match(/JAVA_LOCALE = '(\w+)-(\w+)'/);
    expect(browser).not.toBeNull();
    const java = read('judge/Judge.java');
    expect(java).toContain(`"-Duser.language=${browser![1]}",`);
    expect(java).toContain(`"-Duser.country=${browser![2]}",`);
    // JS / TS / Python take theirs from the environment: a student's PC.
    expect(java).toContain('"-Duser.timezone=Asia/Tokyo",');
    expect(java).toContain('put("TZ", "Asia/Tokyo")');
    expect(java).toContain(`put("LANG", "${browser![1]}_${browser![2]}.UTF-8")`);
  });

  it('Python starts with the same environment in the browser, on the judge and in its snapshot', () => {
    for (const file of ['src/runner/py.worker.ts', 'judge/runner/pyWorker.mjs', 'judge/runner/makeSnapshot.mjs']) {
      expect(read(file)).toContain('env: { ...PYTHON_ENV }');
    }
  });

  it('the app server and the editor read limits from judge/runner/shared, not a copy', () => {
    expect(read('server/src/lib/judgeClient.ts')).toContain("from '../../../judge/runner/shared/limits.js'");
    expect(read('src/components/TestCaseRow.tsx')).toContain("from '../../judge/runner/shared/limits.js'");
    expect(read('judge/Judge.java')).toContain('m.JAVA_TIME_LIMIT_MS');
  });
});
