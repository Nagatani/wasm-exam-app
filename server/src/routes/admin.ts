import { z } from 'zod';
import { prisma } from '../lib/prisma.ts';
import { toPublicUser } from '../lib/publicUser.ts';
import { requireAuth, requireRole } from '../middleware/auth.ts';
import { getHealth } from '../lib/health.ts';
import { runSelfTest } from '../lib/selfTest.ts';
import { getExecutionQueueStats } from '../lib/executionQueue.ts';
import { getGradingQueueStats } from '../lib/grading.ts';
import { clearIpRateLimit } from '../lib/loginRateLimit.ts';
import { invalidateSessionCacheForUser } from '../lib/session.ts';
import { createRouter } from '../lib/http.ts';

export const adminRouter = createRouter();

// Quick liveness and operational metrics of the backing services, for the
// teacher admin dashboard.
adminRouter.get('/service-health', requireAuth, requireRole('TEACHER'), async (_req, res) => {
  const { db, judge } = await getHealth();
  res.json({
    db,
    judge,
    metrics: {
      execution: getExecutionQueueStats(),
      grading: getGradingQueueStats(),
    },
  });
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

    const target = await prisma.user.findUnique({
      where: { studentNumber: parsed.data.targetStudentNumber },
    });
    if (!target) {
      res.status(404).json({ error: '対象の学籍番号が見つかりません。' });
      return;
    }

    const updated = await prisma.user.update({
      where: { id: target.id },
      data: { role: 'TEACHER' },
    });
    invalidateSessionCacheForUser(target.id);

    res.json({ user: toPublicUser(updated) });
  },
);

// Administrators (users.isAdmin) may edit every exam (lib/examAccess.ts).
// Every teacher sees who they are; only an administrator changes the flag,
// and the last one can't step down (someone must be able to reach every
// exam).
adminRouter.get('/teachers', requireAuth, requireRole('TEACHER'), async (_req, res) => {
  const teachers = await prisma.user.findMany({
    where: { role: 'TEACHER' },
    orderBy: { studentNumber: 'asc' },
    select: { id: true, studentNumber: true, displayName: true, isAdmin: true },
  });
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
  const target = await prisma.user.findUnique({ where: { studentNumber: parsed.data.targetStudentNumber } });
  if (!target || target.role !== 'TEACHER') {
    res.status(404).json({ error: 'その学籍番号の教員が見つかりません。' });
    return;
  }
  const updated = await prisma.$transaction(async (tx) => {
    if (!parsed.data.isAdmin && target.isAdmin) {
      const admins = await tx.user.count({ where: { role: 'TEACHER', isAdmin: true } });
      if (admins <= 1) return null;
    }
    return tx.user.update({ where: { id: target.id }, data: { isAdmin: parsed.data.isAdmin } });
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
