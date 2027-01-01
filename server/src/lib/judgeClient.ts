import { JAVA_TIME_LIMIT_MS, RUN_TIME_LIMIT_MS } from '../../../judge/runner/shared/limits.js';
import type { ProducedFile, TaskFile } from '../../../shared/taskFiles.js';
import { config } from '../config.ts';

// HTTP client for the sandboxed `judge` container (docker-compose `judge`
// service). Only the server talks to it — never the browser — and it lives on
// loopback / an internal network. See judge/Judge.java for the protocol.
//
// There is exactly one judge: throughput scales with its CPUs
// (JUDGE_CPUS / JUDGE_MAX_CONCURRENT), which for a 100-student class is
// simpler and enough (docs/operations.md "採点の処理能力").

// The per-test limits come from judge/runner/shared/limits.js, the file the
// judge itself reads (plain ESM, see shared/README.md).
// What the judge itself may spend before and around the tests (judge/Judge.java;
// runtimeParity.test checks the values): up to 30s waiting for a run slot,
// then up to 25s compiling (Java / C) or a 95s start-up budget for the
// JS/TS/Python runner, plus slack. Shorter than that, the server would give up
// on a request the judge still completes (and retry it, doubling the work).
export const JUDGE_SLOT_WAIT_MS = 30_000;
export const JUDGE_COMPILE_TIMEOUT_MS = 25_000;
export const JUDGE_NODE_RUNNER_BASE_MS = 95_000;
// Programs killed from outside are run again, this many times per request.
export const JUDGE_MAX_KILLED_RERUNS = 2;
const SLACK_MS = 5_000;
const PER_TEST_OVERHEAD_MS = 2_000;

export function isJudgeConfigured(): boolean {
  return config.judgeUrl() !== '';
}

// Compute an HTTP request timeout that never cuts short a legitimate multi-test
// TLE (e.g. 5 × 15s Python = 75s) while honoring `minTimeoutMs` (default
// JUDGE_REQUEST_TIMEOUT_MS) as a floor.
export function computeJudgeTimeoutMs(
  req: Pick<JudgeRunRequest, 'language' | 'tests'>,
  minTimeoutMs = config.judgeRequestTimeoutMs(),
): number {
  const lang = req.language ?? 'JAVA';
  let testsBudgetMs: number;
  // The longest one test may take, for the reruns.
  let perTestMs = 0;
  if (lang === 'JAVA') {
    testsBudgetMs = req.tests.reduce((sum, t) => {
      const limit =
        Number.isFinite(t.timeLimitMs) && t.timeLimitMs > 0
          ? Math.min(JAVA_TIME_LIMIT_MS.max, t.timeLimitMs)
          : JAVA_TIME_LIMIT_MS.default;
      perTestMs = Math.max(perTestMs, limit + PER_TEST_OVERHEAD_MS);
      return sum + limit + PER_TEST_OVERHEAD_MS;
    }, 0);
  } else {
    testsBudgetMs = req.tests.length * (RUN_TIME_LIMIT_MS[lang] + PER_TEST_OVERHEAD_MS);
    if (req.tests.length > 0) perTestMs = RUN_TIME_LIMIT_MS[lang] + PER_TEST_OVERHEAD_MS;
  }
  testsBudgetMs += JUDGE_MAX_KILLED_RERUNS * perTestMs;
  const startupMs = lang === 'JAVA' || lang === 'C' ? JUDGE_COMPILE_TIMEOUT_MS : JUDGE_NODE_RUNNER_BASE_MS;
  return Math.max(minTimeoutMs, JUDGE_SLOT_WAIT_MS + startupMs + SLACK_MS + testsBudgetMs);
}

export interface JudgeTestSpec {
  id: string;
  stdin: string;
  timeLimitMs: number;
  memoryLimitMb: number;
  // C, Java, Python: written into the program's folder before the run, and read from it
  // afterwards (by name).
  files?: TaskFile[];
  collect?: string[];
}

export interface JudgeRunRequest {
  // Omitted = Java (the historical default). Since 2026-09-26 the judge also
  // runs C / JS / TS / Python with the browser's runtimes (judge/Judge.java).
  language?: 'JAVA' | 'C' | 'JS' | 'TS' | 'PYTHON';
  code: string;
  tests: JudgeTestSpec[];
}

export interface JudgeTestOutcome {
  id: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  oom: boolean;
  // Wall-clock run time; absent from a judge image built before 2026-09-26.
  timeMs?: number;
  // Killed from outside (most likely the container ran out of memory), also
  // when run again: the RE may not be the program's fault.
  killed?: boolean;
  // One for each name in `collect`.
  files?: ProducedFile[];
}

export interface JudgeRunResponse {
  compile: { ok: boolean; stderr: string };
  results: JudgeTestOutcome[];
}

export class JudgeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JudgeError';
  }
}

// The judge refused the request itself (too large, malformed): the same
// request gets the same answer however often it is sent.
export class JudgeRejectedError extends JudgeError {}

export async function runOnJudge(req: JudgeRunRequest): Promise<JudgeRunResponse> {
  const url = config.judgeUrl();
  if (!url) throw new JudgeError('judge_not_configured');
  let res: Response;
  try {
    res = await fetch(`${url}/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(req),
      signal: AbortSignal.timeout(computeJudgeTimeoutMs(req)),
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new JudgeError(`judge_unreachable: ${reason}`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const message = `judge_status_${res.status}: ${text.slice(0, 200)}`;
    throw res.status === 400 || res.status === 413 ? new JudgeRejectedError(message) : new JudgeError(message);
  }
  // A reply that isn't the judge's JSON (a proxy's error page, a truncated
  // body) is a judge failure like any other, not an unexpected 500.
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new JudgeError('judge_bad_response: not JSON');
  }
  const reply = body as Partial<JudgeRunResponse> | null;
  if (!reply || typeof reply.compile !== 'object' || !Array.isArray(reply.results)) {
    throw new JudgeError('judge_bad_response: missing compile/results');
  }
  return reply as JudgeRunResponse;
}

export type JudgeHealth = 'ok' | 'error' | 'disabled';

// Liveness of the judge's HTTP server (GET /health), 3s timeout.
export async function checkJudgeHealth(): Promise<JudgeHealth> {
  const url = config.judgeUrl();
  if (!url) return 'disabled';
  try {
    const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(3_000) });
    return res.ok ? 'ok' : 'error';
  } catch {
    return 'error';
  }
}
