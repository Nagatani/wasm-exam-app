import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth } from '../middleware/auth';
import {
  getAttemptReview,
  getStudentExam,
  getStudentResult,
  latestAttempt,
  listStudentExams,
  startAttempt,
  submitAttempt,
} from '../lib/studentExams';
import { MAX_CODE_LENGTH, runAndJudge } from '../lib/execution';
import { examVisibleTo } from '../lib/visibility';
import { createRouter, notFound } from '../lib/http';

export const studentRouter = createRouter();

studentRouter.use(requireAuth);

// ---------------------------------------------------------------------------
// Exam listing / entry
// ---------------------------------------------------------------------------

studentRouter.get('/exams', async (req, res) => {
  res.json(await listStudentExams(req.user!.id));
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
  const task = await prisma.task.findUnique({
    where: { id: req.params.taskId },
    include: {
      exam: { select: { id: true, status: true, courseId: true } },
      testCases: { orderBy: { order: 'asc' } },
    },
  });
  if (
    !task ||
    task.exam.status !== 'PUBLISHED' ||
    !(await examVisibleTo(task.exam.courseId, userId))
  ) {
    res.status(404).json({ error: '問題が見つかりません。' });
    return;
  }

  const latest = await latestAttempt(task.examId, userId);
  const draft =
    latest && latest.status === 'IN_PROGRESS'
      ? await prisma.taskDraft.findUnique({
          where: { attemptId_taskId: { attemptId: latest.id, taskId: task.id } },
        })
      : null;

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

const draftSchema = z.object({
  code: z.string().max(MAX_CODE_LENGTH),
  keystrokeCount: z.number().int().nonnegative(),
  pasteCount: z.number().int().nonnegative(),
  pastedCharCount: z.number().int().nonnegative(),
  timeSpentSeconds: z.number().int().nonnegative(),
});

studentRouter.put('/tasks/:taskId/draft', async (req, res) => {
  const userId = req.user!.id;
  const parsed = draftSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid_request' });
    return;
  }

  const task = await prisma.task.findUnique({
    where: { id: req.params.taskId },
    include: { exam: { select: { status: true } } },
  });
  if (!task || task.exam.status !== 'PUBLISHED') throw notFound('問題が見つかりません。');

  const latest = await latestAttempt(task.examId, userId);
  if (!latest || latest.status !== 'IN_PROGRESS') {
    res.status(409).json({ error: '進行中の受験がありません。試験を開始してください。' });
    return;
  }

  const draft = await prisma.taskDraft.upsert({
    where: { attemptId_taskId: { attemptId: latest.id, taskId: task.id } },
    create: { attemptId: latest.id, taskId: task.id, ...parsed.data },
    update: { ...parsed.data },
  });
  res.json({ ok: true, updatedAt: draft.updatedAt });
});

// Ephemeral "run" (preview) — judges but never persists. The task fixes the
// language, so the body carries no language field (lib/execution.ts
// runAndJudge, shared with practice mode's run and submit).
studentRouter.post('/tasks/:taskId/run', async (req, res) => {
  const task = await prisma.task.findUnique({
    where: { id: req.params.taskId },
    include: {
      exam: { select: { status: true } },
      testCases: true,
    },
  });
  if (!task || task.exam.status !== 'PUBLISHED') throw notFound('問題が見つかりません。');

  res.json(await runAndJudge(req, res, task, req.user!.id));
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
