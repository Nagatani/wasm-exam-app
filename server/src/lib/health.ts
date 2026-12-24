import { sql } from './db.ts';
import { getGradingBacklog } from './gradingBacklog.ts';
import { checkJudgeHealth, type JudgeHealth } from './judgeClient.ts';

// Backing-service health for GET /api/health (public: Docker healthcheck,
// uptime monitors, `npm run smoke`) and the admin dashboard. Carries no
// personal data. Cached briefly so a monitor polling it — or someone
// hammering the public endpoint — costs at most one `SELECT 1` and one judge
// ping per CACHE_MS.

export interface Health {
  // Everything an exam needs is up: DB, and the judge that grades it.
  ok: boolean;
  db: 'ok' | 'error';
  judge: JudgeHealth;
  // 'delayed': an exam attempt has been waiting too long to be graded. Not
  // part of `ok`: everything may be up again by now, and one attempt that
  // can't be graded must not look like an outage.
  grading: 'ok' | 'delayed' | 'unknown';
  // The database's clock minus this server's; null when it didn't answer.
  dbClockOffsetMs: number | null;
}

const CACHE_MS = 5_000;
// A database that answers nothing must not hold the answer back.
const DB_TIMEOUT_MS = 3_000;
let cached: { at: number; value: Promise<Health> } | null = null;

async function withinDbTimeout<T>(query: Promise<T>, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), DB_TIMEOUT_MS);
  });
  try {
    return await Promise.race([query.catch(() => fallback), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export function checkDb(): Promise<'ok' | 'error'> {
  return withinDbTimeout<'ok' | 'error'>(
    sql`SELECT 1`.then(() => 'ok'),
    'error',
  );
}

function checkDbClock(): Promise<number | null> {
  const before = Date.now();
  return withinDbTimeout<number | null>(
    sql<{ ms: number }[]>`SELECT (extract(epoch FROM clock_timestamp()) * 1000)::float8 AS ms`.then(([row]) =>
      Math.round(row!.ms - (before + Date.now()) / 2),
    ),
    null,
  );
}

function checkGrading(): Promise<Health['grading']> {
  return withinDbTimeout<Health['grading']>(
    getGradingBacklog().then((b) => (b.delayed ? 'delayed' : 'ok')),
    'unknown',
  );
}

async function probe(): Promise<Health> {
  const [db, judge, grading, dbClockOffsetMs] = await Promise.all([
    checkDb(),
    checkJudgeHealth(),
    checkGrading(),
    checkDbClock(),
  ]);
  return { ok: db === 'ok' && judge === 'ok', db, judge, grading, dbClockOffsetMs };
}

export function getHealth(now = Date.now()): Promise<Health> {
  if (!cached || now - cached.at >= CACHE_MS) cached = { at: now, value: probe() };
  return cached.value;
}

// Tests: forget the cached probe.
export function clearHealthCache(): void {
  cached = null;
}
