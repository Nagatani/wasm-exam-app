import { z } from '../lib/schema.ts';
import { recordAudit, type Actor } from '../lib/auditLog.ts';
import { sql, isUniqueViolation } from '../lib/db.ts';
import type { User } from '../lib/dbTypes.ts';
import { hashPassword } from '../lib/password.ts';
import { requireAuth, requireRole } from '../middleware/auth.ts';
import { generateInitialPassword } from '../lib/provisioning.ts';
import { clearLoginFailuresFor } from '../lib/loginRateLimit.ts';
import { invalidateSessionCacheForUser, revokeAllUserSessions } from '../lib/session.ts';
import { assertCourseExists } from '../lib/fields.ts';
import { studentNumberKey } from '../../../shared/studentNumber.js';
import { createRouter, HttpError, notFound, parseRequest } from '../lib/http.ts';
import {
  ACCOUNT_SEARCH_LIMIT,
  displayNameField,
  findAccount,
  findUserByStudentNumber,
  searchAccounts,
  studentNumberField,
} from '../lib/users.ts';

export const studentsRouter = createRouter();

studentsRouter.use(requireAuth, requireRole('TEACHER'));

const bulkSchema = z.object({
  students: z
    .array(
      z.object({
        studentNumber: studentNumberField,
        displayName: displayNameField,
      }),
    )
    .min(1)
    .max(1000),
  // Optionally enroll every listed student (created or pre-existing) into this
  // course.
  courseId: z.string().nullable().optional(),
});

const BULK_HASH_CONCURRENCY = 6;

// Find accounts by part of a number or name, students and teachers alike:
// the accounts of students in no course are listed nowhere else.
studentsRouter.get('/search', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const status = req.query.status === 'active' || req.query.status === 'disabled' ? req.query.status : 'all';
  // Without a word, only the disabled ones are worth listing.
  if (!q && status !== 'disabled') {
    res.json({ accounts: [], truncated: false });
    return;
  }
  const accounts = await searchAccounts(q, status);
  res.json({ accounts: accounts.slice(0, ACCOUNT_SEARCH_LIMIT), truncated: accounts.length > ACCOUNT_SEARCH_LIMIT });
});

// Whose number this is, for a confirmation that names the person.
studentsRouter.get('/lookup', async (req, res) => {
  const account = typeof req.query.studentNumber === 'string' ? await findAccount(req.query.studentNumber) : undefined;
  if (!account) throw notFound('その学籍番号のアカウントは見つかりません。');
  res.json({ account });
});

const displayNamesSchema = z.object({
  updates: z.array(z.object({ studentNumber: studentNumberField, displayName: displayNameField })).min(1).max(1000),
});

// Correct 氏名: one account, or the differences a roster showed. Students'
// by any teacher, a teacher's by an administrator.
studentsRouter.post('/display-names', async (req, res) => {
  const { updates } = parseRequest(displayNamesSchema, req.body);
  const names = new Map(updates.map((u) => [studentNumberKey(u.studentNumber), u.displayName]));
  const users = await sql<Pick<User, 'id' | 'studentNumber' | 'displayName' | 'role'>[]>`
    SELECT id, "studentNumber", "displayName", role FROM users WHERE lower("studentNumber") IN ${sql([...names.keys()])}`;
  if (users.length < names.size) throw notFound('その学籍番号のアカウントは見つかりません。');
  if (!req.user!.isAdmin && users.some((u) => u.role !== 'STUDENT')) {
    throw new HttpError(403, '教員の氏名を変更できるのは管理者だけです。');
  }
  await sql.begin(async (tx) => {
    for (const u of users) {
      const name = names.get(studentNumberKey(u.studentNumber))!;
      if (name === u.displayName) continue;
      await tx`UPDATE users SET "displayName" = ${name} WHERE id = ${u.id}`;
      await recordAudit(tx, req.user!, { action: 'NAME_CHANGED', userId: u.id, detail: `変更前: ${u.displayName}` });
    }
  });
  for (const u of users) invalidateSessionCacheForUser(u.id);
  res.json({ updated: users.length });
});

const setDisabledSchema = z.object({
  studentNumbers: z.array(studentNumberField).min(1).max(1000),
  disabled: z.boolean(),
});

// Disable accounts (卒業・履修取消・退職) or enable them again: a disabled one
// is signed out, can't sign in, and is left out of exams it has no records
// on; its records stay. Teachers' accounts by an administrator only, and
// never one's own or another administrator's. All or nothing, except the
// numbers no account has.
studentsRouter.post('/set-disabled', async (req, res) => {
  const input = parseRequest(setDisabledSchema, req.body);
  // By key; the values are the numbers as typed.
  const wanted = new Map(input.studentNumbers.map((n) => [studentNumberKey(n), n]));
  const users = await sql<Pick<User, 'id' | 'studentNumber' | 'role' | 'isAdmin' | 'disabledAt'>[]>`
    SELECT id, "studentNumber", role, "isAdmin", "disabledAt" FROM users WHERE lower("studentNumber") IN ${sql([...wanted.keys()])}`;
  if (users.some((u) => u.id === req.user!.id)) throw new HttpError(400, '自分のアカウントは無効にできません。');
  const teachers = users.filter((u) => u.role !== 'STUDENT');
  if (teachers.length > 0 && !req.user!.isAdmin) {
    throw new HttpError(403, '教員のアカウントを無効にしたり戻したりできるのは管理者だけです。');
  }
  const admin = teachers.find((u) => u.isAdmin);
  if (admin && input.disabled) {
    throw new HttpError(400, `${admin.studentNumber} は管理者です。先に管理者から外してください。`);
  }
  const targets = users.filter((u) => (u.disabledAt !== null) !== input.disabled);
  if (targets.length > 0) {
    const ids = targets.map((u) => u.id);
    await sql.begin(async (tx) => {
      await tx`UPDATE users SET "disabledAt" = ${input.disabled ? new Date() : null} WHERE id IN ${tx(ids)}`;
      const action = input.disabled ? 'ACCOUNT_DISABLED' : 'ACCOUNT_ENABLED';
      for (const userId of ids) await recordAudit(tx, req.user!, { action, userId });
      if (!input.disabled) return;
      await tx`UPDATE sessions SET revoked = true WHERE "userId" IN ${tx(ids)} AND NOT revoked`;
      // Nobody needs the slip any more; an account enabled again gets a new one.
      await tx`UPDATE users SET "initialPassword" = NULL WHERE id IN ${tx(ids)}`;
      await tx`
        UPDATE password_reset_requests
        SET status = 'REJECTED', "resolvedAt" = ${new Date()}, "resolvedById" = ${req.user!.id}
        WHERE "userId" IN ${tx(ids)} AND status = 'PENDING'`;
    });
    for (const id of ids) invalidateSessionCacheForUser(id);
  }
  const known = new Set(users.map((u) => studentNumberKey(u.studentNumber)));
  res.json({ changed: targets.length, notFound: [...wanted].filter(([key]) => !known.has(key)).map(([, n]) => n) });
});

// A new random initial password + mustChangePassword, every session revoked
// and the user's pending reset requests approved — one transaction. Returns
// the plaintext password for the slip.
async function reissueInitialPassword(userId: string, actor: Actor): Promise<string> {
  const initialPassword = generateInitialPassword();
  const passwordHash = await hashPassword(initialPassword);
  await sql.begin(async (tx) => {
    await tx`
      UPDATE users SET "passwordHash" = ${passwordHash}, "mustChangePassword" = true, "initialPassword" = ${initialPassword}
      WHERE id = ${userId}`;
    await tx`UPDATE sessions SET revoked = true WHERE "userId" = ${userId} AND NOT revoked`;
    await tx`
      UPDATE password_reset_requests
      SET status = 'APPROVED', "resolvedAt" = ${new Date()}, "resolvedById" = ${actor.id}
      WHERE "userId" = ${userId} AND status = 'PENDING'`;
    await recordAudit(tx, actor, { action: 'PASSWORD_REISSUED', userId });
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
  const input = parseRequest(bulkSchema, req.body);

  await assertCourseExists(input.courseId);

  // De-dupe within the request (first occurrence wins).
  const seen = new Set<string>();
  const rows = input.students.filter((s) => {
    const key = studentNumberKey(s.studentNumber);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const existing = await sql<Pick<User, 'id' | 'studentNumber' | 'displayName' | 'role' | 'disabledAt'>[]>`
    SELECT id, "studentNumber", "displayName", role, "disabledAt" FROM users WHERE lower("studentNumber") IN ${sql(rows.map((r) => studentNumberKey(r.studentNumber)))}`;
  // A course's audience is students: an existing teacher account in the list
  // is skipped and never enrolled.
  const existingStudentIds = new Set(existing.filter((u) => u.role === 'STUDENT').map((u) => u.id));
  const existingByNumber = new Map(existing.map((u) => [studentNumberKey(u.studentNumber), u.id]));
  // Existing accounts the teacher may want to look at: a name that isn't the
  // roster's (POST /display-names takes it over), or one that can't sign in.
  const rosterNames = new Map(rows.map((r) => [studentNumberKey(r.studentNumber), r.displayName]));
  const nameDiffers = existing
    .filter((u) => u.role === 'STUDENT' && u.displayName !== rosterNames.get(studentNumberKey(u.studentNumber)))
    .map((u) => ({
      studentNumber: u.studentNumber,
      current: u.displayName,
      roster: rosterNames.get(studentNumberKey(u.studentNumber))!,
    }));
  const disabled = existing.filter((u) => u.disabledAt).map((u) => u.studentNumber);

  const skipped: string[] = [];
  const targetUserIds: string[] = [];
  const toCreate: { studentNumber: string; displayName: string; initialPassword: string }[] = [];

  for (const row of rows) {
    const existingId = existingByNumber.get(studentNumberKey(row.studentNumber));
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
  const courseId = input.courseId;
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

  res.status(201).json({ created, skipped, enrolled, nameDiffers, disabled });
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
  const input = parseRequest(resetPasswordSchema, req.body);
  const target = await findUserByStudentNumber(input.studentNumber);
  if (!target) {
    res.status(404).json({ error: 'その学籍番号のアカウントは見つかりません。' });
    return;
  }
  if (target.role !== 'STUDENT') {
    res.status(400).json({ error: '教員アカウントのパスワードはこの操作では再発行できません。' });
    return;
  }

  const initialPassword = await reissueInitialPassword(target.id, req.user!);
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

  const initialPassword = await reissueInitialPassword(request.id, req.user!);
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
  const input = parseRequest(resetPasswordSchema, req.body);
  const target = await findUserByStudentNumber(input.studentNumber);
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
