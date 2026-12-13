import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

// Separate throwaway database for the integration suite — never the dev DB.
// Defaults to a sibling database on the same docker-compose `db` service
// (host port 5433). Set on process.env here (the main vitest process) so
// test/integration/globalSetup.ts — which runs in this process, not in a
// test worker, and so doesn't see the project `env` below — reads the same
// value. globalSetup refuses any database whose name doesn't end in `_test`,
// creates it if missing, and applies every migration before the suite starts.
process.env.TEST_DATABASE_URL ??= 'postgresql://wasm_exam:wasm_exam@localhost:5433/wasm_exam_test';
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
// The `judge` project (real Java/C execution through the judge container)
// gets its own database so it can run alongside `integration`.
process.env.TEST_JUDGE_DATABASE_URL ??= TEST_DATABASE_URL.replace(/\/([^/?]+)_test(\?|$)/, '/$1_judge_test$2');
process.env.TEST_JUDGE_URL ??= 'http://localhost:4001';
// Image uploads written by the tests go to a temp dir, not server/uploads.
const TEST_UPLOADS_DIR = path.join(os.tmpdir(), 'wasm-exam-test-uploads');
// Self-hosted runtimes served at /runtimes: a temp dir the tests fill themselves.
const TEST_RUNTIMES_DIR = path.join(os.tmpdir(), 'wasm-exam-test-runtimes');
// A stub frontend build (index.html only, written by globalSetup.ts), so the
// SPA fallback is really there in the tests — with no dist/ built (CI's
// server job) a "never index.html" check would pass trivially.
const TEST_CLIENT_DIST = path.join(os.tmpdir(), 'wasm-exam-test-client-dist');
process.env.TEST_CLIENT_DIST ??= TEST_CLIENT_DIST;

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['test/**/*.test.ts'],
          exclude: ['test/integration/**', 'test/judge/**'],
          // Settings exported in the shell don't reach the unit tests.
          setupFiles: ['test/unitEnv.ts'],
        },
      },
      {
        test: {
          name: 'integration',
          include: ['test/integration/**/*.test.ts'],
          globalSetup: ['test/integration/globalSetup.ts'],
          // Every file truncates the same database — run them one at a time.
          fileParallelism: false,
          env: {
            DATABASE_URL: TEST_DATABASE_URL,
            // Replaced at startServer() by the in-process stand-in judge
            // (test/integration/fakeJudge.ts); real compile/run is the
            // `judge` project's job.
            JUDGE_URL: '',
            // Fast retries when a test takes the stand-in judge down.
            GRADING_RETRY_MS: '1000',
            NODE_ENV: 'test',
            UPLOADS_DIR: TEST_UPLOADS_DIR,
            RUNTIMES_DIR: TEST_RUNTIMES_DIR,
            CLIENT_DIST_PATH: TEST_CLIENT_DIST,
          },
        },
      },
      {
        test: {
          name: 'judge',
          include: ['test/judge/**/*.test.ts'],
          globalSetup: ['test/judge/globalSetup.ts'],
          fileParallelism: false,
          // javac/clang + JVM/Node/Pyodide start-up per submission; a TLE case
          // waits out its (browser-equal, 10–15s) time limit.
          testTimeout: 120_000,
          env: {
            DATABASE_URL: process.env.TEST_JUDGE_DATABASE_URL,
            JUDGE_URL: process.env.TEST_JUDGE_URL,
            // Server-side grading retries a failed judge call after this.
            GRADING_RETRY_MS: '1000',
            NODE_ENV: 'test',
            UPLOADS_DIR: TEST_UPLOADS_DIR,
          },
        },
      },
    ],
  },
});
