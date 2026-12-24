// Runs one of the server's test suites on Node's built-in test runner:
//
//   node test/run.ts unit|integration|judge [node --test options…] [files…]
//
// (npm test / test:integration / test:judge). Each suite gets its
// environment and options here, then `node --test` runs its files, each in
// its own process.
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

const [suite, ...extraArgs] = process.argv.slice(2);

// Separate throwaway databases for the suites that touch one — never the dev
// DB. Default: siblings on the docker-compose `db` service (host port 5433).
// The global setups refuse any database whose name doesn't end in `_test`,
// create it if missing and apply every migration first.
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://wasm_exam:wasm_exam@localhost:5433/wasm_exam_test';
// The judge suite gets its own database so it can run alongside integration.
const TEST_JUDGE_DATABASE_URL =
  process.env.TEST_JUDGE_DATABASE_URL ?? TEST_DATABASE_URL.replace(/\/([^/?]+)_test(\?|$)/, '/$1_judge_test$2');
const TEST_JUDGE_URL = process.env.TEST_JUDGE_URL ?? 'http://localhost:4001';
// Image uploads written by the tests go to a temp dir, not server/uploads.
const TEST_UPLOADS_DIR = path.join(os.tmpdir(), 'wasm-exam-test-uploads');
// Self-hosted runtimes served at /runtimes: a temp dir the tests fill themselves.
const TEST_RUNTIMES_DIR = path.join(os.tmpdir(), 'wasm-exam-test-runtimes');
// A stub frontend build (index.html only, written by the integration global
// setup), so the SPA fallback is really there in the tests — with no dist/
// built (CI's server job) a "never index.html" check would pass trivially.
const TEST_CLIENT_DIST = path.join(os.tmpdir(), 'wasm-exam-test-client-dist');

// Settings the unit tests assert the documented defaults of (2 judge slots,
// 4 grading workers, no judge URL, …): a shell that exports any of them must
// not leak in.
const UNIT_CLEARED_PREFIXES = ['JUDGE_', 'GRADING_', 'LOGIN_', 'SESSION_', 'CSP_', 'ALLOW_SIGNUP', 'TRUST_PROXY', 'RECORD_CLIENT_IP'];

interface Suite {
  files: string[];
  env: Record<string, string>;
  args: string[];
}

const SUITES: Record<string, Suite> = {
  unit: {
    files: ['test/*.test.ts'],
    env: {},
    // grading / sessionCache / attemptSettlement replace a module (the DB,
    // the judge client) with mock.module(), still behind a flag in Node 26.
    args: ['--experimental-test-module-mocks', '--test-timeout=30000'],
  },
  integration: {
    files: ['test/integration/*.test.ts'],
    env: {
      DATABASE_URL: TEST_DATABASE_URL,
      TEST_DATABASE_URL,
      // Replaced at startServer() by the in-process stand-in judge
      // (test/integration/fakeJudge.ts); real compile/run is the judge suite's job.
      JUDGE_URL: '',
      // Fast retries when a test takes the stand-in judge down.
      GRADING_RETRY_MS: '1000',
      NODE_ENV: 'test',
      UPLOADS_DIR: TEST_UPLOADS_DIR,
      RUNTIMES_DIR: TEST_RUNTIMES_DIR,
      CLIENT_DIST_PATH: TEST_CLIENT_DIST,
      TEST_CLIENT_DIST,
    },
    // Every file truncates the same database — one file at a time.
    args: ['--test-concurrency=1', '--test-global-setup=test/integration/globalSetup.ts', '--test-timeout=60000'],
  },
  judge: {
    files: ['test/judge/*.test.ts'],
    env: {
      DATABASE_URL: TEST_JUDGE_DATABASE_URL,
      TEST_JUDGE_DATABASE_URL,
      JUDGE_URL: TEST_JUDGE_URL,
      TEST_JUDGE_URL,
      GRADING_RETRY_MS: '1000',
      NODE_ENV: 'test',
      UPLOADS_DIR: TEST_UPLOADS_DIR,
    },
    // javac/clang + JVM/Node/Pyodide start-up per submission; a TLE case
    // waits out its (browser-equal, 10–15s) time limit.
    args: ['--test-concurrency=1', '--test-global-setup=test/judge/globalSetup.ts', '--test-timeout=120000'],
  },
};

const selected = SUITES[suite ?? ''];
if (!selected) {
  console.error(`usage: node test/run.ts ${Object.keys(SUITES).join('|')} [node --test options…] [files…]`);
  process.exit(2);
}

const env: NodeJS.ProcessEnv = { ...process.env, ...selected.env };
if (suite === 'unit') {
  for (const key of Object.keys(env)) {
    if (UNIT_CLEARED_PREFIXES.some((p) => key.startsWith(p))) delete env[key];
  }
}

// Files named on the command line replace the suite's default set.
const options = extraArgs.filter((a) => a.startsWith('-'));
const files = extraArgs.filter((a) => !a.startsWith('-'));

const result = spawnSync(process.execPath, ['--test', ...selected.args, ...options, ...(files.length ? files : selected.files)], {
  cwd: path.resolve(import.meta.dirname, '..'),
  env,
  stdio: 'inherit',
});
process.exit(result.status ?? 1);
