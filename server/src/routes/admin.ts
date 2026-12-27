import { z } from '../lib/schema.ts';
import { listAuditLogs, recordAudit } from '../lib/auditLog.ts';
import { sql } from '../lib/db.ts';
import type { User } from '../lib/dbTypes.ts';
import { findActiveTeacher, findUserByStudentNumber, studentNumberField, toPublicUser } from '../lib/users.ts';
import { examIdsCreatedBy, transferExams } from '../lib/examTransfer.ts';
import { requireAuth, requireRole } from '../middleware/auth.ts';
import { getHealth } from '../lib/health.ts';
import { runSelfTest } from '../lib/selfTest.ts';
import { getRuntimeHosting, refreshRuntimes } from '../lib/runtimes.ts';
import { getExecutionQueueStats } from '../lib/executionQueue.ts';
import { getGradingQueueStats, retryGradingNow } from '../lib/grading.ts';
import { getGradingBacklog, listWaitingAttempts } from '../lib/gradingBacklog.ts';
import { isJudgeConfigured } from '../lib/judgeClient.ts';
import { clearIpRateLimit, clearLoginFailuresFor, currentLoginLocks } from '../lib/loginRateLimit.ts';
import { invalidateSessionCacheForUser } from '../lib/session.ts';
import { createRouter, HttpError, notFound, parseRequest } from '../lib/http.ts';

export const adminRouter = createRouter();

// Quick liveness and operational metrics of the backing services, for the
// teacher admin dashboard.
adminRouter.get('/service-health', requireAuth, requireRole('TEACHER'), async (_req, res) => {
  const { db, judge, dbClockOffsetMs } = await getHealth();
  const [backlog, waitingAttempts] =
    db === 'ok' ? await Promise.all([getGradingBacklog(), listWaitingAttempts()]) : [null, []];
  res.json({
    db,
    judge,
    dbClockOffsetMs,
    serverNow: new Date(),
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

// 実行環境の配信: the self-hosted browser runtimes, and fetching what is missing
// now instead of at the next check. The page polls while it runs.
adminRouter.get('/runtimes', requireAuth, requireRole('TEACHER'), async (_req, res) => {
  res.json(await getRuntimeHosting());
});
adminRouter.post('/runtimes/refresh', requireAuth, requireRole('TEACHER'), async (_req, res) => {
  void refreshRuntimes();
  res.status(202).json(await getRuntimeHosting());
});

const promoteSchema = z.object({
  targetStudentNumber: z.string().min(1),
});

// Only an existing teacher can promote another account to teacher — this and
// /demote-teacher are the only paths by which a role changes after signup.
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

    if (target.disabledAt) {
      res.status(400).json({ error: 'そのアカウントは無効になっています。先に有効に戻してください。' });
      return;
    }

    const updated = await sql.begin(async (tx) => {
      const [row] = await tx<User[]>`UPDATE users SET role = 'TEACHER' WHERE id = ${target.id} RETURNING *`;
      if (target.role !== 'TEACHER') {
        await recordAudit(tx, req.user!, { action: 'TEACHER_PROMOTED', userId: target.id });
      }
      return row!;
    });
    invalidateSessionCacheForUser(target.id);

    res.json({ user: toPublicUser(updated) });
  },
);

// Back to a student, for a promotion given to the wrong account. By an
// administrator only, never themselves (nobody changes their own role) or
// another administrator, and only without exams of their own: those would
// have a creator who can't open them. Someone who left is disabled instead.
adminRouter.post('/demote-teacher', requireAuth, requireRole('TEACHER'), async (req, res) => {
  if (!req.user!.isAdmin) throw new HttpError(403, '教員から外せるのは管理者だけです。');
  const { targetStudentNumber } = parseRequest(z.object({ targetStudentNumber: studentNumberField }), req.body);
  const target = await findUserByStudentNumber(targetStudentNumber);
  if (!target) throw notFound('その学籍番号の教員が見つかりません。');
  if (target.id === req.user!.id) throw new HttpError(400, '自分自身を教員から外すことはできません。');
  const updated = await sql.begin(async (tx) => {
    // Locked: an exam they create meanwhile waits for this row.
    const [user] = await tx<User[]>`SELECT * FROM users WHERE id = ${target.id} FOR UPDATE`;
    if (user?.role !== 'TEACHER') throw notFound('その学籍番号の教員が見つかりません。');
    if (user.isAdmin) throw new HttpError(409, '管理者です。先に管理者から外してください。');
    const created = (await examIdsCreatedBy(user.id, tx)).length;
    if (created > 0) {
      throw new HttpError(
        409,
        `作成した試験・演習が ${created} 件あるため、教員から外せません。先に「試験の引き継ぎ」で別の教員に移してください。`,
      );
    }
    await tx`DELETE FROM exam_editors WHERE "userId" = ${user.id}`;
    const [row] = await tx<User[]>`UPDATE users SET role = 'STUDENT' WHERE id = ${user.id} RETURNING *`;
    await recordAudit(tx, req.user!, { action: 'TEACHER_DEMOTED', userId: user.id });
    return row!;
  });
  invalidateSessionCacheForUser(target.id);
  res.json({ user: toPublicUser(updated) });
});

// Administrators (users.isAdmin) may edit every exam (lib/examAccess.ts).
// Every teacher sees who they are; only an administrator changes the flag,
// and the last one can't step down (someone must be able to reach every
// exam).
adminRouter.get('/teachers', requireAuth, requireRole('TEACHER'), async (_req, res) => {
  const teachers = await sql`
    SELECT u.id, u."studentNumber", u."displayName", u."isAdmin", u."disabledAt",
      (SELECT count(*)::int FROM exams x WHERE x."createdById" = u.id) AS "examCount"
    FROM users u WHERE u.role = 'TEACHER' ORDER BY u."studentNumber"`;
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
  if (target.disabledAt) {
    res.status(400).json({ error: 'そのアカウントは無効になっています。先に有効に戻してください。' });
    return;
  }
  const updated = await sql.begin(async (tx) => {
    if (!parsed.data.isAdmin && target.isAdmin) {
      const [{ admins }] = await tx<{ admins: number }[]>`
        SELECT count(*)::int AS admins FROM users WHERE role = 'TEACHER' AND "isAdmin"`;
      if (admins <= 1) return null;
    }
    const [row] = await tx<User[]>`UPDATE users SET "isAdmin" = ${parsed.data.isAdmin} WHERE id = ${target.id} RETURNING *`;
    if (parsed.data.isAdmin !== target.isAdmin) {
      await recordAudit(tx, req.user!, {
        action: 'ADMIN_CHANGED',
        userId: target.id,
        detail: parsed.data.isAdmin ? '管理者にした' : '管理者から外した',
      });
    }
    return row;
  });
  if (!updated) {
    res.status(409).json({ error: '管理者が誰もいなくなるため、最後の管理者は外せません。' });
    return;
  }
  invalidateSessionCacheForUser(target.id);
  res.json({ user: toPublicUser(updated) });
});

const transferSchema = z.object({
  fromStudentNumber: studentNumberField,
  toStudentNumber: studentNumberField,
  keepAsEditor: z.boolean(),
});

// Everything a teacher created, to their successor (one exam at a time:
// PUT /api/exams/:examId/creator).
adminRouter.post('/transfer-exams', requireAuth, requireRole('TEACHER'), async (req, res) => {
  if (!req.user!.isAdmin) throw new HttpError(403, '試験をまとめて引き継げるのは管理者だけです。');
  const input = parseRequest(transferSchema, req.body);
  const from = await findUserByStudentNumber(input.fromStudentNumber);
  if (!from) throw notFound('引き継ぎ元のアカウントが見つかりません。');
  const to = await findActiveTeacher(input.toStudentNumber);
  const transferred = await transferExams(sql, req.user!, {
    examIds: await examIdsCreatedBy(from.id),
    toUserId: to.id,
    keepAsEditor: input.keepAsEditor,
  });
  res.json({ transferred });
});

// 操作履歴 (lib/auditLog.ts), newest first; any teacher reads it, like the
// results it explains.
adminRouter.get('/audit-logs', requireAuth, requireRole('TEACHER'), async (req, res) => {
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const offset = Number(text(req.query.offset) || 0);
  if (!Number.isSafeInteger(offset) || offset < 0) throw new HttpError(400, 'offset の指定が不正です。');
  res.json(await listAuditLogs({ examId: text(req.query.examId), q: text(req.query.q), offset }));
});

// Who and which addresses are locked out by failed logins right now.
adminRouter.get('/login-locks', requireAuth, requireRole('TEACHER'), (_req, res) => {
  res.json({ locks: currentLoginLocks() });
});

// Lift one account's lockout, from every address, without touching its
// password.
adminRouter.post('/clear-account-lockout', requireAuth, requireRole('TEACHER'), (req, res) => {
  const { studentNumber } = parseRequest(z.object({ studentNumber: studentNumberField }), req.body);
  res.json({ cleared: clearLoginFailuresFor(studentNumber) });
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
