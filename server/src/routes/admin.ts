import { z } from '../lib/schema.ts';
import { sql } from '../lib/db.ts';
import type { User } from '../lib/dbTypes.ts';
import { findUserByStudentNumber, toPublicUser } from '../lib/users.ts';
import { requireAuth, requireRole } from '../middleware/auth.ts';
import { getHealth } from '../lib/health.ts';
import { runSelfTest } from '../lib/selfTest.ts';
import { getExecutionQueueStats } from '../lib/executionQueue.ts';
import { getGradingQueueStats, retryGradingNow } from '../lib/grading.ts';
import { getGradingBacklog, listWaitingAttempts } from '../lib/gradingBacklog.ts';
import { isJudgeConfigured } from '../lib/judgeClient.ts';
import { clearIpRateLimit } from '../lib/loginRateLimit.ts';
import { invalidateSessionCacheForUser } from '../lib/session.ts';
import { createRouter, HttpError } from '../lib/http.ts';

export const adminRouter = createRouter();

// Quick liveness and operational metrics of the backing services, for the
// teacher admin dashboard.
adminRouter.get('/service-health', requireAuth, requireRole('TEACHER'), async (_req, res) => {
  const { db, judge } = await getHealth();
  const [backlog, waitingAttempts] =
    db === 'ok' ? await Promise.all([getGradingBacklog(), listWaitingAttempts()]) : [null, []];
  res.json({
    db,
    judge,
    metrics: {
      execution: getExecutionQueueStats(),
      grading: getGradingQueueStats(),
    },
    backlog,
    waitingAttempts,
  });
});

// 今すぐ採点し直す: every attempt still waiting to be graded, without waiting
// for the next retry or the sweeper.
adminRouter.post('/grading/retry', requireAuth, requireRole('TEACHER'), async (_req, res) => {
  if (!isJudgeConfigured()) throw new HttpError(409, 'judge（採点サーバー）が設定されていないため、採点できません。');
  res.status(202).json({ queued: await retryGradingNow() });
});

// 採点環境の自己診断: a known-good program in every language through the
// judge and judgeSubmission() (lib/selfTest.ts). A few seconds; 授業前の確認用.
adminRouter.post('/self-test', requireAuth, requireRole('TEACHER'), async (req, res) => {
  res.json(await runSelfTest(req.user!.id));
});

const promoteSchema = z.object({
  targetStudentNumber: z.string().min(1),
});

// Only an existing teacher can promote another account to teacher — this is
// the sole path by which a user's role can change after signup.
adminRouter.post(
  '/promote-to-teacher',
  requireAuth,
  requireRole('TEACHER'),
  async (req, res) => {
    const parsed = promoteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'targetStudentNumber は必須です。' });
      return;
    }

    const target = await findUserByStudentNumber(parsed.data.targetStudentNumber);
    if (!target) {
      res.status(404).json({ error: '対象の学籍番号が見つかりません。' });
      return;
    }

    const [updated] = await sql<User[]>`UPDATE users SET role = 'TEACHER' WHERE id = ${target.id} RETURNING *`;
    invalidateSessionCacheForUser(target.id);

    res.json({ user: toPublicUser(updated) });
  },
);

// Administrators (users.isAdmin) may edit every exam (lib/examAccess.ts).
// Every teacher sees who they are; only an administrator changes the flag,
// and the last one can't step down (someone must be able to reach every
// exam).
adminRouter.get('/teachers', requireAuth, requireRole('TEACHER'), async (_req, res) => {
  const teachers = await sql`
    SELECT id, "studentNumber", "displayName", "isAdmin" FROM users WHERE role = 'TEACHER' ORDER BY "studentNumber"`;
  res.json({ teachers });
});

const setAdminSchema = z.object({
  targetStudentNumber: z.string().trim().min(1),
  isAdmin: z.boolean(),
});

adminRouter.post('/set-admin', requireAuth, requireRole('TEACHER'), async (req, res) => {
  if (!req.user!.isAdmin) {
    res.status(403).json({ error: '管理者を変更できるのは管理者だけです。' });
    return;
  }
  const parsed = setAdminSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'targetStudentNumber と isAdmin は必須です。' });
    return;
  }
  const target = await findUserByStudentNumber(parsed.data.targetStudentNumber);
  if (!target || target.role !== 'TEACHER') {
    res.status(404).json({ error: 'その学籍番号の教員が見つかりません。' });
    return;
  }
  const updated = await sql.begin(async (tx) => {
    if (!parsed.data.isAdmin && target.isAdmin) {
      const [{ admins }] = await tx<{ admins: number }[]>`
        SELECT count(*)::int AS admins FROM users WHERE role = 'TEACHER' AND "isAdmin"`;
      if (admins <= 1) return null;
    }
    const [row] = await tx<User[]>`UPDATE users SET "isAdmin" = ${parsed.data.isAdmin} WHERE id = ${target.id} RETURNING *`;
    return row;
  });
  if (!updated) {
    res.status(409).json({ error: '管理者が誰もいなくなるため、最後の管理者は外せません。' });
    return;
  }
  invalidateSessionCacheForUser(target.id);
  res.json({ user: toPublicUser(updated) });
});

const clearIpLockoutSchema = z.object({
  ip: z.string().trim().min(1).optional(),
});

// Teacher escape hatch when a shared classroom NAT IP trips the per-IP login
// rate limit. Omit `ip` to clear all IP lockout entries.
adminRouter.post(
  '/clear-ip-lockout',
  requireAuth,
  requireRole('TEACHER'),
  (req, res) => {
    const parsed = clearIpLockoutSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'ip の指定が不正です。' });
      return;
    }

    const cleared = clearIpRateLimit(parsed.data.ip);
    res.json({ cleared });
  },
);
