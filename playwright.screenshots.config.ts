import os from 'node:os';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// Automated documentation screenshot generator (`npm run docs:screenshots`).
// Runs the real production bundle + the consolidated server against the throwaway
// `wasm_exam_e2e_test` database, seeds realistic Japanese demo data, and
// captures up-to-date UI screenshots into `docs/images/`.
//
// Requires the dev PostgreSQL container and the judge (`docker compose up -d
// db judge`): the seeded exam submissions are graded on the judge.
// DOCS_SCREENSHOTS_JUDGE_URL overrides the default dev judge.
const PORT = Number(process.env.DOCS_SCREENSHOTS_PORT ?? 4174);
const DATABASE_URL =
  process.env.E2E_DATABASE_URL ??
  'postgresql://wasm_exam:wasm_exam@localhost:5433/wasm_exam_e2e_test';
const DIST = path.resolve('.e2e-dist');

export default defineConfig({
  testDir: 'e2e/screenshots',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    // Light theme is default and prints/reads cleanly in Markdown docs.
    colorScheme: 'light',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } }],
  webServer: {
    command: [
      'npm --prefix server run build',
      'npm run runtimes',
      '(cd server && node scripts/e2e-prepare-db.ts)',
      `npx vite build --outDir ${DIST} --emptyOutDir`,
      'node server/dist/index.js',
    ].join(' && '),
    url: `http://localhost:${PORT}/api/auth/signup-status`,
    reuseExistingServer: false,
    timeout: 600_000,
    stdout: 'pipe',
    env: {
      PORT: String(PORT),
      DATABASE_URL,
      CLIENT_DIST_PATH: DIST,
      VITE_API_BASE_URL: '',
      JUDGE_URL: process.env.DOCS_SCREENSHOTS_JUDGE_URL ?? process.env.E2E_JUDGE_URL ?? 'http://localhost:4001',
      ALLOW_SIGNUP: 'true',
      SESSION_CLEANUP_INTERVAL_HOURS: '0',
      CSP_MODE: 'enforce',
      UPLOADS_DIR: path.join(os.tmpdir(), 'wasm-exam-docs-uploads'),
    },
  },
});
