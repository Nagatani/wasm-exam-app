import { sql } from './db.ts';
import type { Exam, Language } from './dbTypes.ts';
import { listedStudents } from './audience.ts';
import { notFound } from './http.ts';

// GET /api/exams/:examId/tasks/:taskId/submitted-codes — every student's
// newest submitted code for one task (an exam's latest submitted attempt), for
// 似ている提出 (src/lib/similarCode.ts), which compares them in the browser.
export async function submittedCodes(examId: string, taskId: string) {
  const [row] = await sql<(Exam & { language: Language; starterCode: string | null })[]>`
    SELECT e.*, t.language, t."starterCode" FROM exams e JOIN tasks t ON t."examId" = e.id
    WHERE e.id = ${examId} AND t.id = ${taskId}`;
  if (!row) throw notFound('問題が見つかりません。');
  const codes =
    row.mode === 'PRACTICE'
      ? await sql<{ studentId: string; code: string }[]>`
          SELECT DISTINCT ON ("studentId") "studentId", code FROM practice_submissions
          WHERE "taskId" = ${taskId} ORDER BY "studentId", "submittedAt" DESC, id DESC`
      : await sql<{ studentId: string; code: string }[]>`
          SELECT s."studentId", s.code FROM submissions s
          JOIN (
            SELECT DISTINCT ON ("studentId") id FROM exam_attempts
            WHERE "examId" = ${examId} AND status = 'SUBMITTED' ORDER BY "studentId", "attemptNumber" DESC
          ) a ON a.id = s."attemptId"
          WHERE s."taskId" = ${taskId}`;
  const byStudent = new Map(codes.map((c) => [c.studentId, c.code]));
  return {
    language: row.language,
    starterCode: row.starterCode ?? '',
    submissions: (await listedStudents(sql, row)).flatMap(({ id, studentNumber, displayName }) => {
      const code = byStudent.get(id);
      return code === undefined ? [] : [{ studentId: id, studentNumber, displayName, code }];
    }),
  };
}
