import { sql } from './db.ts';
import type { Exam, User } from './dbTypes.ts';
import { HttpError, notFound } from './http.ts';

// Per-student adjustments a teacher makes from the results page.

async function requireExamAndStudent(examId: string, studentId: string) {
  const [exam] = await sql<Exam[]>`SELECT * FROM exams WHERE id = ${examId}`;
  const [student] = await sql<User[]>`SELECT * FROM users WHERE id = ${studentId}`;
  if (!exam || !student || student.role !== 'STUDENT') {
    throw notFound('試験または生徒が見つかりません。');
  }
  return exam;
}

// "もう1回受けさせる": extra attempts added to the exam's maxAttempts for this
// student only — unlike 差し戻し, their history stays. 0 removes the grant.
// Rejected for an unlimited-attempts exam, where it would mean nothing.
export async function setExtraAttempts(examId: string, studentId: string, extraAttempts: number) {
  const exam = await requireExamAndStudent(examId, studentId);
  if (exam.maxAttempts === null && extraAttempts > 0) {
    throw new HttpError(400, 'この試験は受験回数が無制限のため、追加は不要です。');
  }
  if (extraAttempts === 0) {
    await sql`DELETE FROM exam_attempt_grants WHERE "examId" = ${examId} AND "studentId" = ${studentId}`;
  } else {
    await sql`
      INSERT INTO exam_attempt_grants ("examId", "studentId", "extraAttempts")
      VALUES (${examId}, ${studentId}, ${extraAttempts})
      ON CONFLICT ("examId", "studentId") DO UPDATE SET "extraAttempts" = EXCLUDED."extraAttempts"`;
  }
}

// Time accommodation: extra minutes added to the student's time limit and
// personal closesAt. 0 removes it.
export async function setTimeExtension(examId: string, studentId: string, extraMinutes: number) {
  await requireExamAndStudent(examId, studentId);
  if (extraMinutes === 0) {
    await sql`DELETE FROM exam_time_extensions WHERE "examId" = ${examId} AND "studentId" = ${studentId}`;
  } else {
    await sql`
      INSERT INTO exam_time_extensions ("examId", "studentId", "extraMinutes")
      VALUES (${examId}, ${studentId}, ${extraMinutes})
      ON CONFLICT ("examId", "studentId") DO UPDATE SET "extraMinutes" = EXCLUDED."extraMinutes"`;
  }
}

// "差し戻し": wipes a student's attempts at this exam back to never-took-it —
// every Submission plus the ExamAttempt rows (drafts cascade), so the
// countdown restarts from scratch next time. Irreversible: the one sanctioned
// break of submission immutability besides regrade.
export async function resetStudentResults(examId: string, studentId: string) {
  const [exam] = await sql`SELECT 1 FROM exams WHERE id = ${examId}`;
  if (!exam) throw notFound('試験が見つかりません。');
  const [student] = await sql<{ role: string }[]>`SELECT role FROM users WHERE id = ${studentId}`;
  if (!student || student.role !== 'STUDENT') throw notFound('生徒が見つかりません。');

  await sql.begin(async (tx) => {
    await tx`DELETE FROM submissions WHERE "examId" = ${examId} AND "studentId" = ${studentId}`;
    await tx`DELETE FROM exam_attempts WHERE "examId" = ${examId} AND "studentId" = ${studentId}`;
  });
}
