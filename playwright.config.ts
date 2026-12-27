import os from 'node:os';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// Browser E2E tests (e2e/*.spec.ts): the real app — production frontend build
// served by the real server, on a throwaway `*_e2e_test` database — driven by
// Chromium. `npm run test:e2e`; needs the dev `db` container (host port 5433).
//
// The webServer command builds the server and a frontend bundle into
// .e2e-dist (never touching dist/), empties the E2E database, then runs the
// consolidated server on PORT, so page + API are same-origin like production.
const PORT = Number(process.env.E2E_PORT ?? 4173);
const DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? 'postgresql://wasm_exam:wasm_exam@localhost:5433/wasm_exam_e2e_test';
const DIST = path.resolve('.e2e-dist');
// The runtimes come from this server, as in operation: they are downloaded into
// server/runtimes once (E2E_RUNTIMES_DIR: another directory), and the public
// CDNs are unresolvable in Chromium — so the run proves the self-hosted copies
// are complete, and doesn't depend on a CDN. E2E_RUNTIMES=cdn uses the CDNs.
// E2E_PREBUILT=1: use the server/dist and .e2e-dist of an earlier run instead
// of building them, so parts of the suite can run at once — each with its own
// E2E_PORT and E2E_DATABASE_URL (docs/development.md).
const PREBUILT = process.env.E2E_PREBUILT === '1';
const SELF_HOSTED = process.env.E2E_RUNTIMES !== 'cdn';
const RUNTIMES_DIR = path.resolve(process.env.E2E_RUNTIMES_DIR ?? 'server/runtimes');
const CDN_HOSTS = ['cdn.jsdelivr.net', 'registry.wasmer.io', 'cdn.wasmer.io'];

export default defineConfig({
  testDir: 'e2e',
  testIgnore: ['**/screenshots/**'],
  // One shared database, and the specs build on each other's data.
  workers: 1,
  fullyParallel: false,
  // No retries: the specs run serially and seed a fresh database once in
  // beforeAll, so a retry would re-run the seeding against existing rows.
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    // A locator that never matches fails here, not at the whole test's timeout.
    actionTimeout: 20_000,
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        ...(SELF_HOSTED
          ? {
              launchOptions: {
                args: [`--host-resolver-rules=${CDN_HOSTS.map((h) => `MAP ${h} ~NOTFOUND`).join(', ')}`],
              },
            }
          : {}),
      },
    },
  ],
  webServer: {
    command: [
      ...(PREBUILT ? [] : ['npm --prefix server run build']),
      ...(PREBUILT || !SELF_HOSTED ? [] : [`npm run runtimes -- ${JSON.stringify(RUNTIMES_DIR)}`]),
      '(cd server && node scripts/e2e-prepare-db.ts)',
      // Quoted: the checkout path may contain spaces.
      ...(PREBUILT ? [] : [`npx vite build --outDir ${JSON.stringify(DIST)} --emptyOutDir`]),
      'node server/dist/index.js',
    ].join(' && '),
    url: `http://localhost:${PORT}/api/auth/signup-status`,
    reuseExistingServer: false,
    // The first run downloads the runtimes (~135MB).
    timeout: 600_000,
    stdout: 'pipe',
    env: {
      PORT: String(PORT),
      DATABASE_URL,
      CLIENT_DIST_PATH: DIST,
      // Same-origin build: API calls are relative (like .env.production).
      VITE_API_BASE_URL: '',
      // Exams are always graded on the judge: start it first (`docker
      // compose up -d judge`, or `npm run dev:all`). E2E_JUDGE_URL overrides
      // the default dev judge.
      JUDGE_URL: process.env.E2E_JUDGE_URL ?? 'http://localhost:4001',
      ALLOW_SIGNUP: 'true',
      SESSION_CLEANUP_INTERVAL_HOURS: '0',
      // The specs start a fresh server and check the auto-submit at time-up.
      SETTLE_HOLD_SECONDS: '0',
      // Run the real CSP (not report-only) so the specs prove the allow-list
      // is enough for Monaco / the JS runner / Pyodide; each spec also fails
      // on any securitypolicyviolation event (see e2e/exam-flow.spec.ts).
      CSP_MODE: 'enforce',
      UPLOADS_DIR: path.join(os.tmpdir(), 'wasm-exam-e2e-uploads'),
      VITE_RUNTIMES_BASE_URL: SELF_HOSTED ? '/runtimes' : '',
      RUNTIMES_DIR,
    },
  },
});
