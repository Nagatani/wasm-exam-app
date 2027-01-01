import { sql } from './db.ts';
import type { Exam, SubmissionStatus, TestCase } from './dbTypes.ts';
import { listedStudents } from './audience.ts';
import { withFiles } from '../../../shared/taskFiles.js';
import { notFound } from './http.ts';
import type * as Api from '../../../shared/apiTypes.js';

// GET /api/exams/:examId/tasks/:taskId/failures — where a class trips on one
// task: the verdicts, how each test case went, and the commonest wrong
// outputs. An exam's graded (latest submitted) attempts; of a practice set the
// newest submission of everyone who hasn't solved the task. Former enrollees
// don't count, as in the other figures. For teachers only.

const OUTPUT_CHARS = 2_000;
const OUTPUTS_SHOWN = 5;

export async function getTaskFailures(examId: string, taskId: string): Promise<Api.TaskFailures> {
  const [exam] = await sql<Exam[]>`
    SELECT e.* FROM exams e JOIN tasks t ON t."examId" = e.id WHERE e.id = ${examId} AND t.id = ${taskId}`;
  if (!exam) throw notFound('問題が見つかりません。');
  const rows = await sql<Pick<TestCase, 'id' | 'order' | 'isSample' | 'input' | 'expectedOutput' | 'files' | 'expectedFiles'>[]>`
    SELECT id, "order", "isSample", input, "expectedOutput", files, "expectedFiles"
    FROM test_cases WHERE "taskId" = ${taskId} ORDER BY "order", id`;
  // The files below the text, as in `outputs`.
  const testCases = rows.map(({ files, expectedFiles, ...tc }) => ({
    ...tc,
    input: withFiles(tc.input, files).slice(0, OUTPUT_CHARS),
    expectedOutput: withFiles(tc.expectedOutput, expectedFiles).slice(0, OUTPUT_CHARS),
  }));
  const students = (await listedStudents(sql, exam)).filter((s) => s.enrolled).map((s) => s.id);
  if (students.length === 0) {
    return { verdicts: [], testCases: testCases.map((tc) => ({ ...tc, ...NOTHING })) };
  }

  const judged =
    exam.mode === 'PRACTICE'
      ? sql`
          SELECT DISTINCT ON (p."studentId") p."studentId", p."currentStatus" AS status,
            COALESCE(p."regradedResults", p.results) AS results
          FROM practice_submissions p
          WHERE p."taskId" = ${taskId} AND p."studentId" IN ${sql(students)} AND NOT EXISTS (
            SELECT 1 FROM practice_submissions ok
            WHERE ok."taskId" = p."taskId" AND ok."studentId" = p."studentId" AND ok."currentStatus" = 'AC')
          ORDER BY p."studentId", p."submittedAt" DESC, p.id DESC`
      : sql`
          SELECT s."studentId", s."overallStatus" AS status, s.results
          FROM submissions s
          JOIN (
            SELECT DISTINCT ON ("studentId") id FROM exam_attempts
            WHERE "examId" = ${examId} AND status = 'SUBMITTED' AND "studentId" IN ${sql(students)}
            ORDER BY "studentId", "attemptNumber" DESC
          ) a ON a.id = s."attemptId"
          WHERE s."taskId" = ${taskId}`;
  const results = sql`
    SELECT j."studentId", r->>'testCaseId' AS id, r->>'status' AS status,
      -- Files as withFiles() writes them.
      CASE WHEN r ? 'files' THEN concat_ws(E'\\n', NULLIF(rtrim(r->>'actualOutput', E'\\n'), ''),
        (SELECT string_agg('【ファイル ' || (f->>'name') || E'】\\n' || COALESCE(f->>'content', '（作られていません）'), E'\\n' ORDER BY n)
          FROM jsonb_array_elements(r->'files') WITH ORDINALITY AS e(f, n)))
      ELSE r->>'actualOutput' END AS output
    FROM (${judged}) j, jsonb_array_elements(j.results) r`;

  const [verdicts, statuses, outputs] = await Promise.all([
    sql<{ status: SubmissionStatus; count: number }[]>`
      SELECT status, count(*)::int AS count FROM (${judged}) j GROUP BY status ORDER BY count(*) DESC, status`,
    sql<{ id: string; status: Api.TaskFailureStatus | 'AC'; count: number; studentIds: string[] }[]>`
      SELECT id, status, count(*)::int AS count, array_agg("studentId") AS "studentIds"
      FROM (${results}) x GROUP BY id, status ORDER BY count(*) DESC, status`,
    sql<{ id: string; output: string; count: number }[]>`
      SELECT id, output, count FROM (
        SELECT id, output, count(*)::int AS count,
          row_number() OVER (PARTITION BY id ORDER BY count(*) DESC, output) AS n
        FROM (
          SELECT id, left(rtrim(output, E' \r\n\t'), ${OUTPUT_CHARS}) AS output FROM (${results}) x WHERE status = 'WA'
        ) y GROUP BY id, output
      ) z WHERE n <= ${OUTPUTS_SHOWN} ORDER BY n`,
  ]);

  return {
    verdicts: [...verdicts],
    testCases: testCases.map((tc) => {
      const own = statuses.filter((s) => s.id === tc.id);
      const failed = own.filter((s) => s.status !== 'AC');
      return {
        ...tc,
        judged: own.reduce((n, s) => n + s.count, 0),
        passed: own.find((s) => s.status === 'AC')?.count ?? 0,
        failures: failed.map((s) => ({ status: s.status as Api.TaskFailureStatus, count: s.count })),
        failedStudentIds: failed.flatMap((s) => s.studentIds),
        wrongOutputs: outputs.filter((o) => o.id === tc.id).map(({ output, count }) => ({ output, count })),
      };
    }),
  };
}

const NOTHING = { judged: 0, passed: 0, failures: [], failedStudentIds: [], wrongOutputs: [] };
