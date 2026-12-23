// Deleting authored content that students may already have answered: what goes
// with it (for the confirmation dialog), and keeping the scores consistent.
import { sql } from './db.ts';
import { notFound } from './http.ts';
import { closeTaskOrderGaps } from './taskQueries.ts';

export interface DeletionImpact {
  /** Students with a submission, or an attempt / draft in progress. */
  students: number;
  /** Exam and practice submissions deleted along with it. */
  submissions: number;
}

export async function examDeletionImpact(examId: string): Promise<DeletionImpact> {
  const [impact] = await sql<DeletionImpact[]>`
    SELECT
      (SELECT count(*)::int FROM (
        SELECT "studentId" FROM exam_attempts WHERE "examId" = ${examId}
        UNION
        SELECT p."studentId" FROM practice_submissions p JOIN tasks t ON t.id = p."taskId" WHERE t."examId" = ${examId}
      ) s) AS students,
      (SELECT count(*)::int FROM submissions WHERE "examId" = ${examId})
      + (SELECT count(*)::int FROM practice_submissions p JOIN tasks t ON t.id = p."taskId"
         WHERE t."examId" = ${examId}) AS submissions`;
  return impact!;
}

export async function taskDeletionImpact(taskId: string): Promise<DeletionImpact> {
  const [impact] = await sql<DeletionImpact[]>`
    SELECT
      (SELECT count(*)::int FROM (
        SELECT "studentId" FROM submissions WHERE "taskId" = ${taskId}
        UNION
        SELECT "studentId" FROM practice_submissions WHERE "taskId" = ${taskId}
        UNION
        SELECT a."studentId" FROM task_drafts d JOIN exam_attempts a ON a.id = d."attemptId" WHERE d."taskId" = ${taskId}
      ) s) AS students,
      (SELECT count(*)::int FROM submissions WHERE "taskId" = ${taskId})
      + (SELECT count(*)::int FROM practice_submissions WHERE "taskId" = ${taskId}) AS submissions`;
  return impact!;
}

// Deletes a task (its submissions cascade), takes its points out of the graded
// attempts' stored totals, and closes the gap in the numbering.
export async function deleteTask(taskId: string): Promise<void> {
  await sql.begin(async (tx) => {
    const affected = await tx<{ attemptId: string }[]>`
      SELECT DISTINCT "attemptId" FROM submissions WHERE "taskId" = ${taskId} AND "attemptId" IS NOT NULL`;
    const [task] = await tx<{ examId: string }[]>`DELETE FROM tasks WHERE id = ${taskId} RETURNING "examId"`;
    if (!task) throw notFound('問題が見つかりません。');
    if (affected.length > 0) {
      await tx`
        UPDATE exam_attempts a
        SET score = (SELECT COALESCE(sum(s.score), 0)::int FROM submissions s WHERE s."attemptId" = a.id)
        WHERE a.id IN ${tx(affected.map((r) => r.attemptId))} AND a.status = 'SUBMITTED'`;
    }
    await closeTaskOrderGaps(tx, task.examId);
  });
}
