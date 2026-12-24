#!/usr/bin/env node
// 全検査の一括実行: lint, builds and every test suite, with whatever doesn't
// depend on each other side by side. No dependencies.
//
//   npm run check               everything (needs the db and judge containers)
//   npm run check -- --quick    only what needs neither
//
// Each step's output goes to .check-logs/<step>.log; a failed step's end is
// printed. Exits 1 if any step failed.
import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { capture, judgeHealthy, root } from './lib/docker.mjs';

const quick = process.argv.includes('--quick');
const logs = path.join(root, '.check-logs');
mkdirSync(logs, { recursive: true });
const failed = [];

function step(name, command, env = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    const file = path.join(logs, `${name}.log`);
    const log = createWriteStream(file);
    const child = spawn(command, { cwd: root, shell: true, env: { ...process.env, ...env } });
    child.stdout.pipe(log, { end: false });
    child.stderr.pipe(log, { end: false });
    child.on('close', (code) => {
      log.end(() => {
        const seconds = Math.round((Date.now() - started) / 1000);
        console.log(`  ${code === 0 ? '✓' : '✗'} ${name}（${seconds}秒）`);
        if (code !== 0) {
          failed.push(name);
          console.log(readFileSync(file, 'utf8').trimEnd().split('\n').slice(-40).join('\n'));
          console.log(`    全文: ${path.relative(root, file)}`);
        }
        resolve(code === 0);
      });
    });
  });
}

async function phase(title, steps) {
  console.log(title);
  const results = await Promise.all(steps.map((s) => step(...s)));
  return results.every(Boolean);
}

// Each browser group has its own server and database. exam-access, exam-flow
// and navigation share data and run in this order; the other spec files are
// dealt out, so a new one is never forgotten.
function browserGroups() {
  const shared = ['exam-access', 'exam-flow', 'navigation'];
  const others = readdirSync(path.join(root, 'e2e'))
    .filter((f) => f.endsWith('.spec.ts'))
    .map((f) => f.replace('.spec.ts', ''))
    .filter((f) => !shared.includes(f));
  // Three more groups: the long specs apart, the rest dealt out in turn.
  const long = ['server-grading', 'zz-pages', 'zy-lecture-flow'].filter((f) => others.includes(f));
  const rest = others.filter((f) => !long.includes(f));
  const groups = [0, 1, 2].map((n) => [...rest.filter((_, i) => i % 3 === n), ...long.filter((_, i) => i % 3 === n)]);
  return [shared, ...groups];
}

const integrationHalves = () => {
  const files = readdirSync(path.join(root, 'server/test/integration')).filter((f) => f.endsWith('.test.ts'));
  return [0, 1].map((n) => files.filter((_, i) => i % 2 === n).map((f) => `test/integration/${f}`));
};

if (!quick) {
  const db = await capture('docker', ['compose', 'ps', '--status', 'running', '--services']);
  if (!db.stdout.split('\n').includes('db') || !(await judgeHealthy())) {
    console.error('db と judge のコンテナが必要です。docker compose up -d --build db judge を実行してください（使わない検査だけなら -- --quick）。');
    process.exit(1);
  }
}

let ok = await phase('静的な検査と単体テスト', [
  ['lint', 'npm run lint'],
  ['frontend-build', 'npm run build -- --outDir .check-dist --emptyOutDir'],
  ['frontend-unit', 'npm run test:frontend'],
  ['server-typecheck', 'npm --prefix server run typecheck:test'],
  ['server-unit', 'npm --prefix server test'],
]);

if (ok && !quick) {
  ok = await phase('ブラウザの検査の準備', [
    ['server-build', 'npm --prefix server run build'],
    ['e2e-build', 'npx vite build --outDir .e2e-dist --emptyOutDir', { VITE_API_BASE_URL: '' }],
  ]);
  if (ok) {
    await phase('結合テストとブラウザの検査', [
      // Each suite has its own database; the integration tests don't use the judge.
      ...integrationHalves().map((files, i) => [
        `server-integration-${i + 1}`,
        `npm --prefix server run test:integration -- ${files.join(' ')}`,
        { TEST_DATABASE_URL: `postgresql://wasm_exam:wasm_exam@localhost:5433/wasm_exam_check${i + 1}_test` },
      ]),
      ['server-judge', 'npm run test:judge'],
      ...browserGroups().map((group, i) => [
        `e2e-${i + 1}`,
        `npx playwright test --output=test-results/check-${i + 1} ${group.map((f) => `e2e/${f}.spec.ts`).join(' ')}`,
        {
          E2E_PREBUILT: '1',
          E2E_PORT: String(4181 + i),
          E2E_DATABASE_URL: `postgresql://wasm_exam:wasm_exam@localhost:5433/wasm_exam_e2e${i + 1}_test`,
        },
      ]),
    ]);
  }
}

console.log(failed.length === 0 ? '\nすべて成功しました。' : `\n失敗: ${failed.join('、')}`);
process.exit(failed.length === 0 ? 0 : 1);
