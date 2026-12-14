import { z } from '../lib/schema.ts';
import { sql, isUniqueViolation } from '../lib/db.ts';
import type { User } from '../lib/dbTypes.ts';
import { hashPassword } from '../lib/password.ts';
import { requireAuth, requireRole } from '../middleware/auth.ts';
import { generateInitialPassword } from '../lib/provisioning.ts';
import { clearLoginFailuresFor } from '../lib/loginRateLimit.ts';
import { invalidateSessionCacheForUser, revokeAllUserSessions } from '../lib/session.ts';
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

function findUser(studentNumber: string): Promise<User | undefined> {
  return sql<User[]>`SELECT * FROM users WHERE "studentNumber" = ${studentNumber}`.then((rows) => rows[0]);
}

// A new random initial password + mustChangePassword, every session revoked
// and the user's pending reset requests approved — one transaction. Returns
// the plaintext password for the slip.
async function reissueInitialPassword(userId: string, resolvedById: string): Promise<string> {
  const initialPassword = generateInitialPassword();
  const passwordHash = await hashPassword(initialPassword);
  await sql.begin(async (tx) => {
    await tx`
      UPDATE users SET "passwordHash" = ${passwordHash}, "mustChangePassword" = true, "initialPassword" = ${initialPassword}
      WHERE id = ${userId}`;
    await tx`UPDATE sessions SET revoked = true WHERE "userId" = ${userId} AND NOT revoked`;
    await tx`
      UPDATE password_reset_requests
      SET status = 'APPROVED', "resolvedAt" = ${new Date()}, "resolvedById" = ${resolvedById}
      WHERE "userId" = ${userId} AND status = 'PENDING'`;
  });
  invalidateSessionCacheForUser(userId);
  return initialPassword;
}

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

  const existing = await sql<{ id: string; studentNumber: string; role: string }[]>`
    SELECT id, "studentNumber", role FROM users WHERE "studentNumber" IN ${sql(rows.map((r) => r.studentNumber))}`;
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
      const inserted = await sql<{ id: string }[]>`
        INSERT INTO users ${sql(
          prepared.map((p) => ({
            studentNumber: p.studentNumber,
            displayName: p.displayName,
            passwordHash: p.passwordHash,
            role: 'STUDENT',
            mustChangePassword: true,
            initialPassword: p.initialPassword,
          })),
        )}
        RETURNING id`;
      for (const u of inserted) targetUserIds.push(u.id);
    } catch (err) {
      // A concurrent request created one of these numbers since the check:
      // nothing was created (one INSERT statement), so the teacher can
      // simply retry.
      if (isUniqueViolation(err)) {
        res.status(409).json({ error: '同じ学籍番号が同時に登録されました。もう一度お試しください。' });
        return;
      }
      throw err;
    }
  }

  const created = toCreate;

  let enrolled = 0;
  const courseId = parsed.data.courseId;
  if (courseId) {
    if (targetUserIds.length > 0) {
      const already = await sql<{ userId: string }[]>`
        SELECT "userId" FROM enrollments WHERE "courseId" = ${courseId} AND "userId" IN ${sql(targetUserIds)}`;
      const alreadyIds = new Set(already.map((e) => e.userId));
      const toEnroll = targetUserIds.filter((id) => !alreadyIds.has(id));
      if (toEnroll.length > 0) {
        await sql`
          INSERT INTO enrollments ${sql(toEnroll.map((userId) => ({ courseId, userId })))}
          ON CONFLICT DO NOTHING`;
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
  const target = await findUser(parsed.data.studentNumber);
  if (!target) {
    res.status(404).json({ error: 'その学籍番号のアカウントは見つかりません。' });
    return;
  }
  if (target.role !== 'STUDENT') {
    res.status(400).json({ error: '教員アカウントのパスワードはこの操作では再発行できません。' });
    return;
  }

  const initialPassword = await reissueInitialPassword(target.id, req.user!.id);
  clearLoginFailuresFor(target.studentNumber);

  res.json({
    studentNumber: target.studentNumber,
    displayName: target.displayName,
    initialPassword,
  });
});

// List pending student password-reset requests for one-click teacher approval.
studentsRouter.get('/reset-requests', async (_req, res) => {
  const rows = await sql<{ id: string; createdAt: Date; userId: string; studentNumber: string; displayName: string }[]>`
    SELECT r.id, r."createdAt", u.id AS "userId", u."studentNumber", u."displayName"
    FROM password_reset_requests r JOIN users u ON u.id = r."userId"
    WHERE r.status = 'PENDING' ORDER BY r."createdAt"`;
  const requests = rows.map((r) => ({
    id: r.id,
    createdAt: r.createdAt,
    user: { id: r.userId, studentNumber: r.studentNumber, displayName: r.displayName },
  }));
  res.json({ requests });
});

studentsRouter.post('/reset-requests/:id/approve', async (req, res) => {
  const [request] = await sql<(User & { requestStatus: string })[]>`
    SELECT u.*, r.status AS "requestStatus"
    FROM password_reset_requests r JOIN users u ON u.id = r."userId"
    WHERE r.id = ${req.params.id}`;
  if (!request || request.requestStatus !== 'PENDING') {
    res.status(404).json({ error: '未処理の再発行申請が見つかりません。' });
    return;
  }
  if (request.role !== 'STUDENT') {
    res.status(400).json({ error: '教員アカウントのパスワードはこの操作では再発行できません。' });
    return;
  }

  const initialPassword = await reissueInitialPassword(request.id, req.user!.id);
  clearLoginFailuresFor(request.studentNumber);

  res.json({
    studentNumber: request.studentNumber,
    displayName: request.displayName,
    initialPassword,
  });
});

studentsRouter.post('/reset-requests/:id/reject', async (req, res) => {
  const updated = await sql`
    UPDATE password_reset_requests
    SET status = 'REJECTED', "resolvedAt" = ${new Date()}, "resolvedById" = ${req.user!.id}
    WHERE id = ${req.params.id} AND status = 'PENDING'`;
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
  const target = await findUser(parsed.data.studentNumber);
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
