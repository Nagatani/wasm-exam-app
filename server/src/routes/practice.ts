import { z } from '../lib/schema.ts';
import { sql } from '../lib/db.ts';
import type { Exam, Language, SubmissionStatus, Task } from '../lib/dbTypes.ts';
import { groupBy, withTestCases } from '../lib/taskQueries.ts';
import { requireAuth } from '../middleware/auth.ts';
import { resultsToStore, runAndJudge } from '../lib/execution.ts';
import { codeField } from '../lib/judgeLimits.ts';
import { enrolledCourseIds, examVisible, examVisibleTo } from '../lib/visibility.ts';
import { createRouter, HttpError, notFound, parseRequest } from '../lib/http.ts';
import { isRecentlyPublished } from '../lib/newMark.ts';
import { historyColumns, type PracticeHistoryRow } from '../lib/practiceRegrade.ts';
import { assertNotTakingExam, studentFiles } from '../lib/studentExams.ts';
import { hasExplanation, practiceExplanation } from '../lib/practiceExplanation.ts';
import { practiceComments } from '../lib/practiceFeedback.ts';
import { activityBatchSchema, recordActivity } from '../lib/activityLog.ts';

// Practice mode (ExamMode.PRACTICE): untimed, unlimited-retry learning
// support. Deliberately routes around every ExamAttempt/TaskDraft concept —
// see CLAUDE.md "演習モード" and the plan this was built from. A practice
// "exam" is just a Task container with no time limit / attempt cap; a
// student may run (ephemeral) or submit (recorded as PracticeSubmission,
// unlimited history) any of its tasks at any time, gated only by course
// visibility + `status === 'PUBLISHED'`, exactly like the real exam flow's
// visibility rules.

// A set can be published in advance: until opensAt it doesn't exist for students.
// `e` = the exams row.
const practiceOpen = () =>
  sql`e.status = 'PUBLISHED' AND e.mode = 'PRACTICE' AND (e."opensAt" IS NULL OR e."opensAt" <= now())`;

export const practiceRouter = createRouter();

practiceRouter.use(requireAuth);

// ---------------------------------------------------------------------------
// Practice set (Exam, mode: PRACTICE) listing / entry
// ---------------------------------------------------------------------------

practiceRouter.get('/exams', async (req, res) => {
  const userId = req.user!.id;
  const enrolled = await enrolledCourseIds(userId);
  const examRows = (
    await sql<(Exam & { courseName: string | null })[]>`
      SELECT e.*, c.name AS "courseName" FROM exams e LEFT JOIN courses c ON c.id = e."courseId"
      WHERE ${practiceOpen()}
      ORDER BY e."createdAt" DESC, e.id`
  ).filter((e) => examVisible(e.courseId, enrolled));
  const taskRows = examRows.length
    ? await sql<{ id: string; examId: string; points: number; language: Language }[]>`
        SELECT id, "examId", points, language FROM tasks WHERE "examId" IN ${sql(examRows.map((e) => e.id))}`
    : [];
  const tasksByExam = groupBy(taskRows, (t) => t.examId);
  const exams = examRows.map((e) => ({ ...e, tasks: tasksByExam.get(e.id) ?? [] }));

  const taskIds = taskRows.map((t) => t.id);
  const submissions =
    taskIds.length > 0
      ? await sql<{ taskId: string; overallStatus: SubmissionStatus; submittedAt: Date }[]>`
          SELECT "taskId", "currentStatus" AS "overallStatus", "submittedAt" FROM practice_submissions
          WHERE "studentId" = ${userId} AND "taskId" IN ${sql(taskIds)}`
      : [];

  const commented = new Map(
    (
      await sql<{ examId: string; at: Date }[]>`
        SELECT t."examId", max(f."updatedAt") AS at FROM practice_feedback f
          JOIN practice_submissions p ON p.id = f."practiceSubmissionId" JOIN tasks t ON t.id = p."taskId"
        WHERE p."studentId" = ${userId} GROUP BY t."examId"`
    ).map((r) => [r.examId, r.at]),
  );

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
      courseName: exam.courseName,
      defaultLanguage: exam.defaultLanguage,
      taskCount: exam.tasks.length,
      totalPoints: exam.tasks.reduce((sum, t) => sum + t.points, 0),
      languages: [...new Set(exam.tasks.map((t) => t.language))],
      solvedTaskCount: solvedByExam.get(exam.id)?.size ?? 0,
      attemptedTaskCount: attemptedByExam.get(exam.id)?.size ?? 0,
      submissionCount: subCountByExam.get(exam.id) ?? 0,
      lastSubmittedAt: lastSubByExam.get(exam.id) ?? null,
      // Published recently and never submitted to (新着).
      isNew: !subCountByExam.get(exam.id) && isRecentlyPublished(exam.publishedAt, exam.opensAt),
      // 目安の期限: submits stay open after it.
      dueAt: exam.dueAt,
      // When a teacher last commented on a submission of theirs (返却あり).
      commentedAt: commented.get(exam.id) ?? null,
    })),
  });
});

// 復習リスト: the caller's practice tasks that were submitted but never AC,
// most recently tried first, across the practice sets they can see.
practiceRouter.get('/review', async (req, res) => {
  const userId = req.user!.id;
  const enrolled = await enrolledCourseIds(userId);
  const rows = await sql<
    {
      taskId: string;
      taskTitle: string;
      taskOrder: number;
      examId: string;
      examTitle: string;
      courseId: string | null;
      submissionCount: number;
      lastSubmittedAt: Date;
      lastStatus: SubmissionStatus;
    }[]
  >`
    SELECT t.id AS "taskId", t.title AS "taskTitle", t."order" AS "taskOrder",
           e.id AS "examId", e.title AS "examTitle", e."courseId",
           count(*)::int AS "submissionCount", max(s."submittedAt") AS "lastSubmittedAt",
           (array_agg(s."currentStatus" ORDER BY s."submittedAt" DESC))[1] AS "lastStatus"
    FROM practice_submissions s
    JOIN tasks t ON t.id = s."taskId"
    JOIN exams e ON e.id = t."examId"
    WHERE s."studentId" = ${userId} AND ${practiceOpen()}
    GROUP BY t.id, e.id
    HAVING NOT bool_or(s."currentStatus" = 'AC')
    ORDER BY max(s."submittedAt") DESC`;
  res.json({
    tasks: rows
      .filter((r) => examVisible(r.courseId, enrolled))
      .slice(0, 20)
      .map(({ courseId: _courseId, ...r }) => r),
  });
});

practiceRouter.get('/exams/:examId', async (req, res) => {
  const userId = req.user!.id;
  const [examRow] = await sql<Exam[]>`
    SELECT * FROM exams e WHERE e.id = ${req.params.examId} AND ${practiceOpen()}`;
  if (!examRow || !(await examVisibleTo(examRow.courseId, userId))) {
    res.status(404).json({ error: '演習セットが見つかりません。' });
    return;
  }
  const tasks = await sql<{ id: string; order: number; title: string; points: number; language: Language }[]>`
    SELECT id, "order", title, points, language FROM tasks WHERE "examId" = ${examRow.id} ORDER BY "order", id`;
  const exam = { ...examRow, tasks };

  // The student's own progress per task (✓ in the task navigation and the
  // practice-set list): solved once any submission was AC.
  const submissions = await sql<{ taskId: string; overallStatus: SubmissionStatus }[]>`
    SELECT s."taskId", s."currentStatus" AS "overallStatus" FROM practice_submissions s JOIN tasks t ON t.id = s."taskId"
    WHERE s."studentId" = ${userId} AND t."examId" = ${exam.id}`;
  const progressByTask = new Map<string, 'solved' | 'attempted'>();
  for (const s of submissions) {
    if (s.overallStatus === 'AC') progressByTask.set(s.taskId, 'solved');
    else if (!progressByTask.has(s.taskId)) progressByTask.set(s.taskId, 'attempted');
  }

  const comments = new Map(
    (
      await sql<{ taskId: string; count: number; at: Date }[]>`
        SELECT p."taskId", count(*)::int AS count, max(f."updatedAt") AS at FROM practice_feedback f
          JOIN practice_submissions p ON p.id = f."practiceSubmissionId" JOIN tasks t ON t.id = p."taskId"
        WHERE p."studentId" = ${userId} AND t."examId" = ${exam.id} GROUP BY p."taskId"`
    ).map((r) => [r.taskId, r]),
  );

  res.json({
    exam: {
      id: exam.id,
      title: exam.title,
      description: exam.description,
      dueAt: exam.dueAt,
      commentedAt: comments.size > 0 ? new Date(Math.max(...[...comments.values()].map((c) => c.at.getTime()))) : null,
      tasks: exam.tasks.map((t) => ({
        ...t,
        progress: progressByTask.get(t.id) ?? 'none',
        commentCount: comments.get(t.id)?.count ?? 0,
      })),
      totalPoints: exam.tasks.reduce((sum, t) => sum + t.points, 0),
    },
  });
});

// ---------------------------------------------------------------------------
// Task
// ---------------------------------------------------------------------------

practiceRouter.get('/tasks/:taskId', async (req, res) => {
  const userId = req.user!.id;
  const task = await loadPracticeTask(req.params.taskId, userId);
  if (!task) {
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
      // 入力補完 in the editor (the practice set's setting).
      editorCompletion: task.editorCompletion,
      // Something to read once it is solved (GET …/explanation).
      hasExplanation: await hasExplanation(task),
      // Hidden (non-sample) test cases expose only `input` — same redaction
      // rule as the exam flow (server/src/routes/student.ts).
      testCases: task.testCases.map((tc) => ({
        id: tc.id,
        input: tc.input,
        order: tc.order,
        isSample: tc.isSample,
        expectedOutput: tc.isSample ? tc.expectedOutput : undefined,
        ...studentFiles(tc),
      })),
    },
  });
});

async function loadPracticeTask(taskId: string, userId: string, { duringExam = false } = {}) {
  if (!duringExam) await assertNotTakingExam(userId);
  const [task] = await sql<
    (Task & { examCourseId: string | null; editorCompletion: boolean })[]
  >`
    SELECT t.*, e."courseId" AS "examCourseId",
      e."editorCompletion"
    FROM tasks t JOIN exams e ON e.id = t."examId"
    WHERE t.id = ${taskId} AND ${practiceOpen()}`;
  if (!task || !(await examVisibleTo(task.examCourseId, userId))) return null;
  const { examCourseId: _courseId, editorCompletion, ...plain } = task;
  return { ...(await withTestCases(sql, [plain]))[0]!, editorCompletion };
}

// 操作の記録 (lib/activityLog.ts) of a practice task: one row per student × task.
practiceRouter.post('/tasks/:taskId/activity', async (req, res) => {
  const userId = req.user!.id;
  const batch = parseRequest(activityBatchSchema, req.body);
  const task = await loadPracticeTask(req.params.taskId, userId, { duringExam: true });
  if (!task) throw notFound('問題が見つかりません。');
  await recordActivity({ studentId: userId, examId: task.examId, taskId: task.id, attemptId: null }, batch);
  res.json({ ok: true });
});

// Ephemeral preview — judges but never persists, identical semantics to the
// exam flow's POST /api/student/tasks/:taskId/run.
practiceRouter.post('/tasks/:taskId/run', async (req, res) => {
  const userId = req.user!.id;
  const task = await loadPracticeTask(req.params.taskId, userId);
  if (!task) {
    res.status(404).json({ error: '問題が見つかりません。' });
    return;
  }

  res.json(await runAndJudge(req, res, task, userId, { previewOnly: true }));
});

// Judges the same way as /run, but records the result as a PracticeSubmission
// (unlimited history — never overwrites a previous one, unlike the exam
// flow's immutable-per-attempt Submission).
// Submitted code is recorded regardless of language: for a server-exec task
// the body IS `{code}` (execution.ts's serverExecSchema); for a client-exec
// task the browser already ran the code and reports `{compileFailed,
// outcomes}`, so the frontend adds `code` alongside those fields just for
// this persistence step (execution.ts's schemas ignore the extra field).
const submitCodeSchema = z.object({ code: codeField });

practiceRouter.post('/tasks/:taskId/submit', async (req, res) => {
  const userId = req.user!.id;
  // Before the task is read: an edit while the judge runs makes this stale.
  const [{ now: gradedAt }] = await sql<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
  const task = await loadPracticeTask(req.params.taskId, userId);
  if (!task) {
    res.status(404).json({ error: '問題が見つかりません。' });
    return;
  }

  const { code } = parseRequest(submitCodeSchema, req.body);

  const { verdict, compileStderr, runtimeStderr } = await runAndJudge(req, res, task, userId, { previewOnly: false });

  const [submission] = await sql<{ submittedAt: Date }[]>`
    INSERT INTO practice_submissions ${sql({
      taskId: task.id,
      studentId: userId,
      language: task.language,
      code,
      results: resultsToStore(verdict.results) as never,
      overallStatus: verdict.overallStatus,
      score: verdict.score,
      gradedAt,
    })}
    RETURNING "submittedAt"`;

  res.status(201).json({
    verdict,
    compileStderr,
    runtimeStderr,
    submittedAt: submission.submittedAt,
  });
});

// The teacher's explanation, after the caller solved it.
practiceRouter.get('/tasks/:taskId/explanation', async (req, res) => {
  const task = await loadPracticeTask(req.params.taskId, req.user!.id);
  if (!task) throw notFound('問題が見つかりません。');
  res.json(await practiceExplanation(task, req.user!.id));
});

// The caller's own note on this task (practice_notes; nobody else reads it).
practiceRouter.get('/tasks/:taskId/note', async (req, res) => {
  const userId = req.user!.id;
  const task = await loadPracticeTask(req.params.taskId, userId);
  if (!task) throw notFound('問題が見つかりません。');
  const [row] = await sql<{ note: string; updatedAt: Date }[]>`
    SELECT note, "updatedAt" FROM practice_notes WHERE "studentId" = ${userId} AND "taskId" = ${task.id}`;
  res.json({ note: row?.note ?? '', updatedAt: row?.updatedAt ?? null });
});

const noteSchema = z.object({
  note: z.string().max(5000, 'メモは5000文字以内で入力してください。'),
});

// Saves (or, when empty, deletes) the caller's note on this task.
practiceRouter.put('/tasks/:taskId/note', async (req, res) => {
  const userId = req.user!.id;
  const task = await loadPracticeTask(req.params.taskId, userId);
  if (!task) throw notFound('問題が見つかりません。');
  const { note } = parseRequest(noteSchema, req.body);
  if (!note.trim()) {
    await sql`DELETE FROM practice_notes WHERE "studentId" = ${userId} AND "taskId" = ${task.id}`;
    res.json({ note: '', updatedAt: null });
    return;
  }
  const [row] = await sql<{ note: string; updatedAt: Date }[]>`
    INSERT INTO practice_notes ("studentId", "taskId", note) VALUES (${userId}, ${task.id}, ${note})
    ON CONFLICT ("studentId", "taskId") DO UPDATE SET note = EXCLUDED.note
    RETURNING note, "updatedAt"`;
  res.json(row);
});

// The caller's own submission history for this task, most recent first, a
// page at a time (`?offset=`): it has no limit and carries the code.
const HISTORY_PAGE_SIZE = 30;

practiceRouter.get('/tasks/:taskId/submissions', async (req, res) => {
  const userId = req.user!.id;
  const task = await loadPracticeTask(req.params.taskId, userId);
  if (!task) {
    res.status(404).json({ error: '問題が見つかりません。' });
    return;
  }

  const offset = Number(req.query.offset ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0) throw new HttpError(400, 'offset の指定が不正です。');
  const submissions = await sql<PracticeHistoryRow[]>`
    SELECT ${historyColumns(sql)} FROM practice_submissions
    WHERE "taskId" = ${task.id} AND "studentId" = ${userId}
    ORDER BY "submittedAt" DESC, id LIMIT ${HISTORY_PAGE_SIZE + 1} OFFSET ${offset}`;

  res.json({
    hasMore: submissions.length > HISTORY_PAGE_SIZE,
    submissions: submissions.slice(0, HISTORY_PAGE_SIZE),
    // Teachers' comments, whichever page the submission is on.
    comments: await practiceComments(task.id, userId),
  });
});
