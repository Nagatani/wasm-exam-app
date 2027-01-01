import { sql } from './db.ts';
import type { Exam, ExamAttempt, Submission, SubmissionFeedback } from './dbTypes.ts';
import { examTasksWithTestCases } from './taskQueries.ts';
import { notFound } from './http.ts';
import { attemptActivity } from './activityLog.ts';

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
  const [examRow] = await sql<Exam[]>`SELECT * FROM exams WHERE id = ${examId}`;
  if (!examRow) throw notFound('試験が見つかりません。');
  const exam = { ...examRow, tasks: await examTasksWithTestCases(sql, examId) };

  const submittedAttempts = await sql<ExamAttempt[]>`
    SELECT * FROM exam_attempts
    WHERE "examId" = ${examId} AND "studentId" = ${studentId} AND status = 'SUBMITTED'
    ORDER BY "attemptNumber"`;
  const attempts = submittedAttempts.map((a) => ({
    id: a.id,
    feedback: a.feedback,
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
    return { attemptNumber: null, latestAttemptNumber, attempts, tasks: [], activity: [] };
  }

  const submissions = await sql<Submission[]>`SELECT * FROM submissions WHERE "attemptId" = ${attempt.id}`;
  const byTask = new Map(submissions.map((s) => [s.taskId, s]));
  const feedback = submissions.length
    ? await sql<SubmissionFeedback[]>`
        SELECT * FROM submission_feedback WHERE "submissionId" IN ${sql(submissions.map((s) => s.id))}`
    : [];
  const feedbackBySubmission = new Map(feedback.map((f) => [f.submissionId, f.comment]));
  // 操作の記録 of this attempt, per task (lib/activityLog.ts).
  const activity = await attemptActivity(attempt.id);

  return {
    attemptNumber: attempt.attemptNumber,
    latestAttemptNumber,
    attempts,
    activity,
    tasks: exam.tasks.map((t) => {
      const s = byTask.get(t.id);
      return {
        taskId: t.id,
        title: t.title,
        order: t.order,
        points: t.points,
        language: t.language,
        submitted: !!s,
        // Graded with settings the task no longer has: the results beside
        // today's test cases may not add up.
        stale: !!s && t.gradingChangedAt !== null && s.gradedAt < t.gradingChangedAt,
        submissionId: s?.id ?? null,
        feedback: (s && feedbackBySubmission.get(s.id)) ?? null,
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
          files: tc.files,
          expectedFiles: tc.expectedFiles,
          isSample: tc.isSample,
        })),
      };
    }),
  };
}

// PUT /api/exams/:examId/attempts/:attemptId/feedback: 講評, the comment on
// the whole attempt (trimmed; empty deletes it).
export async function setAttemptFeedback(examId: string, attemptId: string, comment: string): Promise<string | null> {
  const feedback = comment.trim() || null;
  const { count } = await sql`
    UPDATE exam_attempts SET "feedbackAt" = now(), feedback = ${feedback}
    WHERE id = ${attemptId} AND "examId" = ${examId} AND status = 'SUBMITTED'`;
  if (count === 0) throw notFound('提出済みの受験が見つかりません。');
  return feedback;
}

// PUT /api/exams/:examId/submissions/:submissionId/feedback: the comment the
// student sees on their result page (trimmed; empty deletes it).
export async function setSubmissionFeedback(
  examId: string,
  submissionId: string,
  comment: string,
  authorId: string,
): Promise<string | null> {
  const [submission] = await sql<Submission[]>`
    SELECT * FROM submissions WHERE id = ${submissionId} AND "examId" = ${examId}`;
  if (!submission) throw notFound('提出が見つかりません。');
  const text = comment.trim();
  if (!text) {
    await sql`DELETE FROM submission_feedback WHERE "submissionId" = ${submissionId}`;
    return null;
  }
  await sql`
    INSERT INTO submission_feedback ("submissionId", comment, "authorId")
    VALUES (${submissionId}, ${text}, ${authorId})
    ON CONFLICT ("submissionId") DO UPDATE SET comment = EXCLUDED.comment, "authorId" = EXCLUDED."authorId"`;
  return text;
}
