import { z } from '../lib/schema.ts';
import { sql, isUniqueViolation } from '../lib/db.ts';
import type { User } from '../lib/dbTypes.ts';
import { config } from '../config.ts';
import { setDeviceCookie } from '../lib/attemptDevices.ts';
import { getCookie } from '../lib/cookies.ts';
import { hashPassword, verifyPassword } from '../lib/password.ts';
import {
  SESSION_COOKIE_NAME,
  SESSION_COOKIE_MAX_AGE_MS,
  createSession,
  isFreshSession,
  revokeAllUserSessions,
  revokeSessionByToken,
} from '../lib/session.ts';
import { displayNameField, findUserByStudentNumber, studentNumberField, toPublicUser } from '../lib/users.ts';
import { isAssistant } from '../lib/assistants.ts';
import { STUDENT_NUMBER_MESSAGE } from '../../../shared/studentNumber.js';
import { requireAuth } from '../middleware/auth.ts';
import {
  clearLoginFailuresFor,
  loginBlockedForMs,
  recordLoginFailure,
  recordLoginSuccess,
} from '../lib/loginRateLimit.ts';
import {
  consumeRecoveryCode,
  getRecoveryCodeStatus,
  issueRecoveryCodesForUser,
} from '../lib/recoveryCodes.ts';
import { createRouter, HttpError, parseRequest } from '../lib/http.ts';

export const authRouter = createRouter();

// The name is optional: without one the lists show the number.
const signupSchema = z.object({
  studentNumber: studentNumberField,
  password: z.string().min(8, 'パスワードは8文字以上で入力してください。'),
  displayName: displayNameField.optional(),
});

function cookieOptions() {
  return {
    httpOnly: true as const,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    maxAge: SESSION_COOKIE_MAX_AGE_MS,
    path: '/',
  };
}

// Self-signup can be closed with ALLOW_SIGNUP=false, for deployments that
// issue every student account from the roster (POST /api/students/bulk) and
// don't want anyone else creating one. The very first account is always
// allowed regardless, so a fresh deployment can still bootstrap its first
// teacher (see the role comment in the signup handler below).
function signupAllowedByConfig(): boolean {
  return config.allowSignup();
}

async function isSignupOpen(): Promise<boolean> {
  return signupAllowedByConfig() || (await userCount()) === 0;
}

const profileOf = async (user: User) => ({ ...toPublicUser(user), isAssistant: await isAssistant(user.id) });

async function userCount(): Promise<number> {
  const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM users`;
  return n;
}

// Lets the login/signup pages hide or explain the signup form.
authRouter.get('/signup-status', async (_req, res) => {
  res.json({ signupOpen: await isSignupOpen() });
});

authRouter.post('/signup', async (req, res) => {
  if (!(await isSignupOpen())) {
    res.status(403).json({
      error: '新規登録は現在受け付けていません。アカウントの発行は担当の教員に依頼してください。',
    });
    return;
  }
  const { studentNumber, password, displayName } = parseRequest(signupSchema, req.body);

  const existing = await findUserByStudentNumber(studentNumber);
  if (existing) {
    res.status(409).json({ error: 'この学籍番号は既に登録されています。' });
    return;
  }

  const passwordHash = await hashPassword(password);

  // Every signup is STUDENT except the very first account ever created,
  // which becomes TEACHER (2026-09-16, user decision): the first registered
  // user is expected to be the administrator setting the system up, and
  // requiring a raw SQL promote for that one account was pure friction.
  // Every signup after that stays STUDENT — promotion to teacher from then
  // on only ever happens via POST /api/admin/promote-to-teacher, gated on
  // the caller already being a teacher (server/src/routes/admin.ts). This
  // check-then-create isn't wrapped in a serializable transaction — a
  // deliberate, accepted race (two signups landing in the same instant
  // before any user exists could both become TEACHER) since the window only
  // exists for the few seconds between a fresh deploy and the first signup.
  const first = (await userCount()) === 0;
  let user: User;
  try {
    [user] = await sql<[User]>`
      INSERT INTO users ${sql({
        studentNumber,
        passwordHash,
        displayName: displayName ?? studentNumber,
        role: first ? 'TEACHER' : 'STUDENT',
        // The bootstrap teacher is also the first administrator.
        isAdmin: first,
      })}
      RETURNING *`;
  } catch (err) {
    // The same number signed up by a concurrent request since the check.
    if (isUniqueViolation(err)) {
      res.status(409).json({ error: 'この学籍番号は既に登録されています。' });
      return;
    }
    throw err;
  }

  const token = await createSession(user.id);
  res.cookie(SESSION_COOKIE_NAME, token, cookieOptions());
  setDeviceCookie(req, res);
  res.status(201).json({ user: await profileOf(user) });
});

const WRONG_LOGIN = '学籍番号またはパスワードが正しくありません。';

const loginSchema = z.object({ studentNumber: studentNumberField, password: z.string().min(8) });

authRouter.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    // A number that can't be one says so (it tells nothing about accounts).
    const [issue] = parsed.error.issues;
    res.status(400).json({ error: issue.message === STUDENT_NUMBER_MESSAGE ? issue.message : WRONG_LOGIN });
    return;
  }
  const { studentNumber, password } = parsed.data;
  const ip = req.ip ?? 'unknown';

  // Checked before password verification so a locked-out caller can't keep probing.
  const waitMs = loginBlockedForMs(studentNumber, ip);
  if (waitMs > 0) {
    const minutes = Math.max(1, Math.ceil(waitMs / 60_000));
    res.setHeader('Retry-After', String(Math.ceil(waitMs / 1000)));
    res.status(429).json({
      error: `ログインの失敗が続いたため、一時的にログインを制限しています。${minutes}分ほど待ってから再度お試しください。`,
    });
    return;
  }

  const user = await findUserByStudentNumber(studentNumber);
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    recordLoginFailure(studentNumber, ip);
    res.status(401).json({ error: WRONG_LOGIN });
    return;
  }
  recordLoginSuccess(studentNumber, ip);
  // Only said to someone who knows the password.
  if (user.disabledAt) {
    res.status(403).json({
      error: 'このアカウントは利用を停止しています。必要な場合は担当の先生に問い合わせてください。',
    });
    return;
  }

  const token = await createSession(user.id);
  res.cookie(SESSION_COOKIE_NAME, token, cookieOptions());
  setDeviceCookie(req, res);
  res.json({ user: await profileOf(user) });
});

authRouter.post('/logout', async (req, res) => {
  const token = getCookie(req, SESSION_COOKIE_NAME);
  if (token) {
    await revokeSessionByToken(token);
  }
  res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
  res.status(204).end();
});

authRouter.get('/me', requireAuth, async (req, res) => {
  res.json({ user: await profileOf(req.user!) });
});

// The forced first change right after logging in doesn't ask for the initial
// password again: whoever is here has just typed it. Later it does, or
// anyone passing a PC left open could take the account over.
const FIRST_CHANGE_WITHOUT_PASSWORD_MS = 5 * 60_000;

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).optional(),
  newPassword: z.string().min(8, '新しいパスワードは8文字以上で入力してください。'),
});

authRouter.post('/change-password', requireAuth, async (req, res) => {
  const input = parseRequest(changePasswordSchema, req.body);
  const { currentPassword, newPassword } = input;
  const user = req.user!;

  if (currentPassword === undefined) {
    const token = getCookie(req, SESSION_COOKIE_NAME);
    if (!user.mustChangePassword) throw new HttpError(400, '現在のパスワードを入力してください。');
    if (!token || !(await isFreshSession(token, FIRST_CHANGE_WITHOUT_PASSWORD_MS))) {
      throw new HttpError(401, 'ログインから時間が経ったため、確認のために初期パスワードも入力してください。');
    }
  } else if (!(await verifyPassword(currentPassword, user.passwordHash))) {
    res.status(401).json({ error: '現在のパスワードが正しくありません。' });
    return;
  }
  // A currentPassword that got here matches the stored hash, so comparing
  // strings avoids a second scrypt run.
  const unchanged =
    currentPassword === undefined ? await verifyPassword(newPassword, user.passwordHash) : currentPassword === newPassword;
  if (unchanged) {
    res.status(400).json({ error: '現在のパスワードと異なるパスワードを設定してください。' });
    return;
  }

  const passwordHash = await hashPassword(newPassword);
  // Clear the printed-credential fields once the student picks their own.
  await sql`
    UPDATE users SET "passwordHash" = ${passwordHash}, "mustChangePassword" = false, "initialPassword" = NULL
    WHERE id = ${user.id}`;
  // Sign out every other session: whoever logged in with the old password
  // (e.g. someone who saw the printed initial password) must not stay in.
  await revokeAllUserSessions(user.id, getCookie(req, SESSION_COOKIE_NAME));
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Self-service recovery codes & student password-reset requests
// ---------------------------------------------------------------------------

authRouter.get('/recovery-codes/status', requireAuth, async (req, res) => {
  const status = await getRecoveryCodeStatus(req.user!.id);
  res.json(status);
});

const regenerateRecoveryCodesSchema = z.object({
  currentPassword: z.string().min(1, '現在のパスワードを入力してください。'),
});

authRouter.post('/recovery-codes/regenerate', requireAuth, async (req, res) => {
  const input = parseRequest(regenerateRecoveryCodesSchema, req.body);
  const user = req.user!;
  if (!(await verifyPassword(input.currentPassword, user.passwordHash))) {
    res.status(401).json({ error: '現在のパスワードが正しくありません。' });
    return;
  }
  const codes = await issueRecoveryCodesForUser(user.id);
  res.status(201).json({ codes });
});

const resetWithRecoveryCodeSchema = z.object({
  studentNumber: studentNumberField,
  recoveryCode: z.string().trim().min(8, 'リカバリーコードを入力してください。'),
  newPassword: z.string().min(8, '新しいパスワードは8文字以上で入力してください。'),
});

// Self-service password reset using a one-time recovery code. Works for both
// STUDENT and TEACHER accounts. Rate-limited with the same lockout table as
// /login so recovery codes cannot be brute-forced.
authRouter.post('/reset-with-recovery-code', async (req, res) => {
  const input = parseRequest(resetWithRecoveryCodeSchema, req.body);
  const { studentNumber, recoveryCode, newPassword } = input;
  const ip = req.ip ?? 'unknown';

  const waitMs = loginBlockedForMs(studentNumber, ip);
  if (waitMs > 0) {
    const minutes = Math.max(1, Math.ceil(waitMs / 60_000));
    res.setHeader('Retry-After', String(Math.ceil(waitMs / 1000)));
    res.status(429).json({
      error: `試行の失敗が続いたため、一時的に制限しています。${minutes}分ほど待ってから再度お試しください。`,
    });
    return;
  }

  const user = await findUserByStudentNumber(studentNumber);
  if (!user || user.disabledAt || !(await consumeRecoveryCode(user.id, recoveryCode))) {
    recordLoginFailure(studentNumber, ip);
    res.status(401).json({ error: '学籍番号またはリカバリーコードが正しくありません。' });
    return;
  }

  const passwordHash = await hashPassword(newPassword);
  await sql.begin(async (tx) => {
    await tx`
      UPDATE users SET "passwordHash" = ${passwordHash}, "mustChangePassword" = false, "initialPassword" = NULL
      WHERE id = ${user.id}`;
    await tx`
      UPDATE password_reset_requests SET status = 'APPROVED', "resolvedAt" = ${new Date()}
      WHERE "userId" = ${user.id} AND status = 'PENDING'`;
  });
  await revokeAllUserSessions(user.id);
  clearLoginFailuresFor(user.studentNumber);

  res.json({ ok: true });
});

const requestPasswordResetSchema = z.object({
  studentNumber: studentNumberField,
});

// Student-initiated password reset request awaiting teacher one-click approval.
// Always responds 200 { ok: true } regardless of whether the account exists or
// is a TEACHER so callers cannot enumerate valid student numbers.
authRouter.post('/request-password-reset', async (req, res) => {
  const input = parseRequest(requestPasswordResetSchema, req.body);
  const { studentNumber } = input;
  const ip = req.ip ?? 'unknown';

  const waitMs = loginBlockedForMs(studentNumber, ip);
  if (waitMs > 0) {
    const minutes = Math.max(1, Math.ceil(waitMs / 60_000));
    res.setHeader('Retry-After', String(Math.ceil(waitMs / 1000)));
    res.status(429).json({
      error: `試行が多いため、一時的に制限しています。${minutes}分ほど待ってから再度お試しください。`,
    });
    return;
  }

  // Every request counts toward the same limit as a failed login (per number
  // and IP, and per IP), so the endpoint can't be used to file requests for
  // every student number.
  recordLoginFailure(studentNumber, ip);

  const user = await findUserByStudentNumber(studentNumber);
  if (user && user.role === 'STUDENT' && !user.disabledAt) {
    // One pending request per account (a partial unique index).
    await sql`INSERT INTO password_reset_requests ("userId") VALUES (${user.id}) ON CONFLICT DO NOTHING`;
  }

  res.json({ ok: true });
});
