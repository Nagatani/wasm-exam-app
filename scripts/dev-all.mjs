#!/usr/bin/env node
// One-command dev environment:
//   1. `docker compose up -d db judge` (docker-compose.yml). Idempotent: services
//      that are already running are left as they are. Then waits until
//      PostgreSQL (:5433) accepts connections and the judge answers /health.
//   2. The API server (`server/`, tsx watch on :4000) and the Vite dev server
//      (:5173) in this terminal, each line prefixed with its source.
// Ctrl+C stops server + Vite (and if either exits, the other is stopped too).
// The containers are left running — they may have been up before, and they
// restart quickly anyway; stop them with `docker compose stop db judge`.
// `--no-docker` skips step 1 (e.g. when using your own PostgreSQL / judge).
// No dependencies on purpose (same policy as server/: no extra npm packages).
import { spawn } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWindows = process.platform === 'win32';
const npm = isWindows ? 'npm.cmd' : 'npm';
const args = process.argv.slice(2);
const withDocker = !args.includes('--no-docker');

// Fixed by docker-compose.yml's port mappings (see server/.env.example).
const DB_PORT = 5433;
const JUDGE_HEALTH_URL = 'http://127.0.0.1:4001/health';
const READY_TIMEOUT_MS = 90_000;

const services = [
  { name: 'server', color: 36, args: ['--prefix', 'server', 'run', 'dev'] },
  { name: 'web   ', color: 35, args: ['run', 'dev'] },
];
const dockerLabel = { name: 'docker', color: 33 };

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const label = (s) => (useColor ? `\x1b[${s.color}m[${s.name}]\x1b[0m` : `[${s.name}]`);
const log = (msg) => process.stdout.write(`${label(dockerLabel)} ${msg}\n`);
const fail = (msg) => {
  process.stderr.write(`${label(dockerLabel)} ${msg}\n`);
  process.exit(1);
};

let shuttingDown = false;
let exitCode = 0;
const running = new Set();

function pipeLines(stream, out, prefix) {
  let buffer = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) out.write(`${prefix} ${line}\n`);
  });
  stream.on('end', () => {
    if (buffer) out.write(`${prefix} ${buffer}\n`);
  });
}

/** Runs a command to completion. `echo` streams its output with the docker prefix. */
function run(cmd, cmdArgs, { echo = false } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, cmdArgs, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    if (echo) {
      const prefix = label(dockerLabel);
      pipeLines(child.stdout, process.stdout, prefix);
      pipeLines(child.stderr, process.stderr, prefix);
    }
    child.on('error', (err) => resolve({ code: -1, stdout, stderr: err.message }));
    child.on('exit', (code) => resolve({ code: code ?? -1, stdout, stderr }));
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function canConnect(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(1000, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

async function judgeHealthy() {
  try {
    const res = await fetch(JUDGE_HEALTH_URL, { signal: AbortSignal.timeout(2000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function waitFor(name, check) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await check()) return;
    await sleep(500);
  }
  fail(`${name} が ${READY_TIMEOUT_MS / 1000} 秒以内に応答しませんでした（docker compose logs ${name} で確認してください）。`);
}

async function startContainers() {
  const info = await run('docker', ['info', '--format', '{{.ServerVersion}}']);
  if (info.code !== 0) {
    fail(
      'Docker に接続できません。Docker Desktop を起動してから再実行してください' +
        '（DB と judge を自分で用意している場合は `npm run dev:all -- --no-docker`）。',
    );
  }

  const config = await run('docker', ['compose', 'config', '--format', 'json']);
  if (config.code !== 0) fail(`docker compose config に失敗しました:\n${config.stderr.trim()}`);
  const project = JSON.parse(config.stdout).name;

  // docker-compose.prod.yml uses the same project name; bringing up the dev
  // judge would replace its judge (CLAUDE.md "Deployment topologies").
  // Look the prod-only `server` service up by label: `docker compose ps` only
  // lists services declared in docker-compose.yml, so it can't see it.
  const prod = await run('docker', [
    'ps', '-a', '-q',
    '--filter', `label=com.docker.compose.project=${project}`,
    '--filter', 'label=com.docker.compose.service=server',
  ]);
  if (prod.code !== 0) fail(`docker ps に失敗しました:\n${prod.stderr.trim()}`);
  if (prod.stdout.trim()) {
    fail(
      'このディレクトリでは運用構成B（docker-compose.prod.yml）のコンテナが存在します。' +
        '同じプロジェクトで開発用の構成を起動すると judge が置き換わるため、中止しました。',
    );
  }

  const ps = await run('docker', ['compose', 'ps', '-a', '--format', '{{.Service}}\t{{.State}}']);
  if (ps.code !== 0) fail(`docker compose ps に失敗しました:\n${ps.stderr.trim()}`);
  const states = new Map(
    ps.stdout
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split('\t')),
  );
  const alreadyUp = ['db', 'judge'].filter((s) => states.get(s) === 'running');
  if (alreadyUp.length === 2) {
    log('db と judge は起動済みです。');
  } else {
    if (alreadyUp.length) log(`${alreadyUp.join(', ')} は起動済みです。`);
    log('docker compose up -d db judge を実行します（judge の初回はイメージのビルドに数分かかります）…');
    const up = await run('docker', ['compose', 'up', '-d', 'db', 'judge'], { echo: true });
    if (up.code !== 0) fail('docker compose up に失敗しました。');
  }

  await waitFor('db', () => canConnect(DB_PORT));
  await waitFor('judge', judgeHealthy);
  log(`db (:${DB_PORT}) と judge (:4001) の準備ができました。`);
}

function stopAll(signal = 'SIGTERM') {
  for (const child of running) {
    try {
      // Each child leads its own process group (detached), so this reaches
      // npm and everything it started (tsx, vite, esbuild...).
      if (isWindows) child.kill(signal);
      else process.kill(-child.pid, signal);
    } catch {
      // already gone
    }
  }
}

function shutdown(code, signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  exitCode = code;
  if (running.size === 0) process.exit(code);
  stopAll(signal);
  // Escalate if something ignores the polite signal.
  setTimeout(() => stopAll('SIGKILL'), 5000).unref();
}

function startDevServers() {
  for (const service of services) {
    const prefix = label(service);
    const child = spawn(npm, service.args, {
      cwd: root,
      // Piped stdout isn't a TTY, so ask the tools to keep their colors. Only set
      // it when wanted: some libraries treat any FORCE_COLOR value as "on".
      env: useColor ? { ...process.env, FORCE_COLOR: '1' } : process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: !isWindows,
      shell: isWindows,
    });
    running.add(child);
    pipeLines(child.stdout, process.stdout, prefix);
    pipeLines(child.stderr, process.stderr, prefix);
    child.on('error', (err) => {
      process.stderr.write(`${prefix} 起動に失敗しました: ${err.message}\n`);
      running.delete(child);
      shutdown(1);
    });
    child.on('exit', (code, signal) => {
      running.delete(child);
      if (!shuttingDown) {
        process.stderr.write(
          `${prefix} 終了しました（${signal ?? `exit ${code}`}）。もう一方も停止します。\n`,
        );
        shutdown(code || 1);
      }
      if (running.size === 0) process.exit(exitCode);
    });
  }
}

process.on('SIGINT', () => shutdown(0, 'SIGINT'));
process.on('SIGTERM', () => shutdown(0, 'SIGTERM'));

if (withDocker) await startContainers();
if (!shuttingDown) startDevServers();
