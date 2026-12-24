import { randomBytes } from 'node:crypto';
import { recordAudit } from './auditLog.ts';
import { sql } from './db.ts';
import type { User } from './dbTypes.ts';
import { HttpError, notFound } from './http.ts';
import { hashPassword } from './password.ts';
import { findUserByStudentNumber } from './users.ts';

// Erasing who an account belonged to, once the institution's retention
// period is over, while its grades and submissions stay countable: the
// number, the name and everything tied to signing in go, also from 操作履歴
// (the one sanctioned change to it). It can't be undone, so only accounts
// already disabled qualify, and only the CLI (cli/anonymizeUsers.ts) does it.
// What people wrote themselves — code, a teacher's comments — stays as it is.

const ANONYMOUS_NAME = '（消去済み）';

export type AnonymizeTarget = Pick<User, 'id' | 'studentNumber' | 'displayName'>;

/** The accounts of these numbers; refuses all of them if one can't be anonymized. */
export async function anonymizeTargets(studentNumbers: string[]): Promise<AnonymizeTarget[]> {
  const targets = new Map<string, AnonymizeTarget>();
  for (const number of studentNumbers) {
    const user = await findUserByStudentNumber(number);
    if (!user) throw notFound(`${number}: アカウントが見つかりません。`);
    if (!user.disabledAt) {
      throw new HttpError(400, `${number}: 有効なアカウントです。先に管理者メニューで無効にしてください。`);
    }
    targets.set(user.id, { id: user.id, studentNumber: user.studentNumber, displayName: user.displayName });
  }
  return [...targets.values()];
}

/** Returns the number the account now goes by. */
export async function anonymizeUser(userId: string): Promise<string> {
  const studentNumber = `deleted-${randomBytes(6).toString('hex')}`;
  const label = `${studentNumber} ${ANONYMOUS_NAME}`;
  // Nobody knows this password.
  const passwordHash = await hashPassword(randomBytes(32).toString('hex'));
  await sql.begin(async (tx) => {
    const [user] = await tx<User[]>`SELECT * FROM users WHERE id = ${userId} FOR UPDATE`;
    if (!user?.disabledAt) throw new HttpError(409, '無効なアカウントではなくなったため、中止しました。');
    await tx`
      UPDATE users SET "studentNumber" = ${studentNumber}, "displayName" = ${ANONYMOUS_NAME},
        "passwordHash" = ${passwordHash}, "initialPassword" = NULL, "mustChangePassword" = false
      WHERE id = ${userId}`;
    await tx`DELETE FROM sessions WHERE "userId" = ${userId}`;
    await tx`DELETE FROM recovery_codes WHERE "userId" = ${userId}`;
    await tx`DELETE FROM password_reset_requests WHERE "userId" = ${userId}`;
    await tx`DELETE FROM practice_notes WHERE "studentId" = ${userId}`;

    // 操作履歴 holds copies of "number name", under earlier names too.
    const prefix = `${user.studentNumber} `;
    await tx`UPDATE audit_logs SET detail = '' WHERE action = 'NAME_CHANGED' AND starts_with(subject, ${prefix})`;
    await tx`UPDATE audit_logs SET subject = ${label} WHERE starts_with(subject, ${prefix})`;
    await tx`
      UPDATE audit_logs SET "actorLabel" = ${label}
      WHERE "actorId" = ${userId} OR starts_with("actorLabel", ${prefix})`;
    await tx`
      UPDATE audit_logs SET detail = ${`変更前: ${label}`}
      WHERE action = 'EXAM_CREATOR' AND starts_with(detail, ${`変更前: ${prefix}`})`;
    await recordAudit(tx, { id: null, studentNumber: 'CLI', displayName: 'サーバーの管理コマンド' }, {
      action: 'ACCOUNT_ANONYMIZED',
      userId,
    });
  });
  return studentNumber;
}
