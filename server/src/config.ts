// Every environment-driven setting of the server, in one place.
//
// Each getter reads process.env when called (cheap), so tests can change a
// variable at runtime; a value that's present but invalid falls back to the
// default here and is reported by validateConfig(), which index.ts runs at
// startup so a typo stops the server instead of silently using the default.
// docs/operations.md has the user-facing table — keep the two in sync.

interface IntRule {
  min: number;
  max?: number;
}

function raw(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v === undefined || v === '' ? undefined : v;
}

function intProblem(name: string, rule: IntRule): string | null {
  const v = raw(name);
  if (v === undefined) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < rule.min || (rule.max !== undefined && n > rule.max)) {
    const range = rule.max === undefined ? `${rule.min} 以上` : `${rule.min}〜${rule.max}`;
    return `${name}=${v} は無効です（${range}の整数）`;
  }
  return null;
}

function int(name: string, fallback: number, rule: IntRule): number {
  if (intProblem(name, rule) !== null) return fallback;
  const v = raw(name);
  return v === undefined ? fallback : Number(v);
}

const INT_RULES: Record<string, IntRule> = {
  PORT: { min: 1, max: 65535 },
  DATABASE_POOL_SIZE: { min: 1, max: 100 },
  DATABASE_TIMEOUT_SECONDS: { min: 0, max: 3600 },
  JUDGE_CONCURRENCY: { min: 1, max: 64 },
  GRADING_CONCURRENCY: { min: 1, max: 256 },
  JUDGE_REQUEST_TIMEOUT_MS: { min: 1000 },
  JUDGE_INTERACTIVE_MAX_QUEUE: { min: 1 },
  JUDGE_INTERACTIVE_WAIT_TIMEOUT_MS: { min: 1000 },
  GRADING_RETRY_MS: { min: 1000 },
  GRADING_MAX_RETRIES: { min: 0 },
  GRADING_SWEEP_INTERVAL_SECONDS: { min: 0 },
  SETTLE_HOLD_SECONDS: { min: 0, max: 3600 },
  SESSION_CLEANUP_INTERVAL_HOURS: { min: 0 },
  // setInterval takes at most 2^31 ms (596 hours).
  RUNTIMES_CHECK_INTERVAL_HOURS: { min: 0, max: 500 },
  LOGIN_MAX_FAILURES: { min: 1 },
  LOGIN_MAX_FAILURES_PER_IP: { min: 1 },
  LOGIN_LOCKOUT_MINUTES: { min: 1 },
};

const i = (name: keyof typeof INT_RULES & string, fallback: number) =>
  int(name, fallback, INT_RULES[name]);

export const config = {
  port: () => i('PORT', 4000),
  // Connections the server's pool (lib/db.ts) keeps open at most.
  databasePoolSize: () => i('DATABASE_POOL_SIZE', 10),
  // Seconds a query of the server may take before it is canceled and the
  // request answers 503 (0 = no limit). Migrations have none.
  databaseTimeoutSeconds: () => i('DATABASE_TIMEOUT_SECONDS', 30),

  // ---- judge ---------------------------------------------------------------
  // Base URL of the judge container ('' = none: exams can't be graded, and
  // Java can't run; C/JS/TS/Python practice still works in the browser).
  judgeUrl: () => (raw('JUDGE_URL') ?? '').replace(/\/+$/, ''),
  // Judge jobs in flight at once. Keep equal to the judge's
  // JUDGE_MAX_CONCURRENT (docker-compose.prod.yml sets both from one value).
  judgeConcurrency: () => i('JUDGE_CONCURRENCY', 2),
  // Floor for the per-request timeout (judgeClient computes a larger one for
  // many / slow tests).
  judgeRequestTimeoutMs: () => i('JUDGE_REQUEST_TIMEOUT_MS', 60_000),
  judgeInteractiveMaxQueue: () => i('JUDGE_INTERACTIVE_MAX_QUEUE', 30),
  judgeInteractiveWaitTimeoutMs: () => i('JUDGE_INTERACTIVE_WAIT_TIMEOUT_MS', 25_000),

  // ---- grading ---------------------------------------------------------------
  // Attempts graded at once: twice the judge slots, so the slots stay busy
  // while an attempt is between tasks (DB writes).
  gradingConcurrency: () => i('GRADING_CONCURRENCY', 2 * config.judgeConcurrency()),
  gradingRetryMs: () => i('GRADING_RETRY_MS', 5_000),
  gradingMaxRetries: () => i('GRADING_MAX_RETRIES', 8),
  // Grading sweeper (lib/gradingSweeper.ts): re-queues stalled GRADING
  // attempts and finalizes expired ones. 0 = off.
  gradingSweepIntervalSeconds: () => i('GRADING_SWEEP_INTERVAL_SECONDS', 60),
  // How long after a start expired attempts wait before being finalized, for
  // a teacher to extend them after an outage (lib/attempts.ts). 0 = off.
  settleHoldSeconds: () => i('SETTLE_HOLD_SECONDS', 300),

  // The self-hosted browser runtimes are compared with their checksums (lib/runtimes.ts). 0 = off.
  runtimesCheckIntervalHours: () => i('RUNTIMES_CHECK_INTERVAL_HOURS', 24),

  // ---- sessions & login ---------------------------------------------------------
  sessionCleanupIntervalHours: () => i('SESSION_CLEANUP_INTERVAL_HOURS', 6),
  loginMaxFailures: () => i('LOGIN_MAX_FAILURES', 10),
  loginMaxFailuresPerIp: () => i('LOGIN_MAX_FAILURES_PER_IP', 300),
  loginLockoutMinutes: () => i('LOGIN_LOCKOUT_MINUTES', 15),
  allowSignup: () => (raw('ALLOW_SIGNUP') ?? 'true').toLowerCase() !== 'false',
  // Reverse-proxy hops in front of the server whose X-Forwarded-For is
  // trusted for the client IP (lib/web.ts clientIp): 0 = none (the socket's
  // address), `true` = every hop. The login rate limit keys on that IP.
  trustProxy: () => trustProxyHops() ?? 0,

  // 受験した端末 with the client's address. false where the server can't see
  // it: Docker Desktop shows one address for everyone (scripts/lan.sh).
  recordClientIp: () => (raw('RECORD_CLIENT_IP') ?? 'true').toLowerCase() !== 'false',

  // ---- exports ---------------------------------------------------------------
  // Time zone of the dates in the results CSV (the pages use the browser's).
  displayTimeZone: () => {
    const v = raw('DISPLAY_TIME_ZONE');
    return v !== undefined && isTimeZone(v) ? v : 'Asia/Tokyo';
  },
};

function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

function trustProxyHops(): number | null {
  const v = raw('TRUST_PROXY')?.toLowerCase();
  if (v === undefined || v === 'false') return 0;
  if (v === 'true') return Infinity;
  return /^\d+$/.test(v) ? Number(v) : null;
}

/** Problems with the current environment, as messages for the operator. */
export function validateConfig(): string[] {
  const problems: string[] = [];
  for (const [name, rule] of Object.entries(INT_RULES)) {
    const p = intProblem(name, rule);
    if (p) problems.push(p);
  }
  const judgeUrl = config.judgeUrl();
  if (judgeUrl && !/^https?:\/\/[^/]+/.test(judgeUrl)) {
    problems.push(`JUDGE_URL=${judgeUrl} は http:// または https:// で始まる URL にしてください`);
  }
  if (trustProxyHops() === null) {
    problems.push(`TRUST_PROXY=${raw('TRUST_PROXY')} は無効です（プロキシの段数の整数、または true / false）`);
  }
  const timeZone = raw('DISPLAY_TIME_ZONE');
  if (timeZone !== undefined && !isTimeZone(timeZone)) {
    problems.push(`DISPLAY_TIME_ZONE=${timeZone} は無効です（Asia/Tokyo のようなタイムゾーン名）`);
  }
  if (raw('JUDGE_URLS')) {
    problems.push('JUDGE_URLS は廃止しました。judge は1台（JUDGE_URL）にし、処理能力は JUDGE_CPUS で調整してください');
  }
  return problems;
}

/** One-line summary of the tuning knobs, logged at startup. */
export function describeConfig(): string {
  return [
    `judge=${config.judgeUrl() || '(なし)'}`,
    `judgeConcurrency=${config.judgeConcurrency()}`,
    `gradingConcurrency=${config.gradingConcurrency()}`,
    `gradingSweep=${config.gradingSweepIntervalSeconds()}s`,
  ].join(' ');
}
