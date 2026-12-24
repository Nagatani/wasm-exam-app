import { sql } from './db.ts';
import type { ExamMode, Language, SubmissionStatus } from './dbTypes.ts';
import { notFound } from './http.ts';
import { assertNotTakingExam } from './studentExams.ts';
import { ordersForStudent } from './taskOrder.ts';
import { examVisibleTo } from './visibility.ts';

// 自分のコードを保存: what a student wrote in one course, to keep after it is
// archived. Of each practice task the last correct submission (else the last
// one) and their own note; of an exam the latest graded attempt, once its
// details are released. The statements only when the teacher allows it for the
// course; never a test case or a solution.

interface Row {
  examId: string;
  examTitle: string;
  mode: ExamMode;
  taskId: string;
  title: string;
  order: number;
  statement: string;
  language: Language;
  code: string | null;
  status: SubmissionStatus | null;
  submittedAt: Date | null;
  note: string | null;
}

export async function studentCodeExport(courseId: string | null, userId: string) {
  if (!(await examVisibleTo(courseId, userId))) throw notFound('クラスが見つかりません。');
  await assertNotTakingExam(userId);
  const [course] = courseId
    ? await sql<{ name: string; term: string | null; statementsInExport: boolean }[]>`
        SELECT name, term, "statementsInExport" FROM courses WHERE id = ${courseId}`
    : [];

  const rows = await sql<Row[]>`
    SELECT e.id AS "examId", e.title AS "examTitle", e.mode, t.id AS "taskId", t.title, t."order", t."statementMarkdown" AS statement,
      s.language, s.code, s.status, s."submittedAt", n.note
    FROM exams e
    JOIN tasks t ON t."examId" = e.id
    LEFT JOIN LATERAL (
      SELECT p.language, p.code, p."currentStatus" AS status, p."submittedAt" FROM practice_submissions p
      WHERE e.mode = 'PRACTICE' AND p."taskId" = t.id AND p."studentId" = ${userId}
      ORDER BY (p."currentStatus" = 'AC') DESC, p."submittedAt" DESC LIMIT 1
    ) s ON true
    LEFT JOIN practice_notes n ON n."taskId" = t.id AND n."studentId" = ${userId}
    WHERE e.mode = 'PRACTICE' AND e.status = 'PUBLISHED' AND (e."opensAt" IS NULL OR e."opensAt" <= now())
      AND e."courseId" IS NOT DISTINCT FROM ${courseId} AND (s.code IS NOT NULL OR n.note IS NOT NULL)
    UNION ALL
    SELECT e.id, e.title, e.mode, t.id, t.title, t."order", t."statementMarkdown",
      s.language, s.code, s."overallStatus", a."submittedAt", NULL
    FROM exams e
    JOIN LATERAL (
      SELECT id, status, "submittedAt" FROM exam_attempts
      WHERE "examId" = e.id AND "studentId" = ${userId} ORDER BY "attemptNumber" DESC LIMIT 1
    ) a ON a.status = 'SUBMITTED'
    JOIN submissions s ON s."attemptId" = a.id
    JOIN tasks t ON t.id = s."taskId"
    WHERE e.mode = 'EXAM' AND e.status = 'PUBLISHED' AND e."resultsReleased" AND NOT e."scoresHeld"
      AND e."courseId" IS NOT DISTINCT FROM ${courseId}
    ORDER BY "examTitle", "examId", "order"`;

  // Numbered and listed as the student saw them.
  const orders = await ordersForStudent([...new Set(rows.map((r) => r.examId))], userId);
  const exams = new Map<string, { title: string; mode: ExamMode; tasks: (Record<string, unknown> & { number: number })[] }>();
  for (const r of rows) {
    const exam = exams.get(r.examId) ?? { title: r.examTitle, mode: r.mode, tasks: [] };
    exams.set(r.examId, exam);
    exam.tasks.push({
      number: (orders.get(r.taskId) ?? r.order) + 1,
      title: r.title,
      statement: course?.statementsInExport ? r.statement : null,
      language: r.language,
      code: r.code,
      status: r.status,
      submittedAt: r.submittedAt,
      note: r.note,
    });
  }
  for (const exam of exams.values()) exam.tasks.sort((a, b) => a.number - b.number);
  return { course: course ? { name: course.name, term: course.term } : null, exams: [...exams.values()] };
}
