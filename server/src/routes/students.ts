import { z } from 'zod';
import { prisma } from '../lib/prisma.ts';
import { hashPassword } from '../lib/password.ts';
import { requireAuth, requireRole } from '../middleware/auth.ts';
import { generateInitialPassword } from '../lib/provisioning.ts';
import { clearLoginFailuresFor } from '../lib/loginRateLimit.ts';
import { invalidateSessionCacheForUser, revokeAllUserSessions } from '../lib/session.ts';
import { isUniqueViolation } from '../lib/prismaErrors.ts';
import { assertCourseExists } from '../lib/fields.ts';
import { createRouter } from '../lib/http.ts';

export const studentsRouter = createRouter();

studentsRouter.use(requireAuth, requireRole('TEACHER'));

const bulkSchema = z.object({
  students: z
    .array(
      z.object({
        studentNumber: z
          .string()
          .trim()
          .regex(/^[a-zA-Z0-9_-]{3,32}$/, '学籍番号は英数字・ハイフン・アンダースコアのみ、3〜32文字です。'),
        displayName: z.string().trim().min(1),
      }),
    )
    .min(1)
    .max(1000),
  // Optionally enroll every listed student (created or pre-existing) into this
  // course.
  courseId: z.string().nullable().optional(),
});

const BULK_HASH_CONCURRENCY = 6;

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const idx = nextIndex++;
      if (idx >= items.length) return;
      results[idx] = await fn(items[idx]!);
    }
  });
  await Promise.all(workers);
  return results;
}

// Bulk-provision student accounts from a roster. Each new account gets a random
// initial password (returned once here, and re-viewable via the course roster
// until the student changes it) and `mustChangePassword`. Existing
// studentNumbers are left untouched and reported as skipped.
studentsRouter.post('/bulk', async (req, res) => {
  const parsed = bulkSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid_request' });
    return;
  }

  await assertCourseExists(parsed.data.courseId);

  // De-dupe within the request (first occurrence wins).
  const seen = new Set<string>();
  const rows = parsed.data.students.filter((s) => {
    if (seen.has(s.studentNumber)) return false;
    seen.add(s.studentNumber);
    return true;
  });

  const existing = await prisma.user.findMany({
    where: { studentNumber: { in: rows.map((r) => r.studentNumber) } },
    select: { id: true, studentNumber: true, role: true },
  });
  // A course's audience is students: an existing teacher account in the list
  // is skipped and never enrolled.
  const existingStudentIds = new Set(existing.filter((u) => u.role === 'STUDENT').map((u) => u.id));
  const existingByNumber = new Map(existing.map((u) => [u.studentNumber, u.id]));

  const skipped: string[] = [];
  const targetUserIds: string[] = [];
  const toCreate: { studentNumber: string; displayName: string; initialPassword: string }[] = [];

  for (const row of rows) {
    const existingId = existingByNumber.get(row.studentNumber);
    if (existingId) {
      skipped.push(row.studentNumber);
      if (existingStudentIds.has(existingId)) targetUserIds.push(existingId);
      continue;
    }
    toCreate.push({
      studentNumber: row.studentNumber,
      displayName: row.displayName,
      initialPassword: generateInitialPassword(),
    });
  }

  const prepared = await mapWithConcurrency(
    toCreate,
    BULK_HASH_CONCURRENCY,
    async (entry) => ({
      ...entry,
      passwordHash: await hashPassword(entry.initialPassword),
    }),
  );

  if (prepared.length > 0) {
    try {
      await prisma.user.createMany({
        data: prepared.map((p) => ({
          studentNumber: p.studentNumber,
          displayName: p.displayName,
          passwordHash: p.passwordHash,
          role: 'STUDENT',
          mustChangePassword: true,
          initialPassword: p.initialPassword,
        })),
      });
    } catch (err) {
      // A concurrent request created one of these numbers since the check:
      // nothing was created (createMany is one statement), so the teacher can
      // simply retry.
      if (isUniqueViolation(err)) {
        res.status(409).json({ error: '同じ学籍番号が同時に登録されました。もう一度お試しください。' });
        return;
      }
      throw err;
    }
    if (parsed.data.courseId) {
      const inserted = await prisma.user.findMany({
        where: { studentNumber: { in: prepared.map((p) => p.studentNumber) } },
        select: { id: true },
      });
      for (const u of inserted) targetUserIds.push(u.id);
    }
  }

  const created = toCreate;

  let enrolled = 0;
  const courseId = parsed.data.courseId;
  if (courseId) {
    const course = await prisma.course.findUnique({ where: { id: courseId } });
    if (course) {
      const already = await prisma.enrollment.findMany({
        where: { courseId, userId: { in: targetUserIds } },
        select: { userId: true },
      });
      const alreadyIds = new Set(already.map((e) => e.userId));
      const toEnroll = targetUserIds.filter((id) => !alreadyIds.has(id));
      if (toEnroll.length > 0) {
        await prisma.enrollment.createMany({
          data: toEnroll.map((userId) => ({ courseId, userId })),
          skipDuplicates: true,
        });
      }
      enrolled = toEnroll.length;
    }
  }

  res.status(201).json({ created, skipped, enrolled });
});

const resetPasswordSchema = z.object({
  studentNumber: z.string().trim().min(1),
});

// Re-issue a forgotten password: puts the account back into the same state as
// a freshly bulk-provisioned one — a new random initial password (stored in
// plaintext for the printed slip, same user-signed-off tradeoff as /bulk),
// mustChangePassword — and revokes every existing session so anyone still
// logged in with the old credentials is signed out. Also lifts any login
// lockout on the account. STUDENT accounts only.
studentsRouter.post('/reset-password', async (req, res) => {
  const parsed = resetPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid_request' });
    return;
  }
  const target = await prisma.user.findUnique({ where: { studentNumber: parsed.data.studentNumber } });
  if (!target) {
    res.status(404).json({ error: 'その学籍番号のアカウントは見つかりません。' });
    return;
  }
  if (target.role !== 'STUDENT') {
    res.status(400).json({ error: '教員アカウントのパスワードはこの操作では再発行できません。' });
    return;
  }

  const initialPassword = generateInitialPassword();
  const passwordHash = await hashPassword(initialPassword);
  await prisma.$transaction([
    prisma.user.update({
      where: { id: target.id },
      data: { passwordHash, mustChangePassword: true, initialPassword },
    }),
    prisma.session.updateMany({
      where: { userId: target.id, revoked: false },
      data: { revoked: true },
    }),
    prisma.passwordResetRequest.updateMany({
      where: { userId: target.id, status: 'PENDING' },
      data: { status: 'APPROVED', resolvedAt: new Date(), resolvedById: req.user!.id },
    }),
  ]);
  invalidateSessionCacheForUser(target.id);
  clearLoginFailuresFor(target.studentNumber);

  res.json({
    studentNumber: target.studentNumber,
    displayName: target.displayName,
    initialPassword,
  });
});

// List pending student password-reset requests for one-click teacher approval.
studentsRouter.get('/reset-requests', async (_req, res) => {
  const requests = await prisma.passwordResetRequest.findMany({
    where: { status: 'PENDING' },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      createdAt: true,
      user: {
        select: {
          id: true,
          studentNumber: true,
          displayName: true,
        },
      },
    },
  });
  res.json({ requests });
});

studentsRouter.post('/reset-requests/:id/approve', async (req, res) => {
  const request = await prisma.passwordResetRequest.findUnique({
    where: { id: req.params.id },
    include: { user: true },
  });
  if (!request || request.status !== 'PENDING') {
    res.status(404).json({ error: '未処理の再発行申請が見つかりません。' });
    return;
  }
  if (request.user.role !== 'STUDENT') {
    res.status(400).json({ error: '教員アカウントのパスワードはこの操作では再発行できません。' });
    return;
  }

  const initialPassword = generateInitialPassword();
  const passwordHash = await hashPassword(initialPassword);
  await prisma.$transaction([
    prisma.user.update({
      where: { id: request.userId },
      data: { passwordHash, mustChangePassword: true, initialPassword },
    }),
    prisma.session.updateMany({
      where: { userId: request.userId, revoked: false },
      data: { revoked: true },
    }),
    prisma.passwordResetRequest.updateMany({
      where: { userId: request.userId, status: 'PENDING' },
      data: { status: 'APPROVED', resolvedAt: new Date(), resolvedById: req.user!.id },
    }),
  ]);
  invalidateSessionCacheForUser(request.userId);
  clearLoginFailuresFor(request.user.studentNumber);

  res.json({
    studentNumber: request.user.studentNumber,
    displayName: request.user.displayName,
    initialPassword,
  });
});

studentsRouter.post('/reset-requests/:id/reject', async (req, res) => {
  const updated = await prisma.passwordResetRequest.updateMany({
    where: { id: req.params.id, status: 'PENDING' },
    data: { status: 'REJECTED', resolvedAt: new Date(), resolvedById: req.user!.id },
  });
  if (updated.count === 0) {
    res.status(404).json({ error: '未処理の再発行申請が見つかりません。' });
    return;
  }
  res.json({ ok: true });
});

// Force-logout: revoke every live session of one STUDENT without touching the
// password (unlike /reset-password) — e.g. a student left a shared lab PC
// logged in, or must be taken off an exam device. They can log straight back
// in with their existing password.
studentsRouter.post('/force-logout', async (req, res) => {
  const parsed = resetPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid_request' });
    return;
  }
  const target = await prisma.user.findUnique({ where: { studentNumber: parsed.data.studentNumber } });
  if (!target) {
    res.status(404).json({ error: 'その学籍番号のアカウントは見つかりません。' });
    return;
  }
  if (target.role !== 'STUDENT') {
    res.status(400).json({ error: '教員アカウントはこの操作ではログアウトさせられません。' });
    return;
  }

  const count = await revokeAllUserSessions(target.id);

  res.json({ studentNumber: target.studentNumber, displayName: target.displayName, revoked: count });
});
