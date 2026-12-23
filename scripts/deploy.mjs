#!/usr/bin/env node
// `npm run deploy`: first install and every upgrade of deployment topology A
// (server on the host via `npm start`, judge from docker-compose.yml).
//   1. npm ci (root + server/)
//   2. npm run build:full (frontend with the tracked .env.production + server)
//   3. the database migrations (npm --prefix server run db:migrate, server/.env's DATABASE_URL)
//   4. docker compose up -d --build judge, then wait for its /health
// Starting / restarting the server itself is left to whatever keeps it
// running (pm2, systemd, ...) — printed at the end.
// Build before migrating: a failed build then leaves the database untouched.
// An upgrade whose migrations change an existing database asks for a backup
// first (`--backed-up` answers yes, for scripts), and the deployed commit is
// recorded so an upgrade can be undone (docs/operations.md).
// `--no-judge` skips step 4 (the judge runs elsewhere).
// Topology B doesn't use this: its container migrates on start
// (server/scripts/docker-start.sh) and `npm run docker:prod` rebuilds it.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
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
const backedUp = process.argv.slice(2).includes('--backed-up');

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
  ['フロントエンドとサーバーのビルド', npm, ['run', 'build:full']],
  ['DB マイグレーションの適用', npm, ['--prefix', 'server', 'run', 'db:migrate']],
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

// The commit the last successful deploy put in place: what to go back to.
const recordFile = path.join(root, 'server', '.deployed-commit');
const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' }).stdout?.trim() ?? '';
const previous = existsSync(recordFile) ? readFileSync(recordFile, 'utf8').trim() : '';
if (previous) process.stdout.write(`[deploy] いま動いている版: ${previous}（切り戻すときに使います）\n`);

// Migrations only go forward: undoing one means restoring a backup.
async function confirmBackup() {
  const status = spawnSync(npm, ['--prefix', 'server', 'run', '--silent', 'db:status'], {
    cwd: root,
    encoding: 'utf8',
    shell: isWindows,
  });
  const lines = (status.stdout ?? '').split('\n');
  const pending = lines.filter((l) => l.startsWith('pending: '));
  // A new database has nothing to back up.
  if (pending.length === 0 || lines.includes('new database') || backedUp) return;
  const what = `DB を変更するマイグレーションが ${pending.length} 件あります（適用後に元へ戻すには、バックアップが必要です）。`;
  if (!process.stdin.isTTY) {
    fail(`${what}\nバックアップを取ってから、npm run deploy -- --backed-up で実行してください。`);
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`\n[deploy] ${what}\nバックアップは取りましたか？ 続ける場合は yes と入力してください: `);
  rl.close();
  if (answer.trim().toLowerCase() !== 'yes') {
    fail('中止しました（DB は変更していません）。npm --prefix server run backup でバックアップを取ってください。');
  }
}

for (const [i, [title, cmd, args]] of steps.entries()) {
  if (args.includes('db:migrate')) await confirmBackup();
  process.stdout.write(`\n[deploy] ${i + 1}/${steps.length} ${title}: ${cmd} ${args.join(' ')}\n`);
  if ((await run(cmd, args)) !== 0) fail(`「${title}」に失敗しました。上のエラーを確認してください。`);
}

if (withJudge) {
  process.stdout.write('\n[deploy] judge の応答を待っています…\n');
  if (!(await waitUntil(judgeHealthy, 90_000))) {
    fail('judge が 90 秒以内に応答しませんでした（docker compose logs judge で確認してください）。');
  }
}

const deployed = git('rev-parse', 'HEAD');
if (deployed) writeFileSync(recordFile, `${deployed}\n`);

process.stdout.write(
  '\n[deploy] 完了しました。サーバーを起動または再起動してください' +
    '（初回は npm start。常駐させている場合は pm2 restart / systemctl restart など）。\n',
);
