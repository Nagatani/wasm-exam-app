import { prisma } from './prisma.ts';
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
}

const CACHE_MS = 5_000;
let cached: { at: number; value: Promise<Health> } | null = null;

export async function checkDb(): Promise<'ok' | 'error'> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return 'ok';
  } catch {
    return 'error';
  }
}

async function probe(): Promise<Health> {
  const [db, judge] = await Promise.all([checkDb(), checkJudgeHealth()]);
  return { ok: db === 'ok' && judge === 'ok', db, judge };
}

export function getHealth(now = Date.now()): Promise<Health> {
  if (!cached || now - cached.at >= CACHE_MS) cached = { at: now, value: probe() };
  return cached.value;
}

// Tests: forget the cached probe.
export function clearHealthCache(): void {
  cached = null;
}
