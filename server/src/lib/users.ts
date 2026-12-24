import { sql } from './db.ts';
import { HttpError, notFound } from './http.ts';
import type { User } from './dbTypes.ts';
import { z } from './schema.ts';
import {
  normalizeStudentNumber,
  STUDENT_NUMBER_MESSAGE,
  STUDENT_NUMBER_PATTERN,
  studentNumberKey,
} from '../../../shared/studentNumber.js';

// A 学籍番号 in a request body, in its stored form (full-width characters
// and surrounding spaces are what a person typed, not another account).
export const studentNumberField = z
  .string()
  .transform(normalizeStudentNumber)
  .refine((n) => STUDENT_NUMBER_PATTERN.test(n), { message: STUDENT_NUMBER_MESSAGE });

// 氏名, as shown in every list and CSV.
export const displayNameField = z
  .string()
  .trim()
  .min(1, '氏名を入力してください。')
  .max(100, '氏名は100文字以内で入力してください。');

// The account a 学籍番号 (student / staff ID) belongs to, if any.
export async function findUserByStudentNumber(studentNumber: string): Promise<User | undefined> {
  const [user] = await sql<User[]>`
    SELECT * FROM users WHERE lower("studentNumber") = ${studentNumberKey(normalizeStudentNumber(studentNumber))}`;
  return user;
}

// The teacher account to give something to (an exam, co-editing it).
export async function findActiveTeacher(studentNumber: string): Promise<User> {
  const user = await findUserByStudentNumber(studentNumber);
  if (!user || user.role !== 'TEACHER') throw notFound('その学籍番号の教員が見つかりません。');
  if (user.disabledAt) throw new HttpError(400, 'そのアカウントは無効になっています。');
  return user;
}

// What a teacher's account lists show about a user.
export interface AccountRow {
  id: string;
  studentNumber: string;
  displayName: string;
  role: User['role'];
  isAdmin: boolean;
  disabledAt: Date | null;
  courses: { id: string; name: string }[];
}

export const ACCOUNT_SEARCH_LIMIT = 50;

// Accounts whose number or name contains `q` (upper / lower case, and the
// spaces in a name, don't matter), by number. One more than the limit tells
// the caller there are others.
export function searchAccounts(q: string, status: 'all' | 'active' | 'disabled'): Promise<AccountRow[]> {
  const needle = `%${q.normalize('NFKC').replace(/\s+/g, '').replace(/[\\%_]/g, '\\$&')}%`;
  return accountRows(sql`
    (u."studentNumber" ILIKE ${needle} OR regexp_replace(u."displayName", '[[:space:]\u3000]', '', 'g') ILIKE ${needle})
    AND ${status === 'all' ? sql`true` : status === 'active' ? sql`u."disabledAt" IS NULL` : sql`u."disabledAt" IS NOT NULL`}`);
}

export async function findAccount(studentNumber: string): Promise<AccountRow | undefined> {
  return (await accountRows(sql`lower(u."studentNumber") = ${studentNumberKey(normalizeStudentNumber(studentNumber))}`))[0];
}

function accountRows(where: ReturnType<typeof sql>): Promise<AccountRow[]> {
  return sql<AccountRow[]>`
    SELECT u.id, u."studentNumber", u."displayName", u.role, u."isAdmin", u."disabledAt",
           ARRAY(
             SELECT jsonb_build_object('id', c.id, 'name', c.name) FROM enrollments e JOIN courses c ON c.id = e."courseId"
             WHERE e."userId" = u.id ORDER BY c."createdAt" DESC
           ) AS courses
    FROM users u WHERE ${where}
    ORDER BY u."studentNumber" LIMIT ${ACCOUNT_SEARCH_LIMIT + 1}`;
}

// What the API says about a user: never the password hash or the initial
// password.
export function toPublicUser(user: User) {
  return {
    id: user.id,
    studentNumber: user.studentNumber,
    displayName: user.displayName,
    role: user.role,
    createdAt: user.createdAt,
    mustChangePassword: user.mustChangePassword,
    isAdmin: user.isAdmin,
  };
}
