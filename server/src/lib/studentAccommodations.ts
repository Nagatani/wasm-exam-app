import { recordAudit, type Actor } from './auditLog.ts';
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
export async function setExtraAttempts(actor: Actor, examId: string, studentId: string, extraAttempts: number) {
  const exam = await requireExamAndStudent(examId, studentId);
  if (exam.maxAttempts === null && extraAttempts > 0) {
    throw new HttpError(400, 'この試験は受験回数が無制限のため、追加は不要です。');
  }
  await sql.begin(async (tx) => {
    const [old] = await tx<{ value: number }[]>`
      SELECT "extraAttempts" AS value FROM exam_attempt_grants WHERE "examId" = ${examId} AND "studentId" = ${studentId}`;
    const before = old?.value ?? 0;
    if (before === extraAttempts) return;
    if (extraAttempts === 0) {
      await tx`DELETE FROM exam_attempt_grants WHERE "examId" = ${examId} AND "studentId" = ${studentId}`;
    } else {
      await tx`
        INSERT INTO exam_attempt_grants ("examId", "studentId", "extraAttempts")
        VALUES (${examId}, ${studentId}, ${extraAttempts})
        ON CONFLICT ("examId", "studentId") DO UPDATE SET "extraAttempts" = EXCLUDED."extraAttempts"`;
    }
    await recordAudit(tx, actor, {
      action: 'EXTRA_ATTEMPTS',
      examId,
      userId: studentId,
      detail: `追加 ${before}回 → ${extraAttempts}回`,
    });
  });
}

// Time accommodation: extra minutes added to the student's time limit and
// personal closesAt. 0 removes it.
export async function setTimeExtension(actor: Actor, examId: string, studentId: string, extraMinutes: number) {
  await requireExamAndStudent(examId, studentId);
  await sql.begin(async (tx) => {
    const [old] = await tx<{ value: number }[]>`
      SELECT "extraMinutes" AS value FROM exam_time_extensions WHERE "examId" = ${examId} AND "studentId" = ${studentId}`;
    const before = old?.value ?? 0;
    if (before === extraMinutes) return;
    if (extraMinutes === 0) {
      await tx`DELETE FROM exam_time_extensions WHERE "examId" = ${examId} AND "studentId" = ${studentId}`;
    } else {
      await tx`
        INSERT INTO exam_time_extensions ("examId", "studentId", "extraMinutes")
        VALUES (${examId}, ${studentId}, ${extraMinutes})
        ON CONFLICT ("examId", "studentId") DO UPDATE SET "extraMinutes" = EXCLUDED."extraMinutes"`;
    }
    await recordAudit(tx, actor, {
      action: 'TIME_EXTENSION',
      examId,
      userId: studentId,
      detail: `延長 ${before}分 → ${extraMinutes}分`,
    });
  });
}

// "差し戻し": wipes a student's attempts at this exam back to never-took-it —
// every Submission plus the ExamAttempt rows (drafts cascade), so the
// countdown restarts from scratch next time. Irreversible: the one sanctioned
// break of submission immutability besides regrade.
export async function resetStudentResults(actor: Actor, examId: string, studentId: string) {
  const [exam] = await sql`SELECT 1 FROM exams WHERE id = ${examId}`;
  if (!exam) throw notFound('試験が見つかりません。');
  const [student] = await sql<{ role: string }[]>`SELECT role FROM users WHERE id = ${studentId}`;
  if (!student || student.role !== 'STUDENT') throw notFound('生徒が見つかりません。');

  await sql.begin(async (tx) => {
    const submissions = await tx`DELETE FROM submissions WHERE "examId" = ${examId} AND "studentId" = ${studentId}`;
    const attempts = await tx<{ attemptNumber: number; score: number | null }[]>`
      DELETE FROM exam_attempts WHERE "examId" = ${examId} AND "studentId" = ${studentId}
      RETURNING "attemptNumber", score`;
    if (attempts.length === 0 && submissions.count === 0) return;
    const scores = [...attempts]
      .sort((a, b) => a.attemptNumber - b.attemptNumber)
      .map((a) => `${a.attemptNumber}回目 ${a.score === null ? '未採点' : `${a.score}点`}`);
    await recordAudit(tx, actor, {
      action: 'RESULTS_RESET',
      examId,
      userId: studentId,
      detail: `受験 ${attempts.length}件を削除（${scores.join('、')}）`,
    });
  });
}
