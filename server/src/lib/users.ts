import { sql } from './db.ts';
import type { User } from './dbTypes.ts';

// The account a 学籍番号 (student / staff ID) belongs to, if any.
export async function findUserByStudentNumber(studentNumber: string): Promise<User | undefined> {
  const [user] = await sql<User[]>`SELECT * FROM users WHERE "studentNumber" = ${studentNumber}`;
  return user;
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
