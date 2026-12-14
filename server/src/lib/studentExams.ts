import { prisma } from './prisma.ts';
import { HttpError, notFound } from './http.ts';
import { beginGrading, getGradingQueuePosition } from './grading.ts';
import {
  attemptDeadline,
  extraMinutesFor,
  extraAttemptsFor,
  effectiveMaxAttempts,
  maybeSettleAttempt,
} from './attempts.ts';
import { enrolledCourseIds, examVisible, examVisibleTo } from './visibility.ts';

// The student's timed-exam flow behind routes/student.ts (/api/student):
// listing, starting / resuming an attempt, the final-submit review, the
// submit itself and the result. Every exam query filters
// `status: 'PUBLISHED'` and `mode: 'EXAM'` (a practice set must 404 here).

// ---------------------------------------------------------------------------
// Attempt / draft helpers
// ---------------------------------------------------------------------------

// The student's most recent attempt row for an exam (any status), or null.
export function latestAttempt(examId: string, studentId: string) {
  return prisma.examAttempt.findFirst({
    where: { examId, studentId },
    orderBy: { attemptNumber: 'desc' },
  });
}

// A task of a published, visible EXAM for the exam-flow task routes (view,
// draft, run), with its test cases in order and the caller's in-progress
// attempt. 404 for anything else — a practice set's task included (those go
// through routes/practice.ts); 409 without an in-progress attempt, so the
// statement and the test inputs aren't readable (or runnable) before the
// exam opens, before starting, or after the attempt ended. An attempt past
// its deadline (+ `graceMs`) is settled here and counts as ended.
export async function findStudentExamTask(taskId: string, userId: string, graceMs = 0) {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    include: {
      exam: { select: { status: true, mode: true, courseId: true } },
      testCases: { orderBy: { order: 'asc' } },
    },
  });
  if (
    !task ||
    task.exam.status !== 'PUBLISHED' ||
    task.exam.mode !== 'EXAM' ||
    !(await examVisibleTo(task.exam.courseId, userId))
  ) {
    throw notFound('問題が見つかりません。');
  }
  const attempt = await latestAttempt(task.examId, userId);
  if (
    !attempt ||
    attempt.status !== 'IN_PROGRESS' ||
    (await maybeSettleAttempt(attempt.id, graceMs))
  ) {
    throw new HttpError(409, '進行中の受験がありません。試験を開始してください。');
  }
  return { task, attempt };
}

// Upsert a draft only while its attempt is still IN_PROGRESS. The attempt row
// is locked for the write, so a concurrent submit / settle (beginGrading's
// guarded UPDATE of the same row) waits for it and then grades this draft —
// or runs first, and the save is refused.
export async function saveDraft(
  attemptId: string,
  taskId: string,
  data: {
    code: string;
    keystrokeCount: number;
    pasteCount: number;
    pastedCharCount: number;
    timeSpentSeconds: number;
  },
) {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ status: string }[]>`
      SELECT status FROM exam_attempts WHERE id = ${attemptId} FOR UPDATE`;
    if (rows[0]?.status !== 'IN_PROGRESS') {
      throw new HttpError(409, '進行中の受験がありません。試験を開始してください。');
    }
    return tx.taskDraft.upsert({
      where: { attemptId_taskId: { attemptId, taskId } },
      create: { attemptId, taskId, ...data },
      update: data,
    });
  });
}

// `maxAttempts === null` means unlimited retakes.
function canStartAnother(maxAttempts: number | null, submittedCount: number): boolean {
  return maxAttempts === null || submittedCount < maxAttempts;
}

interface AttemptView {
  id: string;
  attemptNumber: number;
  startedAt: Date;
  deadline: Date;
  draftedTaskIds: string[];
}

export async function attemptView(attemptId: string): Promise<AttemptView> {
  const a = await prisma.examAttempt.findUniqueOrThrow({
    where: { id: attemptId },
    include: {
      exam: { select: { timeLimitMinutes: true, closesAt: true } },
      drafts: { select: { taskId: true } },
    },
  });
  const extra = await extraMinutesFor(a.examId, a.studentId);
  return {
    id: a.id,
    attemptNumber: a.attemptNumber,
    startedAt: a.startedAt,
    // Non-null: an ExamAttempt only ever exists for a mode:EXAM exam (see the
    // guard in startAttempt below), and EXAM mode requires
    // timeLimitMinutes at creation (server/src/routes/exams.ts).
    deadline: attemptDeadline(a.startedAt, a.exam.timeLimitMinutes!, a.exam.closesAt, extra),
    draftedTaskIds: a.drafts.map((d) => d.taskId),
  };
}

// GET /api/student/exams: every visible published exam with this student's
// state (attempts used, in progress, grading, can start, latest score).
// Settles expired in-progress attempts first.
export async function listStudentExams(userId: string) {
  const enrolled = await enrolledCourseIds(userId);
  const exams = (
    await prisma.exam.findMany({
      where: { status: 'PUBLISHED', mode: 'EXAM' },
      orderBy: { createdAt: 'desc' },
      include: {
        _count: { select: { tasks: true } },
        tasks: { select: { points: true, language: true } },
        course: { select: { id: true, name: true } },
      },
    })
  ).filter((e) => examVisible(e.courseId, enrolled));

  const examIds = exams.map((e) => e.id);
  let attempts = await prisma.examAttempt.findMany({
    where: { studentId: userId, examId: { in: examIds } },
  });

  // Auto-finalize any attempt whose time is up but which was never submitted.
  const expired = attempts.filter((a) => a.status === 'IN_PROGRESS');
  if (expired.length > 0) {
    for (const a of expired) {
      try {
        await maybeSettleAttempt(a.id);
      } catch {
        /* leave it for the next read */
      }
    }
    attempts = await prisma.examAttempt.findMany({
      where: { studentId: userId, examId: { in: examIds } },
    });
  }

  const grants = await prisma.examAttemptGrant.findMany({
    where: { studentId: userId, examId: { in: examIds } },
  });
  const extraAttemptsByExam = new Map(grants.map((g) => [g.examId, g.extraAttempts]));

  const byExam = new Map<string, typeof attempts>();
  for (const a of attempts) {
    const list = byExam.get(a.examId) ?? [];
    list.push(a);
    byExam.set(a.examId, list);
  }

  const now = Date.now();
  return {
    exams: exams.map((exam) => {
      const list = (byExam.get(exam.id) ?? []).sort((a, b) => b.attemptNumber - a.attemptNumber);
      const latest = list[0] ?? null;
      // "Finished" attempts (SUBMITTED, or GRADING = submitted and being
      // graded on the judge) count toward the cap.
      const finished = list.filter((a) => a.status === 'SUBMITTED' || a.status === 'GRADING');
      const hasInProgress = latest?.status === 'IN_PROGRESS';
      const grading = latest?.status === 'GRADING';
      const latestSubmitted = list.find((a) => a.status === 'SUBMITTED') ?? null; // desc by attemptNumber
      const notYetOpen = exam.opensAt !== null && now < exam.opensAt.getTime();
      const closed = exam.closesAt !== null && now >= exam.closesAt.getTime();
      const maxAttempts = effectiveMaxAttempts(exam.maxAttempts, extraAttemptsByExam.get(exam.id) ?? 0);
      return {
        id: exam.id,
        title: exam.title,
        description: exam.description,
        courseId: exam.courseId,
        courseName: exam.course?.name ?? null,
        createdAt: exam.createdAt,
        timeLimitMinutes: exam.timeLimitMinutes,
        taskCount: exam._count.tasks,
        totalPoints: exam.tasks.reduce((sum, t) => sum + t.points, 0),
        languages: [...new Set(exam.tasks.map((t) => t.language))],
        maxAttempts, // null = unlimited; includes this student's extra attempts
        opensAt: exam.opensAt,
        closesAt: exam.closesAt,
        notYetOpen,
        closed,
        attemptsUsed: finished.length,
        hasInProgress,
        // The latest attempt is submitted and its grading isn't done yet.
        grading,
        canStart:
          !notYetOpen &&
          !closed &&
          !grading &&
          (hasInProgress || canStartAnother(maxAttempts, finished.length)),
        // Hidden while a retake is in progress (2026-09-15, user decision):
        // a student mid-retake shouldn't see the prior attempt's score, so
        // it isn't influenced by it before finishing the new one. Reappears
        // once that attempt is submitted (it then becomes the new
        // `latestSubmitted`) — this only ever hides the *old* score during
        // the live retake window, not the student's own just-finished result.
        latestScore: hasInProgress || grading ? null : (latestSubmitted?.score ?? null),
      };
    }),
  };
}

// Begin a new attempt (or resume the in-progress one). Explicit action — not a
// side effect of viewing the exam — so merely opening the dashboard never
// burns an attempt.
export async function startAttempt(examId: string, userId: string) {
  const exam = await prisma.exam.findUnique({
    where: { id: examId, status: 'PUBLISHED', mode: 'EXAM' },
    include: { _count: { select: { tasks: true } } },
  });
  if (!exam || !(await examVisibleTo(exam.courseId, userId))) {
    // Also 404s for a mode:PRACTICE exam (excluded by the query above) —
    // practice-mode exams never have an ExamAttempt, see routes/practice.ts.
    throw notFound('試験が見つかりません。');
  }
  if (exam._count.tasks === 0) {
    throw new HttpError(400, 'この試験にはまだ問題が登録されていません。');
  }
  const now = Date.now();
  if (exam.opensAt && now < exam.opensAt.getTime()) {
    throw new HttpError(409, 'この試験はまだ開始できません。');
  }
  if (exam.closesAt && now >= exam.closesAt.getTime()) {
    throw new HttpError(409, 'この試験の受付は終了しました。');
  }

  const latest = await latestAttempt(exam.id, userId);
  if (latest && latest.status === 'IN_PROGRESS') {
    const settled = await maybeSettleAttempt(latest.id);
    if (!settled) {
      return { created: false, attempt: await attemptView(latest.id) };
    }
  }

  const all = await prisma.examAttempt.findMany({
    where: { examId: exam.id, studentId: userId },
  });
  if (all.some((a) => a.status === 'GRADING')) {
    throw new HttpError(409, '前回の提出を採点中です。採点が終わってからもう一度お試しください。');
  }
  const submittedCount = all.filter((a) => a.status === 'SUBMITTED').length;
  const maxAttempts = effectiveMaxAttempts(exam.maxAttempts, await extraAttemptsFor(exam.id, userId));
  if (!canStartAnother(maxAttempts, submittedCount)) {
    throw new HttpError(409, 'この試験の受験可能回数を超えています。');
  }

  const nextNumber = all.reduce((max, a) => Math.max(max, a.attemptNumber), 0) + 1;
  try {
    const created = await prisma.examAttempt.create({
      data: {
        examId: exam.id,
        studentId: userId,
        attemptNumber: nextNumber,
        status: 'IN_PROGRESS',
      },
    });
    return { created: true, attempt: await attemptView(created.id) };
  } catch (err) {
    // Two rapid "受験する" clicks race to create the same attemptNumber; the
    // unique constraint rejects the loser. Fall back to whatever attempt now
    // exists.
    if (
      typeof err === 'object' &&
      err !== null &&
      (err as { code?: string }).code === 'P2002'
    ) {
      const existing = await latestAttempt(exam.id, userId);
      if (existing) {
        return { created: false, attempt: await attemptView(existing.id) };
      }
    }
    throw err;
  }
}

// Read-only view for a student taking (or about to take) the exam. Never shows
// a previous attempt's evaluation (decision 2026-09-10).
export async function getStudentExam(examId: string, userId: string) {
  const exam = await prisma.exam.findUnique({
    where: { id: examId, status: 'PUBLISHED', mode: 'EXAM' },
    include: {
      tasks: {
        orderBy: { order: 'asc' },
        select: { id: true, order: true, title: true, points: true },
      },
    },
  });
  if (!exam || !(await examVisibleTo(exam.courseId, userId))) {
    throw notFound('試験が見つかりません。');
  }

  const latest = await latestAttempt(exam.id, userId);
  if (latest && latest.status === 'IN_PROGRESS') {
    await maybeSettleAttempt(latest.id);
  }

  const all = await prisma.examAttempt.findMany({
    where: { examId: exam.id, studentId: userId },
    orderBy: { attemptNumber: 'desc' },
  });
  const current = all[0]?.status === 'IN_PROGRESS' ? all[0] : null;
  const grading = all[0]?.status === 'GRADING';
  const submittedCount = all.filter((a) => a.status === 'SUBMITTED' || a.status === 'GRADING').length;
  const now = Date.now();
  const notYetOpen = exam.opensAt !== null && now < exam.opensAt.getTime();
  const closed = exam.closesAt !== null && now >= exam.closesAt.getTime();
  const maxAttempts = effectiveMaxAttempts(exam.maxAttempts, await extraAttemptsFor(exam.id, userId));

  return {
    exam: {
      id: exam.id,
      title: exam.title,
      description: exam.description,
      timeLimitMinutes: exam.timeLimitMinutes,
      tasks: exam.tasks,
      maxAttempts,
      opensAt: exam.opensAt,
      closesAt: exam.closesAt,
      totalPoints: exam.tasks.reduce((sum, t) => sum + t.points, 0),
    },
    attempt: current ? await attemptView(current.id) : null,
    // The page converts the deadline to the device's clock with this
    // (src/lib/serverClock.ts): a device clock can be minutes off.
    serverNow: new Date(),
    attemptsUsed: submittedCount,
    canStartNew:
      current === null &&
      !grading &&
      !notYetOpen &&
      !closed &&
      canStartAnother(maxAttempts, submittedCount),
  };
}

// The review page before the final submit: per task, whether it has a saved
// draft (and its code, to spot unsaved local edits). 404 if there is no in-progress attempt; 409 if the deadline passed and it
// was auto-finalized as a result of this call.
export async function getAttemptReview(examId: string, userId: string) {
  const exam = await prisma.exam.findUnique({
    where: { id: examId, status: 'PUBLISHED', mode: 'EXAM' },
    include: { tasks: { orderBy: { order: 'asc' } } },
  });
  if (!exam) {
    throw notFound('試験が見つかりません。');
  }

  const latest = await latestAttempt(exam.id, userId);
  if (!latest || latest.status !== 'IN_PROGRESS') {
    throw notFound('進行中の受験がありません。');
  }
  if (await maybeSettleAttempt(latest.id)) {
    throw new HttpError(409, '制限時間が終了したため、受験は自動的に提出されました。');
  }

  const drafts = await prisma.taskDraft.findMany({ where: { attemptId: latest.id } });
  const draftByTask = new Map(drafts.map((d) => [d.taskId, d]));
  const extra = await extraMinutesFor(exam.id, userId);

  return {
    attempt: {
      id: latest.id,
      attemptNumber: latest.attemptNumber,
      startedAt: latest.startedAt,
      deadline: attemptDeadline(latest.startedAt, exam.timeLimitMinutes!, exam.closesAt, extra),
    },
    serverNow: new Date(),
    exam: {
      id: exam.id,
      title: exam.title,
      totalPoints: exam.tasks.reduce((sum, t) => sum + t.points, 0),
    },
    tasks: exam.tasks.map((t) => {
      const d = draftByTask.get(t.id);
      return {
        id: t.id,
        order: t.order,
        title: t.title,
        points: t.points,
        language: t.language,
        hasDraft: !!d,
        draftCode: d?.code ?? null,
      };
    }),
  };
}

// Final submit: lock the attempt now (submit time = this click) and grade
// every drafted task on the judge in the background (lib/grading.ts). The
// body is ignored — the saved drafts are what gets graded.
export async function submitAttempt(examId: string, userId: string) {
  const exam = await prisma.exam.findUnique({
    where: { id: examId, status: 'PUBLISHED', mode: 'EXAM' },
    select: { id: true },
  });
  if (!exam) {
    throw notFound('試験が見つかりません。');
  }

  const latest = await latestAttempt(exam.id, userId);
  if (!latest || latest.status !== 'IN_PROGRESS') {
    throw new HttpError(409, 'この試験には進行中の受験がありません。');
  }
  // Past the deadline the attempt is finalized at the deadline (submit time =
  // the deadline, not this late click).
  if (await maybeSettleAttempt(latest.id)) {
    throw new HttpError(409, '制限時間を過ぎたため、締切の時点で自動的に提出しました。');
  }

  const submittedAt = new Date();
  if (!(await beginGrading(latest.id, submittedAt))) {
    throw new HttpError(409, 'この受験は既に提出済みです。');
  }
  return {
    attempt: { attemptNumber: latest.attemptNumber, status: 'GRADING', submittedAt, score: null },
  };
}

// Latest SUBMITTED attempt's result — the exam's finished/summary page.
export async function getStudentResult(examId: string, userId: string) {
  const exam = await prisma.exam.findUnique({
    where: { id: examId, status: 'PUBLISHED', mode: 'EXAM' },
    include: {
      tasks: {
        orderBy: { order: 'asc' },
        select: { id: true, order: true, title: true, points: true },
      },
    },
  });
  if (!exam || !(await examVisibleTo(exam.courseId, userId))) {
    throw notFound('試験が見つかりません。');
  }

  let all = await prisma.examAttempt.findMany({
    where: { examId: exam.id, studentId: userId },
    orderBy: { attemptNumber: 'desc' },
  });
  // Only check deadline settlement when the latest attempt is still IN_PROGRESS
  // (avoids redundant queries while polling a GRADING or SUBMITTED attempt).
  if (all[0]?.status === 'IN_PROGRESS') {
    const settled = await maybeSettleAttempt(all[0].id);
    if (settled) {
      all = await prisma.examAttempt.findMany({
        where: { examId: exam.id, studentId: userId },
        orderBy: { attemptNumber: 'desc' },
      });
    }
  }

  const finished = all.filter((a) => a.status === 'SUBMITTED' || a.status === 'GRADING');
  const latestSubmitted = all.find((a) => a.status === 'SUBMITTED') ?? null;
  const hasInProgress = all.some((a) => a.status === 'IN_PROGRESS');
  const gradingAttempt = all[0]?.status === 'GRADING' ? all[0] : null;
  const totalPoints = exam.tasks.reduce((sum, t) => sum + t.points, 0);
  // Effective cap (incl. the teacher's もう1回受けさせる grants), in both the
  // grading and the graded answer.
  const maxAttempts = effectiveMaxAttempts(exam.maxAttempts, await extraAttemptsFor(exam.id, userId));

  if (gradingAttempt) {
    const queueInfo = getGradingQueuePosition(gradingAttempt.id);
    return {
      exam: { id: exam.id, title: exam.title, tasks: exam.tasks, totalPoints },
      attemptsUsed: finished.length,
      maxAttempts,
      canRetake: false,
      // The latest attempt is submitted and still being graded on the judge —
      // the client polls until this turns false.
      grading: true,
      queuePosition: queueInfo?.position ?? null,
      gradingTotal: queueInfo?.total ?? null,
      attempt: {
        attemptNumber: gradingAttempt.attemptNumber,
        score: null,
        submittedAt: gradingAttempt.submittedAt,
        startedAt: gradingAttempt.startedAt,
      },
      perTask: [],
    };
  }

  // As startAttempt decides: within the exam's window, too.
  const now = Date.now();
  const inWindow =
    (!exam.opensAt || now >= exam.opensAt.getTime()) && (!exam.closesAt || now < exam.closesAt.getTime());
  const canRetake = inWindow && !hasInProgress && canStartAnother(maxAttempts, finished.length);

  const base = {
    exam: { id: exam.id, title: exam.title, tasks: exam.tasks, totalPoints },
    attemptsUsed: finished.length,
    maxAttempts,
    canRetake,
    grading: false,
  };

  if (!latestSubmitted) {
    return { ...base, attempt: null, perTask: [] };
  }

  const subs = await prisma.submission.findMany({ where: { attemptId: latestSubmitted.id } });
  return {
    ...base,
    attempt: {
      attemptNumber: latestSubmitted.attemptNumber,
      score: latestSubmitted.score ?? 0,
      submittedAt: latestSubmitted.submittedAt,
      startedAt: latestSubmitted.startedAt,
    },
    perTask: exam.tasks.map((t) => {
      const s = subs.find((x) => x.taskId === t.id);
      return { taskId: t.id, status: s?.overallStatus ?? null, score: s?.score ?? 0 };
    }),
  };
}
