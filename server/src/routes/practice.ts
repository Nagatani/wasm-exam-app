import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.ts';
import { requireAuth } from '../middleware/auth.ts';
import { runAndJudge } from '../lib/execution.ts';
import { enrolledCourseIds, examVisible, examVisibleTo } from '../lib/visibility.ts';
import { createRouter } from '../lib/http.ts';

// Practice mode (ExamMode.PRACTICE): untimed, unlimited-retry learning
// support. Deliberately routes around every ExamAttempt/TaskDraft concept —
// see CLAUDE.md "演習モード" and the plan this was built from. A practice
// "exam" is just a Task container with no time limit / attempt cap; a
// student may run (ephemeral) or submit (recorded as PracticeSubmission,
// unlimited history) any of its tasks at any time, gated only by course
// visibility + `status === 'PUBLISHED'`, exactly like the real exam flow's
// visibility rules.

export const practiceRouter = createRouter();

practiceRouter.use(requireAuth);

// ---------------------------------------------------------------------------
// Practice set (Exam, mode: PRACTICE) listing / entry
// ---------------------------------------------------------------------------

practiceRouter.get('/exams', async (req, res) => {
  const userId = req.user!.id;
  const enrolled = await enrolledCourseIds(userId);
  const exams = (
    await prisma.exam.findMany({
      where: { status: 'PUBLISHED', mode: 'PRACTICE' },
      orderBy: { createdAt: 'desc' },
      include: {
        _count: { select: { tasks: true } },
        tasks: { select: { id: true, points: true, language: true } },
        course: { select: { id: true, name: true } },
      },
    })
  ).filter((e) => examVisible(e.courseId, enrolled));

  const taskIds = exams.flatMap((e) => e.tasks.map((t) => t.id));
  const submissions =
    taskIds.length > 0
      ? await prisma.practiceSubmission.findMany({
          where: { studentId: userId, taskId: { in: taskIds } },
          select: { taskId: true, overallStatus: true, submittedAt: true },
        })
      : [];

  const taskToExam = new Map<string, string>();
  for (const exam of exams) {
    for (const t of exam.tasks) {
      taskToExam.set(t.id, exam.id);
    }
  }

  const solvedByExam = new Map<string, Set<string>>();
  const attemptedByExam = new Map<string, Set<string>>();
  const subCountByExam = new Map<string, number>();
  const lastSubByExam = new Map<string, Date>();

  for (const s of submissions) {
    const examId = taskToExam.get(s.taskId);
    if (!examId) continue;

    subCountByExam.set(examId, (subCountByExam.get(examId) ?? 0) + 1);

    let attempted = attemptedByExam.get(examId);
    if (!attempted) {
      attempted = new Set();
      attemptedByExam.set(examId, attempted);
    }
    attempted.add(s.taskId);

    if (s.overallStatus === 'AC') {
      let solved = solvedByExam.get(examId);
      if (!solved) {
        solved = new Set();
        solvedByExam.set(examId, solved);
      }
      solved.add(s.taskId);
    }

    const prevDate = lastSubByExam.get(examId);
    if (!prevDate || s.submittedAt.getTime() > prevDate.getTime()) {
      lastSubByExam.set(examId, s.submittedAt);
    }
  }

  res.json({
    exams: exams.map((exam) => ({
      id: exam.id,
      title: exam.title,
      description: exam.description,
      courseId: exam.courseId,
      courseName: exam.course?.name ?? null,
      defaultLanguage: exam.defaultLanguage,
      taskCount: exam._count.tasks,
      totalPoints: exam.tasks.reduce((sum, t) => sum + t.points, 0),
      languages: [...new Set(exam.tasks.map((t) => t.language))],
      solvedTaskCount: solvedByExam.get(exam.id)?.size ?? 0,
      attemptedTaskCount: attemptedByExam.get(exam.id)?.size ?? 0,
      submissionCount: subCountByExam.get(exam.id) ?? 0,
      lastSubmittedAt: lastSubByExam.get(exam.id) ?? null,
    })),
  });
});

practiceRouter.get('/exams/:examId', async (req, res) => {
  const userId = req.user!.id;
  const exam = await prisma.exam.findUnique({
    where: { id: req.params.examId, status: 'PUBLISHED', mode: 'PRACTICE' },
    include: {
      tasks: {
        orderBy: { order: 'asc' },
        select: { id: true, order: true, title: true, points: true, language: true },
      },
    },
  });
  if (!exam || !(await examVisibleTo(exam.courseId, userId))) {
    res.status(404).json({ error: '演習セットが見つかりません。' });
    return;
  }

  // The student's own progress per task (✓ in the task navigation and the
  // practice-set list): solved once any submission was AC.
  const submissions = await prisma.practiceSubmission.findMany({
    where: { studentId: userId, taskId: { in: exam.tasks.map((t) => t.id) } },
    select: { taskId: true, overallStatus: true },
  });
  const progressByTask = new Map<string, 'solved' | 'attempted'>();
  for (const s of submissions) {
    if (s.overallStatus === 'AC') progressByTask.set(s.taskId, 'solved');
    else if (!progressByTask.has(s.taskId)) progressByTask.set(s.taskId, 'attempted');
  }

  res.json({
    exam: {
      id: exam.id,
      title: exam.title,
      description: exam.description,
      tasks: exam.tasks.map((t) => ({ ...t, progress: progressByTask.get(t.id) ?? 'none' })),
      totalPoints: exam.tasks.reduce((sum, t) => sum + t.points, 0),
    },
  });
});

// ---------------------------------------------------------------------------
// Task
// ---------------------------------------------------------------------------

practiceRouter.get('/tasks/:taskId', async (req, res) => {
  const userId = req.user!.id;
  const task = await prisma.task.findUnique({
    where: { id: req.params.taskId },
    include: {
      exam: { select: { id: true, mode: true, status: true, courseId: true } },
      testCases: { orderBy: { order: 'asc' } },
    },
  });
  if (
    !task ||
    task.exam.mode !== 'PRACTICE' ||
    task.exam.status !== 'PUBLISHED' ||
    !(await examVisibleTo(task.exam.courseId, userId))
  ) {
    res.status(404).json({ error: '問題が見つかりません。' });
    return;
  }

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
      aiHintEnabled: task.aiHintEnabled,
      aiHintMaxStage: task.aiHintMaxStage,
      // Hidden (non-sample) test cases expose only `input` — same redaction
      // rule as the exam flow (server/src/routes/student.ts).
      testCases: task.testCases.map((tc) => ({
        id: tc.id,
        input: tc.input,
        order: tc.order,
        isSample: tc.isSample,
        expectedOutput: tc.isSample ? tc.expectedOutput : undefined,
      })),
    },
  });
});

async function loadPracticeTask(taskId: string, userId: string) {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    include: {
      exam: { select: { mode: true, status: true, courseId: true } },
      testCases: true,
    },
  });
  if (
    !task ||
    task.exam.mode !== 'PRACTICE' ||
    task.exam.status !== 'PUBLISHED' ||
    !(await examVisibleTo(task.exam.courseId, userId))
  ) {
    return null;
  }
  return task;
}

// Ephemeral preview — judges but never persists, identical semantics to the
// exam flow's POST /api/student/tasks/:taskId/run.
practiceRouter.post('/tasks/:taskId/run', async (req, res) => {
  const userId = req.user!.id;
  const task = await loadPracticeTask(req.params.taskId, userId);
  if (!task) {
    res.status(404).json({ error: '問題が見つかりません。' });
    return;
  }

  res.json(await runAndJudge(req, res, task, userId));
});

// Judges the same way as /run, but records the result as a PracticeSubmission
// (unlimited history — never overwrites a previous one, unlike the exam
// flow's immutable-per-attempt Submission).
// Submitted code is recorded regardless of language: for a server-exec task
// the body IS `{code}` (execution.ts's serverExecSchema); for a client-exec
// task the browser already ran the code and reports `{compileFailed,
// outcomes}`, so the frontend adds `code` alongside those fields just for
// this persistence step (execution.ts's schemas ignore the extra field).
const submitCodeSchema = z.object({ code: z.string() });

practiceRouter.post('/tasks/:taskId/submit', async (req, res) => {
  const userId = req.user!.id;
  const task = await loadPracticeTask(req.params.taskId, userId);
  if (!task) {
    res.status(404).json({ error: '問題が見つかりません。' });
    return;
  }

  const parsedCode = submitCodeSchema.safeParse(req.body);
  if (!parsedCode.success) {
    res.status(400).json({ error: 'code は必須です。' });
    return;
  }

  const { verdict, compileStderr } = await runAndJudge(req, res, task, userId);

  const submission = await prisma.practiceSubmission.create({
    data: {
      taskId: task.id,
      studentId: userId,
      language: task.language,
      code: parsedCode.data.code,
      results: verdict.results as unknown as Prisma.InputJsonValue,
      overallStatus: verdict.overallStatus,
      score: verdict.score,
    },
  });

  res.status(201).json({
    verdict,
    compileStderr,
    submittedAt: submission.submittedAt,
  });
});

// The caller's own submission history for this task, most recent first.
practiceRouter.get('/tasks/:taskId/submissions', async (req, res) => {
  const userId = req.user!.id;
  const task = await loadPracticeTask(req.params.taskId, userId);
  if (!task) {
    res.status(404).json({ error: '問題が見つかりません。' });
    return;
  }

  const submissions = await prisma.practiceSubmission.findMany({
    where: { taskId: task.id, studentId: userId },
    orderBy: { submittedAt: 'desc' },
  });

  res.json({
    submissions: submissions.map((s) => ({
      id: s.id,
      language: s.language,
      code: s.code,
      results: s.results,
      overallStatus: s.overallStatus,
      score: s.score,
      submittedAt: s.submittedAt,
    })),
  });
});
