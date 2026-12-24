import { sql } from './db.ts';
import { notFound } from './http.ts';

// A teacher's comment on one practice submission (practice_feedback).

/** Empty removes it. Returns what is stored now. */
export async function setPracticeFeedback(
  examId: string,
  submissionId: string,
  text: string,
  authorId: string,
): Promise<string | null> {
  const [submission] = await sql`
    SELECT 1 FROM practice_submissions p JOIN tasks t ON t.id = p."taskId"
    WHERE p.id = ${submissionId} AND t."examId" = ${examId}`;
  if (!submission) throw notFound('提出が見つかりません。');
  const comment = text.trim();
  if (!comment) {
    await sql`DELETE FROM practice_feedback WHERE "practiceSubmissionId" = ${submissionId}`;
    return null;
  }
  await sql`
    INSERT INTO practice_feedback ("practiceSubmissionId", comment, "authorId")
    VALUES (${submissionId}, ${comment}, ${authorId})
    ON CONFLICT ("practiceSubmissionId") DO UPDATE SET comment = EXCLUDED.comment, "authorId" = EXCLUDED."authorId"`;
  return comment;
}

/** The comments on one student's submissions to a task, the latest submission first. */
export function practiceComments(taskId: string, studentId: string) {
  return sql<{ submissionId: string; submittedAt: Date; comment: string }[]>`
    SELECT p.id AS "submissionId", p."submittedAt", f.comment
    FROM practice_feedback f JOIN practice_submissions p ON p.id = f."practiceSubmissionId"
    WHERE p."taskId" = ${taskId} AND p."studentId" = ${studentId}
    ORDER BY p."submittedAt" DESC, p.id`;
}
