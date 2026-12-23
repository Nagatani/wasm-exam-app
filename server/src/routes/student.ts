import { z } from '../lib/schema.ts';
import { sql } from '../lib/db.ts';
import type { TaskDraft } from '../lib/dbTypes.ts';
import { requireAuth } from '../middleware/auth.ts';
import {
  findActivityAttempt,
  findStudentExamTask,
  saveDraft,
  getAttemptReview,
  getStudentExam,
  getStudentResult,
  listStudentExams,
  startAttempt,
  submitAttempt,
} from '../lib/studentExams.ts';
import { runAndJudge } from '../lib/execution.ts';
import { codeField } from '../lib/judgeLimits.ts';
import { getStudentResultTask } from '../lib/studentResultDetail.ts';
import { studentAnnouncements } from '../lib/announcements.ts';
import { createRouter, parseRequest } from '../lib/http.ts';
import { activityBatchSchema, recordActivity } from '../lib/activityLog.ts';

export const studentRouter = createRouter();

studentRouter.use(requireAuth);

// ---------------------------------------------------------------------------
// Exam listing / entry
// ---------------------------------------------------------------------------

studentRouter.get('/exams', async (req, res) => {
  res.json(await listStudentExams(req.user!.id));
});

// お知らせ for the dashboard (lib/announcements.ts).
studentRouter.get('/announcements', async (req, res) => {
  res.json({ announcements: await studentAnnouncements(req.user!.id) });
});

// Begin a new attempt (or resume the in-progress one). Explicit action — not a
// side effect of viewing the exam — so merely opening the dashboard never
// burns an attempt.
studentRouter.post('/exams/:examId/attempts', async (req, res) => {
  const { created, attempt } = await startAttempt(req.params.examId, req.user!.id);
  res.status(created ? 201 : 200).json({ attempt });
});

// Read-only view for a student taking (or about to take) the exam. Never shows
// a previous attempt's evaluation (decision 2026-09-10).
studentRouter.get('/exams/:examId', async (req, res) => {
  res.json(await getStudentExam(req.params.examId, req.user!.id));
});

// ---------------------------------------------------------------------------
// Task + draft
// ---------------------------------------------------------------------------

studentRouter.get('/tasks/:taskId', async (req, res) => {
  const userId = req.user!.id;
  const { task, attempt } = await findStudentExamTask(req.params.taskId, userId);
  const [draft] = await sql<TaskDraft[]>`
    SELECT * FROM task_drafts WHERE "attemptId" = ${attempt.id} AND "taskId" = ${task.id}`;

  res.json({
    task: {
      id: task.id,
      examId: task.examId,
      order: task.order,
      title: task.title,
      statementMarkdown: task.statementMarkdown,
      language: task.language,
      starterCode: task.starterCode,
      points: task.points,
      // 入力補完 in the editor (the exam's setting).
      editorCompletion: task.editorCompletion,
      // Hidden (non-sample) test cases expose only `input`.
      testCases: task.testCases.map((tc) => ({
        id: tc.id,
        input: tc.input,
        order: tc.order,
        isSample: tc.isSample,
        expectedOutput: tc.isSample ? tc.expectedOutput : undefined,
      })),
    },
    draft: draft
      ? {
          code: draft.code,
          keystrokeCount: draft.keystrokeCount,
          pasteCount: draft.pasteCount,
          pastedCharCount: draft.pastedCharCount,
          timeSpentSeconds: draft.timeSpentSeconds,
        }
      : null,
  });
});

const DRAFT_GRACE_MS = 10_000;

const draftSchema = z.object({
  code: codeField,
  keystrokeCount: z.number().int().nonnegative(),
  pasteCount: z.number().int().nonnegative(),
  pastedCharCount: z.number().int().nonnegative(),
  timeSpentSeconds: z.number().int().nonnegative(),
});

studentRouter.put('/tasks/:taskId/draft', async (req, res) => {
  const userId = req.user!.id;
  const input = parseRequest(draftSchema, req.body);

  // The save the client sends at time-up may arrive just after the deadline.
  const { task, attempt } = await findStudentExamTask(req.params.taskId, userId, DRAFT_GRACE_MS);
  const draft = await saveDraft(attempt.id, task.id, input);
  res.json({ ok: true, updatedAt: draft.updatedAt });
});

// 操作の記録 (lib/activityLog.ts): the task page's batch of copies, pastes
// and leaving the page. Accepted until shortly after the attempt ended.
studentRouter.post('/tasks/:taskId/activity', async (req, res) => {
  const userId = req.user!.id;
  const batch = parseRequest(activityBatchSchema, req.body);
  const { examId, attemptId } = await findActivityAttempt(req.params.taskId, userId);
  await recordActivity({ studentId: userId, examId, taskId: req.params.taskId, attemptId }, batch);
  res.json({ ok: true });
});

// Ephemeral "run" (preview) — judges but never persists. The task fixes the
// language, so the body carries no language field (lib/execution.ts
// runAndJudge, shared with practice mode's run and submit).
studentRouter.post('/tasks/:taskId/run', async (req, res) => {
  const { task } = await findStudentExamTask(req.params.taskId, req.user!.id);
  res.json(await runAndJudge(req, res, task, req.user!.id, { previewOnly: true }));
});

// ---------------------------------------------------------------------------
// Final submission (finalize the current attempt)
// ---------------------------------------------------------------------------

// The review page before the final submit: per task, whether it has a saved
// draft (and its code, to spot unsaved local edits). 404 if there is no in-progress attempt; 409 if the deadline passed and it
// was auto-finalized as a result of this call.
studentRouter.get('/exams/:examId/attempt', async (req, res) => {
  res.json(await getAttemptReview(req.params.examId, req.user!.id));
});

// Final submit: lock the attempt now (submit time = this click) and grade
// every drafted task on the judge in the background (lib/grading.ts). The
// body is ignored — the saved drafts are what gets graded.
studentRouter.post('/exams/:examId/submit', async (req, res) => {
  res.status(202).json(await submitAttempt(req.params.examId, req.user!.id));
});

// Latest SUBMITTED attempt's result — the exam's finished/summary page.
studentRouter.get('/exams/:examId/result', async (req, res) => {
  res.json(await getStudentResult(req.params.examId, req.user!.id));
});

// One task's detail of that result, once the teacher released it.
studentRouter.get('/exams/:examId/result/tasks/:taskId', async (req, res) => {
  res.json(await getStudentResultTask(req.params.examId, req.params.taskId, req.user!.id));
});
