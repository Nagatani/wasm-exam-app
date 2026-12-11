#!/usr/bin/env node
// `npm run deploy`: first install and every upgrade of deployment topology A
// (server on the host via `npm start`, judge from docker-compose.yml).
//   1. npm ci (root + server/) + prisma generate
//   2. npm run build:full (frontend with the tracked .env.production + server)
//   3. prisma migrate deploy (server/.env's DATABASE_URL)
//   4. docker compose up -d --build judge, then wait for its /health
// Starting / restarting the server itself is left to whatever keeps it
// running (pm2, systemd, ...) — printed at the end.
// Build before migrating: a failed build then leaves the database untouched.
// `--no-judge` skips step 4 (judge elsewhere, e.g. JUDGE_URLS).
// Topology B doesn't use this: its container migrates on start
// (server/scripts/docker-start.sh) and `npm run docker:prod` rebuilds it.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  assertDockerAvailable,
  assertNoProdTopology,
  judgeHealthy,
  root,
  waitUntil,
} from './lib/docker.mjs';

const isWindows = process.platform === 'win32';
const npm = isWindows ? 'npm.cmd' : 'npm';
const withJudge = !process.argv.slice(2).includes('--no-judge');

const fail = (msg) => {
  process.stderr.write(`\n[deploy] ${msg}\n`);
  process.exit(1);
};

function run(cmd, args) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: root, stdio: 'inherit', shell: isWindows });
    child.on('error', () => resolve(-1));
    child.on('exit', (code) => resolve(code ?? -1));
  });
}

const steps = [
  ['依存パッケージのインストール（ルート）', npm, ['ci']],
  ['依存パッケージのインストール（server/）', npm, ['--prefix', 'server', 'ci']],
  // Normally @prisma/client's postinstall does this, but npm versions that
  // require approving install scripts skip it; the server build needs it.
  ['Prisma Client の生成', npm, ['--prefix', 'server', 'run', 'prisma:generate']],
  ['フロントエンドとサーバーのビルド', npm, ['run', 'build:full']],
  ['DB マイグレーションの適用', npm, ['--prefix', 'server', 'run', 'prisma:deploy']],
];
if (withJudge) {
  steps.push(['judge のビルドと起動', 'docker', ['compose', 'up', '-d', '--build', 'judge']]);
}

// Preflight: fail before touching node_modules or the database.
if (!existsSync(path.join(root, 'server', '.env'))) {
  fail(
    'server/.env がありません。server/.env.example をコピーして、本番の DATABASE_URL・CORS_ORIGIN などを設定してください' +
      '（docs/operations.md「デプロイ手順（構成A）」）。',
  );
}
if (withJudge) {
  try {
    await assertDockerAvailable('judge を別の場所で動かしている場合は `npm run deploy -- --no-judge`');
    await assertNoProdTopology();
  } catch (err) {
    fail(err.message);
  }
}

for (const [i, [title, cmd, args]] of steps.entries()) {
  process.stdout.write(`\n[deploy] ${i + 1}/${steps.length} ${title}: ${cmd} ${args.join(' ')}\n`);
  if ((await run(cmd, args)) !== 0) fail(`「${title}」に失敗しました。上のエラーを確認してください。`);
}

if (withJudge) {
  process.stdout.write('\n[deploy] judge の応答を待っています…\n');
  if (!(await waitUntil(judgeHealthy, 90_000))) {
    fail('judge が 90 秒以内に応答しませんでした（docker compose logs judge で確認してください）。');
  }
}

process.stdout.write(
  '\n[deploy] 完了しました。サーバーを起動または再起動してください' +
    '（初回は npm start。常駐させている場合は pm2 restart / systemctl restart など）。\n',
);
