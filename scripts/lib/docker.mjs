// Docker helpers shared by scripts/dev-all.mjs and scripts/deploy.mjs.
// No dependencies on purpose (same policy as server/: no extra npm packages).
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Runs a command to completion and captures its output (never rejects). */
export function capture(cmd, args) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (err) => resolve({ code: -1, stdout, stderr: err.message }));
    child.on('exit', (code) => resolve({ code: code ?? -1, stdout, stderr }));
  });
}

/** Throws a user-facing (Japanese) message unless the Docker daemon answers. */
export async function assertDockerAvailable(skipHint) {
  const info = await capture('docker', ['info', '--format', '{{.ServerVersion}}']);
  if (info.code !== 0) {
    throw new Error(
      `Docker に接続できません。Docker を起動してから再実行してください${skipHint ? `（${skipHint}）` : ''}。`,
    );
  }
}

/**
 * Throws if docker-compose.prod.yml's `server` container exists in this
 * directory's compose project. Both compose files share the project name, so
 * bringing up docker-compose.yml's judge would replace the prod one (CLAUDE.md
 * "Deployment topologies"). Looked up by label: `docker compose ps` only lists
 * services declared in docker-compose.yml, so it can't see `server`.
 */
export async function assertNoProdTopology() {
  const config = await capture('docker', ['compose', 'config', '--format', 'json']);
  if (config.code !== 0) throw new Error(`docker compose config に失敗しました:\n${config.stderr.trim()}`);
  const project = JSON.parse(config.stdout).name;
  const prod = await capture('docker', [
    'ps', '-a', '-q',
    '--filter', `label=com.docker.compose.project=${project}`,
    '--filter', 'label=com.docker.compose.service=server',
  ]);
  if (prod.code !== 0) throw new Error(`docker ps に失敗しました:\n${prod.stderr.trim()}`);
  if (prod.stdout.trim()) {
    throw new Error(
      'このディレクトリでは運用構成B（docker-compose.prod.yml）のコンテナが存在します。' +
        'docker-compose.yml の judge を起動すると置き換わってしまうため、中止しました。',
    );
  }
}

/** Polls `check` every 500ms until it returns true; false after `timeoutMs`. */
export async function waitUntil(check, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

export const JUDGE_HEALTH_URL = 'http://127.0.0.1:4001/health';

export async function judgeHealthy() {
  try {
    const res = await fetch(JUDGE_HEALTH_URL, { signal: AbortSignal.timeout(2000) });
    return res.ok;
  } catch {
    return false;
  }
}
