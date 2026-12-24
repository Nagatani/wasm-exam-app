import { z } from '../lib/schema.ts';
import { sql } from '../lib/db.ts';
import type { TaskDraft } from '../lib/dbTypes.ts';
import { requireAuth } from '../middleware/auth.ts';
import {
  attemptView,
  findActivityAttempt,
  findStudentExamTask,
  saveDraft,
  getAttemptReview,
  getExamLive,
  getStudentExam,
  getStudentResult,
  listStudentExams,
  startAttempt,
  studentTaskView,
  submitAttempt,
  assertNotTakingExam,
} from '../lib/studentExams.ts';
import { recordDevice } from '../lib/attemptDevices.ts';
import { runAndJudge } from '../lib/execution.ts';
import { createClaim } from '../lib/codeClaims.ts';
import { codeField } from '../lib/judgeLimits.ts';
import { getStudentResultTask } from '../lib/studentResultDetail.ts';
import { studentCodeExport } from '../lib/studentCodeExport.ts';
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
// 自分のコードを保存; no courseId = the exams for every student.
studentRouter.get('/my-code', async (req, res) => {
  const courseId = typeof req.query.courseId === 'string' ? req.query.courseId : '';
  res.json(await studentCodeExport(courseId || null, req.user!.id));
});

// Whether 自由に試す may be opened now; the page itself needs nothing from here.
studentRouter.get('/playground', async (req, res) => {
  await assertNotTakingExam(req.user!.id);
  res.json({ ok: true });
});

studentRouter.get('/announcements', async (req, res) => {
  res.json({ announcements: await studentAnnouncements(req.user!.id) });
});

// Begin a new attempt (or resume the in-progress one). Explicit action — not a
// side effect of viewing the exam — so merely opening the dashboard never
// burns an attempt.
const startSchema = z.object({ startCode: z.string().max(200).optional() });

studentRouter.post('/exams/:examId/attempts', async (req, res) => {
  const { startCode } = parseRequest(startSchema, req.body);
  const { created, attempt } = await startAttempt(req.params.examId, req.user!.id, startCode);
  await recordDevice(req, req.params.examId);
  res.status(created ? 201 : 200).json({ attempt });
});

// Read-only view for a student taking (or about to take) the exam. Never shows
// a previous attempt's evaluation (decision 2026-09-10).
studentRouter.get('/exams/:examId', async (req, res) => {
  res.json(await getStudentExam(req.params.examId, req.user!.id));
});

// Polled by the answering pages: messages, deadline, corrected statements.
studentRouter.get('/exams/:examId/live', async (req, res) => {
  await recordDevice(req, req.params.examId);
  res.json(await getExamLive(req.params.examId, req.user!.id));
});

// ---------------------------------------------------------------------------
// Task + draft
// ---------------------------------------------------------------------------

studentRouter.get('/tasks/:taskId', async (req, res) => {
  const userId = req.user!.id;
  const { task, attempt } = await findStudentExamTask(req.params.taskId, userId);
  await recordDevice(req, task.examId);
  const [draft] = await sql<TaskDraft[]>`
    SELECT * FROM task_drafts WHERE "attemptId" = ${attempt.id} AND "taskId" = ${task.id}`;

  res.json({
    ...studentTaskView(task),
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

const draftSchema = z.object({
  code: codeField,
  keystrokeCount: z.number().int().nonnegative(),
  pasteCount: z.number().int().nonnegative(),
  pastedCharCount: z.number().int().nonnegative(),
  timeSpentSeconds: z.number().int().nonnegative(),
  expectedCode: z.string().nullable().optional(),
});

studentRouter.put('/tasks/:taskId/draft', async (req, res) => {
  const userId = req.user!.id;
  const { expectedCode, ...input } = parseRequest(draftSchema, req.body);

  // The save the client sends at time-up may arrive just after the deadline
  // (lib/attempts.ts DRAFT_GRACE_MS).
  const { task, attempt } = await findStudentExamTask(req.params.taskId, userId);
  await recordDevice(req, task.examId);
  const { draft, conflict } = await saveDraft(attempt.id, task.id, input, expectedCode);
  if (conflict) {
    const { code, updatedAt, keystrokeCount, pasteCount, pastedCharCount, timeSpentSeconds } = draft;
    res.status(409).json({
      error: 'この問題は、別の画面でも編集されています。',
      draft: { code, updatedAt, keystrokeCount, pasteCount, pastedCharCount, timeSpentSeconds },
    });
    return;
  }
  // The page learns about a time extension or a corrected task at once from
  // its own autosaves (and otherwise from /live).
  const { deadline } = await attemptView(attempt.id);
  res.json({
    ok: true,
    updatedAt: draft.updatedAt,
    deadline,
    serverNow: new Date(),
    taskVersion: studentTaskView(task).taskVersion,
  });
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
  await recordDevice(req, task.examId);
  res.json(await runAndJudge(req, res, task, req.user!.id, { previewOnly: true }));
});

// ---------------------------------------------------------------------------
// Final submission (finalize the current attempt)
// ---------------------------------------------------------------------------

// The review page before the final submit: per task, whether it has a saved
// draft (and its code, to spot unsaved local edits). 404 if there is no in-progress attempt; 409 if the deadline passed and it
// was auto-finalized as a result of this call.
studentRouter.get('/exams/:examId/attempt', async (req, res) => {
  await recordDevice(req, req.params.examId);
  res.json(await getAttemptReview(req.params.examId, req.user!.id));
});

// Final submit: lock the attempt now (submit time = this click) and grade
// every drafted task on the judge in the background (lib/grading.ts). The
// body is ignored — the saved drafts are what gets graded.
studentRouter.post('/exams/:examId/submit', async (req, res) => {
  await recordDevice(req, req.params.examId);
  res.status(202).json(await submitAttempt(req.params.examId, req.user!.id));
});

// Latest SUBMITTED attempt's result — the exam's finished/summary page.
studentRouter.get('/exams/:examId/result', async (req, res) => {
  res.json(await getStudentResult(req.params.examId, req.user!.id));
});

// 未保存コードの申告 (lib/codeClaims.ts): code left in the browser when the
// attempt ended, for the teacher to decide on.
const claimSchema = z.object({
  attemptId: z.string(),
  taskId: z.string(),
  code: codeField.refine((code) => code.trim() !== '', { message: 'コードが空です。' }),
  note: z.string().trim().max(500, '説明は500文字以内で入力してください。').default(''),
  savedAt: z.coerce.date(),
});

studentRouter.post('/exams/:examId/code-claims', async (req, res) => {
  await createClaim(req.params.examId, req.user!.id, parseRequest(claimSchema, req.body));
  res.status(201).json({ ok: true });
});

// One task's detail of that result, once the teacher released it.
studentRouter.get('/exams/:examId/result/tasks/:taskId', async (req, res) => {
  res.json(await getStudentResultTask(req.params.examId, req.params.taskId, req.user!.id));
});
