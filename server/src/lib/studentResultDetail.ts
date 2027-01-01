import { sql } from './db.ts';
import type { Solution, Submission, SubmissionFeedback, Task, TestCase } from './dbTypes.ts';
import type { PerTestCaseResult } from './judge.ts';
import { withFiles } from '../../../shared/taskFiles.js';
import { HttpError, notFound } from './http.ts';
import { accommodationFor, effectiveMaxAttempts, maybeSettleAttempt, studentWindow } from './attempts.ts';
import { ordersForStudent } from './taskOrder.ts';
import { examVisibleTo } from './visibility.ts';
import { assertNotTakingExam, attemptsOf, canStartAnother, publishedExam } from './studentExams.ts';

// One task of a student's latest submitted exam attempt, once the teacher has
// released the results (exams.resultsReleased): the statement, the student's
// own code, each test case's verdict and the teacher's comment
// (GET /api/student/exams/:examId/result/tasks/:taskId).
//
// What it never shows: a hidden test case's input, expected output or the
// student's actual output on it (an AC output *is* the expected output) — only
// its verdict and the non-revealing WA hint. Samples show all three, as they
// did during the exam.
//
// The one student-facing read of `solutions` (the other student routes never
// touch it): the model solution, only when the teacher has also released
// solutions (exams.solutionsReleased) *and* this student can't start another
// attempt (closed, or no attempts left), so it can't be carried into a retake.
export async function getStudentResultTask(examId: string, taskId: string, userId: string) {
  const exam = await publishedExam(examId);
  if (!exam || !(await examVisibleTo(exam.courseId, userId))) {
    throw notFound('試験が見つかりません。');
  }

  let attempts = await attemptsOf(exam.id, userId);
  if (attempts[0]?.status === 'IN_PROGRESS' && (await maybeSettleAttempt(attempts[0].id))) {
    attempts = await attemptsOf(exam.id, userId);
  }
  if (attempts.some((a) => a.status === 'IN_PROGRESS')) {
    throw new HttpError(409, '受験中は結果の詳細を見られません。');
  }
  if (attempts[0]?.status === 'GRADING') {
    throw new HttpError(409, '採点が終わるまでお待ちください。');
  }
  await assertNotTakingExam(userId); // another exam
  const latest = attempts.find((a) => a.status === 'SUBMITTED');
  if (!latest) throw notFound('提出済みの受験がありません。');
  if (!exam.resultsReleased || exam.scoresHeld) throw new HttpError(403, '結果の詳細はまだ公開されていません。');

  const [task] = await sql<Task[]>`SELECT * FROM tasks WHERE id = ${taskId} AND "examId" = ${exam.id}`;
  if (!task) throw notFound('問題が見つかりません。');

  const testCases = await sql<TestCase[]>`
    SELECT * FROM test_cases WHERE "taskId" = ${task.id} ORDER BY "order", id`;
  const [submission] = await sql<Submission[]>`
    SELECT * FROM submissions WHERE "attemptId" = ${latest.id} AND "taskId" = ${task.id}`;
  const [feedback] = submission
    ? await sql<SubmissionFeedback[]>`SELECT * FROM submission_feedback WHERE "submissionId" = ${submission.id}`
    : [];

  const results = new Map(
    ((submission?.results ?? []) as PerTestCaseResult[]).map((r) => [r.testCaseId, r]),
  );

  const finishedCount = attempts.filter((a) => a.status === 'SUBMITTED' || a.status === 'GRADING').length;
  const own = await accommodationFor(exam.id, userId);
  const maxAttempts = effectiveMaxAttempts(exam.maxAttempts, own.extraAttempts);
  const canRetake = studentWindow(exam, own).open && canStartAnother(maxAttempts, finishedCount);

  let solution: { language: Solution['language']; code: string } | null = null;
  let solutionState: 'available' | 'not-released' | 'after-attempts' | 'none' = 'not-released';
  if (exam.solutionsReleased) {
    if (canRetake) {
      solutionState = 'after-attempts';
    } else {
      const [row] = await sql<Solution[]>`
        SELECT * FROM solutions WHERE "taskId" = ${task.id} AND language = ${task.language}`;
      solution = row ? { language: row.language, code: row.code } : null;
      solutionState = row ? 'available' : 'none';
    }
  }

  return {
    exam: { id: exam.id, title: exam.title },
    attemptNumber: latest.attemptNumber,
    task: {
      id: task.id,
      order: (await ordersForStudent([exam.id], userId)).get(task.id) ?? task.order,
      title: task.title,
      statementMarkdown: task.statementMarkdown,
      language: task.language,
      points: task.points,
    },
    submitted: !!submission,
    overallStatus: submission?.overallStatus ?? null,
    score: submission?.score ?? 0,
    code: submission?.code ?? null,
    feedback: feedback?.comment ?? null,
    testCases: testCases.map((tc, i) => {
      const r = results.get(tc.id);
      const base = {
        number: i + 1,
        isSample: tc.isSample,
        status: r?.status ?? null,
        timeMs: r?.timeMs ?? null,
        hint: r?.hint ?? null,
      };
      return tc.isSample
        ? {
            ...base,
            input: withFiles(tc.input, tc.files),
            expectedOutput: withFiles(tc.expectedOutput, tc.expectedFiles),
            actualOutput: r ? withFiles(r.actualOutput, r.files) : null,
          }
        : { ...base, input: null, expectedOutput: null, actualOutput: null };
    }),
    solutionState,
    solution,
  };
}
