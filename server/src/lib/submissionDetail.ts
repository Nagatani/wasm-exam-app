import { prisma } from './prisma.ts';
import { notFound } from './http.ts';

// The submitted code + per-test-case outcomes of one student's *latest
// submitted attempt* — so a teacher can see why a submission got its verdict
// (GET /api/exams/:examId/students/:studentId/submission-detail). Mirrors
// getExamResults()'s "latest SUBMITTED attempt" rule by default;
// `requestedAttempt` (?attempt=N) selects an earlier SUBMITTED attempt instead
// (they're kept, only the latest one counts as the grade). `attempts` lists
// every SUBMITTED attempt so the UI can offer the choice.
export async function getSubmissionDetail(
  examId: string,
  studentId: string,
  requestedAttempt: unknown,
) {
  const exam = await prisma.exam.findUnique({
    where: { id: examId },
    include: {
      tasks: {
        orderBy: { order: 'asc' },
        include: { testCases: { orderBy: { order: 'asc' } } },
      },
    },
  });
  if (!exam) throw notFound('試験が見つかりません。');

  const submittedAttempts = await prisma.examAttempt.findMany({
    where: { examId, studentId, status: 'SUBMITTED' },
    orderBy: { attemptNumber: 'asc' },
  });
  const attempts = submittedAttempts.map((a) => ({
    attemptNumber: a.attemptNumber,
    score: a.score ?? 0,
    startedAt: a.startedAt,
    submittedAt: a.submittedAt,
  }));
  const latestAttemptNumber = submittedAttempts.at(-1)?.attemptNumber ?? null;

  let attempt = submittedAttempts.at(-1) ?? null;
  if (requestedAttempt !== undefined) {
    const requested = Number(requestedAttempt);
    attempt = submittedAttempts.find((a) => a.attemptNumber === requested) ?? null;
    if (!attempt) throw notFound('指定された回の提出済みの受験が見つかりません。');
  }
  if (!attempt) {
    return { attemptNumber: null, latestAttemptNumber, attempts, tasks: [] };
  }

  const submissions = await prisma.submission.findMany({ where: { attemptId: attempt.id } });
  const byTask = new Map(submissions.map((s) => [s.taskId, s]));

  return {
    attemptNumber: attempt.attemptNumber,
    latestAttemptNumber,
    attempts,
    tasks: exam.tasks.map((t) => {
      const s = byTask.get(t.id);
      return {
        taskId: t.id,
        title: t.title,
        order: t.order,
        points: t.points,
        language: t.language,
        submitted: !!s,
        overallStatus: s?.overallStatus ?? null,
        score: s?.score ?? 0,
        code: s?.code ?? null,
        keystrokeCount: s?.keystrokeCount ?? null,
        pasteCount: s?.pasteCount ?? null,
        pastedCharCount: s?.pastedCharCount ?? null,
        timeSpentSeconds: s?.timeSpentSeconds ?? null,
        results: s ? s.results : [],
        testCases: t.testCases.map((tc) => ({
          id: tc.id,
          order: tc.order,
          input: tc.input,
          expectedOutput: tc.expectedOutput,
          isSample: tc.isSample,
        })),
      };
    }),
  };
}
