import type { StudentExamSummary } from '../../../shared/apiTypes.js';
import { createHash } from 'node:crypto';
import { claimsOpen, studentClaims } from './codeClaims.ts';
import { sql, isUniqueViolation } from './db.ts';
import type { Exam, ExamAttempt, ExamAttemptGrant, ExamLateAccess, ExamMode, ExamStatus, Language, Submission, Task, TaskDraft, TestCase } from './dbTypes.ts';
import { assertStartCode } from './startCode.ts';
import { groupBy, withTestCases } from './taskQueries.ts';
import { HttpError, notFound } from './http.ts';
import { beginGrading, getGradingQueuePosition } from './grading.ts';
import {
  attemptDeadline,
  accommodationFor,
  effectiveMaxAttempts,
  maybeSettleAttempt,
  settlingHeldUntil,
  studentClosesAt,
  studentWindow,
} from './attempts.ts';
import { orderForStudent, ordersForStudent } from './taskOrder.ts';
import { examNotices } from './examNotices.ts';
import { enrolledCourseIds, examVisible, examVisibleTo } from './visibility.ts';
import { isRecentlyPublished } from './newMark.ts';

// The student's timed-exam flow behind routes/student.ts (/api/student):
// listing, starting / resuming an attempt, the final-submit review, the
// submit itself and the result. Every exam query filters
// `status: 'PUBLISHED'` and `mode: 'EXAM'` (a practice set must 404 here).

// ---------------------------------------------------------------------------
// Attempt / draft helpers
// ---------------------------------------------------------------------------

// The student's most recent attempt row for an exam (any status), or null.
async function latestAttempt(examId: string, studentId: string): Promise<ExamAttempt | null> {
  const [attempt] = await attemptsOf(examId, studentId);
  return attempt ?? null;
}

// Every attempt of the student at the exam, the latest first.
export function attemptsOf(examId: string, studentId: string): Promise<ExamAttempt[]> {
  return sql<ExamAttempt[]>`
    SELECT * FROM exam_attempts WHERE "examId" = ${examId} AND "studentId" = ${studentId}
    ORDER BY "attemptNumber" DESC`;
}

// An exam made private while the caller is answering it: said as such (its
// code is still in the draft and the browser), not as an exam that never was.
async function assertNotWithdrawn(exam: Pick<Exam, 'id' | 'status' | 'mode'>, userId: string): Promise<void> {
  if (exam.status === 'PUBLISHED' || exam.mode !== 'EXAM') return;
  if ((await latestAttempt(exam.id, userId))?.status !== 'IN_PROGRESS') return;
  throw new HttpError(
    403,
    '先生がこの試験を非公開にしたため、いまは解答の表示・保存・提出ができません。書いたコードはこの画面とブラウザに残っています。画面を閉じずに、先生に確認してください。',
  );
}

// A published timed exam (never a practice set). With `userId`, 403 if it was
// made private during that student's attempt.
export async function publishedExam(examId: string, userId?: string): Promise<Exam | undefined> {
  const [exam] = await sql<Exam[]>`SELECT * FROM exams WHERE id = ${examId} AND mode = 'EXAM'`;
  if (exam && userId) await assertNotWithdrawn(exam, userId);
  return exam?.status === 'PUBLISHED' ? exam : undefined;
}

// In the student's order (lib/taskOrder.ts).
async function taskSummaries(exam: Exam, userId: string) {
  const tasks = await sql<{ id: string; order: number; title: string; points: number }[]>`
    SELECT id, "order", title, points FROM tasks WHERE "examId" = ${exam.id} ORDER BY "order", id`;
  return orderForStudent(exam, userId, tasks);
}

// A task of a published, visible EXAM for the exam-flow task routes (view,
// draft, run), with its test cases in order and the caller's in-progress
// attempt. 404 for anything else — a practice set's task included (those go
// through routes/practice.ts); 409 without an in-progress attempt, so the
// statement and the test inputs aren't readable (or runnable) before the
// exam opens, before starting, or after the attempt ended. An attempt past
// its deadline (+ DRAFT_GRACE_MS) is settled here and counts as ended.
export async function findStudentExamTask(taskId: string, userId: string) {
  const [row] = await sql<
    (Task & { examStatus: string; examMode: string; examCourseId: string | null; editorCompletion: boolean; shuffleTasks: boolean })[]
  >`
    SELECT t.*, e.status AS "examStatus", e.mode AS "examMode", e."courseId" AS "examCourseId",
      e."editorCompletion", e."shuffleTasks"
    FROM tasks t JOIN exams e ON e.id = t."examId"
    WHERE t.id = ${taskId}`;
  if (row) await assertNotWithdrawn({ id: row.examId, status: row.examStatus as ExamStatus, mode: row.examMode as ExamMode }, userId);
  if (
    !row ||
    row.examStatus !== 'PUBLISHED' ||
    row.examMode !== 'EXAM' ||
    !(await examVisibleTo(row.examCourseId, userId))
  ) {
    throw notFound('問題が見つかりません。');
  }
  const { examStatus: _status, examMode: _mode, examCourseId: _courseId, editorCompletion, shuffleTasks, ...plain } = row;
  const task = { ...(await withTestCases(sql, [plain]))[0]!, editorCompletion };
  if (shuffleTasks) task.order = (await ordersForStudent([task.examId], userId)).get(task.id) ?? task.order;
  const attempt = await latestAttempt(task.examId, userId);
  if (
    !attempt ||
    attempt.status !== 'IN_PROGRESS' ||
    (await maybeSettleAttempt(attempt.id))
  ) {
    throw new HttpError(409, '進行中の受験がありません。試験を開始してください。');
  }
  return { task, attempt };
}

/**
 * A test case's files for a student: the input files like `input`, of the
 * expected ones a hidden test case's only the names (the browser's 実行 has to
 * know what to read back).
 */
export function studentFiles(tc: Pick<TestCase, 'files' | 'expectedFiles' | 'isSample'>) {
  return {
    files: tc.files,
    expectedFiles: tc.isSample ? tc.expectedFiles : tc.expectedFiles.map(({ name }) => ({ name })),
  };
}

// What a student sees of a task: a hidden test case exposes only its `input`.
// `taskVersion` changes with any of it, so the page notices a correction made
// while the exam is running.
export function studentTaskView(task: Task & { testCases: TestCase[]; editorCompletion: boolean }) {
  const view = {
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
    testCases: task.testCases.map((tc) => ({
      id: tc.id,
      input: tc.input,
      order: tc.order,
      isSample: tc.isSample,
      expectedOutput: tc.isSample ? tc.expectedOutput : undefined,
      ...studentFiles(tc),
    })),
  };
  return {
    task: view,
    taskVersion: versionOf(view),
    statementVersion: statementVersion({
      ...view,
      samples: view.testCases.filter((tc) => tc.isSample).map((tc) => [tc.input, tc.expectedOutput ?? '', tc.files, tc.expectedFiles]),
    }),
  };
}

function versionOf(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('base64url').slice(0, 16);
}

// Changes only with what the student reads of a task, unlike taskVersion,
// which also covers hidden inputs.
function statementVersion(t: { title: string; statementMarkdown: string; points: number; samples: unknown[][] }): string {
  return versionOf([t.title, t.statementMarkdown, t.points, t.samples]);
}

// What the answering pages ask for every half minute: the teacher's messages,
// the current deadline and which statements were corrected. 409 once the
// attempt is over.
export async function getExamLive(examId: string, userId: string) {
  const exam = await publishedExam(examId, userId);
  if (!exam || !(await examVisibleTo(exam.courseId, userId))) throw notFound('試験が見つかりません。');
  const attempt = await latestAttempt(exam.id, userId);
  if (!attempt || attempt.status !== 'IN_PROGRESS' || (await maybeSettleAttempt(attempt.id))) {
    throw new HttpError(409, '進行中の受験がありません。');
  }
  const tasks = await sql<{ id: string; title: string; statementMarkdown: string; points: number; samples: unknown[][] }[]>`
    SELECT t.id, t.title, t."statementMarkdown", t.points,
      coalesce((SELECT jsonb_agg(jsonb_build_array(c.input, c."expectedOutput", c.files, c."expectedFiles") ORDER BY c."order", c.id)
        FROM test_cases c WHERE c."taskId" = t.id AND c."isSample"), '[]') AS samples
    FROM tasks t WHERE t."examId" = ${exam.id}`;
  const { deadline } = await attemptView(attempt.id);
  return {
    deadline,
    serverNow: new Date(),
    notices: await examNotices(exam.id),
    statementVersions: Object.fromEntries(tasks.map((t) => [t.id, statementVersion(t)])),
  };
}

// While a student takes an exam, their practice submissions and notes and
// earlier exams' answers stay closed, and so does 自由に試す (its code is kept in
// the browser, so the page asks: GET /api/student/playground), unless the exam allows them.
export async function assertNotTakingExam(userId: string): Promise<void> {
  const taking = await sql<{ id: string; title: string }[]>`
    SELECT a.id, e.title FROM exam_attempts a JOIN exams e ON e.id = a."examId"
    WHERE a."studentId" = ${userId} AND a.status = 'IN_PROGRESS'
      AND e.status = 'PUBLISHED' AND NOT e."practiceDuringExam"`;
  for (const { id, title } of taking) {
    if (await maybeSettleAttempt(id)) continue;
    throw new HttpError(403, `「${title}」の受験中は、演習・自由に試す・過去の結果を開けません。提出してから開いてください。`);
  }
}

// How long after an attempt ended its task page may still report 操作の記録
// (the report sent when the page is left can arrive after the submit).
const ACTIVITY_GRACE_MS = 2 * 60 * 1000;

// The task and attempt an exam task page's 操作の記録 belongs to: the caller's
// latest attempt while it is in progress or ended under ACTIVITY_GRACE_MS ago.
// 404 like findStudentExamTask for a task the caller can't see, 409 otherwise.
export async function findActivityAttempt(taskId: string, userId: string, now: Date = new Date()) {
  const [row] = await sql<{ examId: string; status: string; mode: string; courseId: string | null }[]>`
    SELECT t."examId", e.status, e.mode, e."courseId"
    FROM tasks t JOIN exams e ON e.id = t."examId"
    WHERE t.id = ${taskId}`;
  if (!row || row.status !== 'PUBLISHED' || row.mode !== 'EXAM' || !(await examVisibleTo(row.courseId, userId))) {
    throw notFound('問題が見つかりません。');
  }
  const attempt = await latestAttempt(row.examId, userId);
  const open =
    attempt &&
    (attempt.status === 'IN_PROGRESS' ||
      (attempt.submittedAt !== null && now.getTime() - attempt.submittedAt.getTime() <= ACTIVITY_GRACE_MS));
  if (!open) throw new HttpError(409, '進行中の受験がありません。');
  return { examId: row.examId, attemptId: attempt.id };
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
  // The draft as the page last knew it (null = none; undefined = no check).
  // Another one means a second tab or computer saved in between: nothing is
  // written and that draft is returned as `conflict`, for the student to choose.
  expectedCode?: string | null,
): Promise<{ draft: TaskDraft; conflict: boolean }> {
  return sql.begin(async (tx) => {
    const rows = await tx<{ status: string }[]>`
      SELECT status FROM exam_attempts WHERE id = ${attemptId} FOR UPDATE`;
    if (rows[0]?.status !== 'IN_PROGRESS') {
      throw new HttpError(409, '進行中の受験がありません。試験を開始してください。');
    }
    const [current] = await tx<TaskDraft[]>`
      SELECT * FROM task_drafts WHERE "attemptId" = ${attemptId} AND "taskId" = ${taskId}`;
    if (current && expectedCode !== undefined && current.code !== expectedCode && current.code !== data.code) {
      return { draft: current, conflict: true };
    }
    const [draft] = await tx<TaskDraft[]>`
      INSERT INTO task_drafts ${tx({ attemptId, taskId, ...data })}
      ON CONFLICT ("attemptId", "taskId") DO UPDATE SET
        code = EXCLUDED.code,
        "keystrokeCount" = EXCLUDED."keystrokeCount",
        "pasteCount" = EXCLUDED."pasteCount",
        "pastedCharCount" = EXCLUDED."pastedCharCount",
        "timeSpentSeconds" = EXCLUDED."timeSpentSeconds"
      RETURNING *`;
    return { draft: draft!, conflict: false };
  });
}

// `maxAttempts === null` means unlimited retakes.
export function canStartAnother(maxAttempts: number | null, submittedCount: number): boolean {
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
  const [a] = await sql<(ExamAttempt & { timeLimitMinutes: number | null; closesAt: Date | null })[]>`
    SELECT a.*, e."timeLimitMinutes", e."closesAt"
    FROM exam_attempts a JOIN exams e ON e.id = a."examId"
    WHERE a.id = ${attemptId}`;
  if (!a) throw notFound('受験が見つかりません。');
  const drafts = await sql<{ taskId: string }[]>`SELECT "taskId" FROM task_drafts WHERE "attemptId" = ${attemptId}`;
  const own = await accommodationFor(a.examId, a.studentId);
  return {
    id: a.id,
    attemptNumber: a.attemptNumber,
    startedAt: a.startedAt,
    // Non-null: an ExamAttempt only ever exists for a mode:EXAM exam (see the
    // guard in startAttempt below), and EXAM mode requires
    // timeLimitMinutes at creation (server/src/routes/exams.ts).
    deadline: attemptDeadline(
      a.startedAt,
      a.timeLimitMinutes!,
      studentClosesAt(a.closesAt, own.lateClosesAt),
      own.extraMinutes,
    ),
    draftedTaskIds: drafts.map((d) => d.taskId),
  };
}

// GET /api/student/exams: every visible published exam with this student's
// state (attempts used, in progress, grading, can start, latest score).
// Settles expired in-progress attempts first.
export async function listStudentExams(
  userId: string,
): Promise<{ exams: StudentExamSummary<Date>[]; serverNow: Date }> {
  const enrolled = await enrolledCourseIds(userId);
  const examRows = (
    await sql<(Exam & { courseName: string | null })[]>`
      SELECT e.*, c.name AS "courseName" FROM exams e LEFT JOIN courses c ON c.id = e."courseId"
      WHERE e.status = 'PUBLISHED' AND e.mode = 'EXAM'
      ORDER BY e."createdAt" DESC, e.id`
  ).filter((e) => examVisible(e.courseId, enrolled));
  const examIds = examRows.map((e) => e.id);
  if (examIds.length === 0) return { exams: [], serverNow: new Date() };

  const taskRows = await sql<{ examId: string; points: number; language: Language }[]>`
    SELECT "examId", points, language FROM tasks WHERE "examId" IN ${sql(examIds)}`;
  const tasksByExam = groupBy(taskRows, (t) => t.examId);
  const exams = examRows.map((e) => ({ ...e, tasks: tasksByExam.get(e.id) ?? [] }));

  const loadAttempts = () =>
    sql<ExamAttempt[]>`SELECT * FROM exam_attempts WHERE "studentId" = ${userId} AND "examId" IN ${sql(examIds)}`;
  let attempts = await loadAttempts();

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
    attempts = await loadAttempts();
  }

  const grants = await sql<ExamAttemptGrant[]>`
    SELECT * FROM exam_attempt_grants WHERE "studentId" = ${userId} AND "examId" IN ${sql(examIds)}`;
  const extraAttemptsByExam = new Map(grants.map((g) => [g.examId, g.extraAttempts]));
  const lateAccess = await sql<ExamLateAccess[]>`
    SELECT * FROM exam_late_access WHERE "studentId" = ${userId} AND "examId" IN ${sql(examIds)}`;
  const lateClosesAtByExam = new Map(lateAccess.map((l) => [l.examId, l.closesAt]));

  const byExam = groupBy(attempts, (a) => a.examId);
  const classAverages = await classAverageScores(
    exams.filter((e) => e.resultsReleased && !e.scoresHeld && !e.isTrial).map((e) => e.id),
  );

  const returned = await returnedTimes(
    exams.flatMap((e) => (byExam.get(e.id) ?? []).filter((a) => a.status === 'SUBMITTED').map((a) => a.id)),
  );

  const now = Date.now();
  return {
    // The list reloads itself when the next exam opens or closes.
    serverNow: new Date(now),
    exams: exams.map((exam) => {
      const list = (byExam.get(exam.id) ?? []).sort((a, b) => b.attemptNumber - a.attemptNumber);
      const latest = list[0] ?? null;
      // "Finished" attempts (SUBMITTED, or GRADING = submitted and being
      // graded on the judge) count toward the cap.
      const finished = list.filter((a) => a.status === 'SUBMITTED' || a.status === 'GRADING');
      const hasInProgress = latest?.status === 'IN_PROGRESS';
      const grading = latest?.status === 'GRADING';
      const latestSubmitted = list.find((a) => a.status === 'SUBMITTED') ?? null; // desc by attemptNumber
      const scoreHidden = hasInProgress || grading || exam.scoresHeld;
      const { closesAt, notYetOpen, closed } = studentWindow(
        exam,
        { lateClosesAt: lateClosesAtByExam.get(exam.id) ?? null },
        now,
      );
      const maxAttempts = effectiveMaxAttempts(exam.maxAttempts, extraAttemptsByExam.get(exam.id) ?? 0);
      return {
        id: exam.id,
        title: exam.title,
        description: exam.description,
        courseId: exam.courseId,
        courseName: exam.courseName,
        createdAt: exam.createdAt,
        timeLimitMinutes: exam.timeLimitMinutes!, // an EXAM always has one (routes/exams.ts)
        taskCount: exam.tasks.length,
        totalPoints: exam.tasks.reduce((sum, t) => sum + t.points, 0),
        languages: [...new Set(exam.tasks.map((t) => t.language))],
        maxAttempts, // null = unlimited; includes this student's extra attempts
        opensAt: exam.opensAt,
        closesAt, // this student's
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
        latestScore: scoreHidden ? null : (latestSubmitted?.score ?? null),
        // Published recently and never started (新着).
        isNew: list.length === 0 && isRecentlyPublished(exam.publishedAt, exam.opensAt, now),
        // お試し試験: graded, but not counted in the dashboard's averages.
        isTrial: exam.isTrial,
        practiceDuringExam: exam.practiceDuringExam,
        needsStartCode: exam.startCode !== null,
        // When the score shown was submitted (the score chart's order).
        latestSubmittedAt: scoreHidden ? null : (latestSubmitted?.submittedAt ?? null),
        // 返却待ち: graded, but the teacher returns the scores later.
        scoresHeld: exam.scoresHeld,
        // 返却あり: when a teacher last released or wrote something.
        returnedAt: scoreHidden || !latestSubmitted ? null : (returned.get(latestSubmitted.id) ?? null),
        // The class's average score, only once results are released and at
        // least CLASS_AVERAGE_MIN_STUDENTS have one (see classAverageScores).
        classAverageScore: classAverages.get(exam.id) ?? null,
        // 受験の記録: every finished attempt, oldest first. Scores are hidden
        // while a retake is in progress, like latestScore; a GRADING one has
        // no score yet.
        attempts: [...finished]
          .sort((a, b) => a.attemptNumber - b.attemptNumber)
          .map((a) => ({
            attemptNumber: a.attemptNumber,
            submittedAt: a.submittedAt,
            grading: a.status === 'GRADING',
            score: hasInProgress || exam.scoresHeld || a.status !== 'SUBMITTED' ? null : a.score,
          })),
      };
    }),
  };
}

// Per submitted attempt, the last time a teacher gave the student something to
// look at: the scores or the detail released after the submit, a comment, a
// 講評 or an answer to a 申告. Absent = nothing.
async function returnedTimes(attemptIds: string[]): Promise<Map<string, Date>> {
  if (attemptIds.length === 0) return new Map();
  const rows = await sql<{ id: string; at: Date | null }[]>`
    SELECT a.id, GREATEST(
      CASE WHEN e."returnedAt" > a."submittedAt" THEN e."returnedAt" END,
      CASE WHEN a.feedback IS NOT NULL THEN a."feedbackAt" END,
      (SELECT max(f."updatedAt") FROM submission_feedback f JOIN submissions s ON s.id = f."submissionId"
        WHERE s."attemptId" = a.id),
      (SELECT max(c."decidedAt") FROM code_claims c WHERE c."attemptId" = a.id)) AS at
    FROM exam_attempts a JOIN exams e ON e.id = a."examId"
    WHERE a.id IN ${sql(attemptIds)}`;
  return new Map(rows.flatMap((r) => (r.at ? [[r.id, r.at] as const] : [])));
}

// A class average is shown to students only from this many graded students
// on, so it can't be used to work out a classmate's score.
const CLASS_AVERAGE_MIN_STUDENTS = 5;

// Average of every targeted student's latest SUBMITTED score per exam (the
// same rule as the teacher's results: STUDENT accounts, the course's
// enrollees for a course exam), for the exams with enough students.
async function classAverageScores(examIds: string[]): Promise<Map<string, number>> {
  if (examIds.length === 0) return new Map();
  const rows = await sql<{ examId: string; students: number; average: number }[]>`
    SELECT "examId", count(*)::int AS students, avg(score)::float8 AS average
    FROM (
      SELECT DISTINCT ON (a."examId", a."studentId") a."examId", a.score
      FROM exam_attempts a
      JOIN users u ON u.id = a."studentId" AND u.role = 'STUDENT'
      JOIN exams e ON e.id = a."examId"
      WHERE a."examId" IN ${sql(examIds)} AND a.status = 'SUBMITTED' AND a.score IS NOT NULL
        AND (e."courseId" IS NULL OR EXISTS (
          SELECT 1 FROM enrollments en WHERE en."courseId" = e."courseId" AND en."userId" = a."studentId"))
      ORDER BY a."examId", a."studentId", a."attemptNumber" DESC
    ) latest
    GROUP BY "examId"`;
  return new Map(
    rows
      .filter((r) => r.students >= CLASS_AVERAGE_MIN_STUDENTS)
      .map((r) => [r.examId, Math.round(r.average * 10) / 10]),
  );
}

// Begin a new attempt (or resume the in-progress one). Explicit action — not a
// side effect of viewing the exam — so merely opening the dashboard never
// burns an attempt.
export async function startAttempt(examId: string, userId: string, startCode?: string) {
  const exam = await publishedExam(examId, userId);
  if (!exam || !(await examVisibleTo(exam.courseId, userId))) {
    // Also 404s for a mode:PRACTICE exam (excluded by the query above) —
    // practice-mode exams never have an ExamAttempt, see routes/practice.ts.
    throw notFound('試験が見つかりません。');
  }
  const [hasTask] = await sql`SELECT 1 FROM tasks WHERE "examId" = ${exam.id} LIMIT 1`;
  if (!hasTask) {
    throw new HttpError(400, 'この試験にはまだ問題が登録されていません。');
  }
  const own = await accommodationFor(exam.id, userId);
  const { notYetOpen, closed } = studentWindow(exam, own);
  if (notYetOpen) {
    throw new HttpError(409, 'この試験はまだ開始できません。');
  }
  if (closed) {
    throw new HttpError(409, 'この試験の受付は終了しました。');
  }

  const latest = await latestAttempt(exam.id, userId);
  if (latest && latest.status === 'IN_PROGRESS') {
    const settled = await maybeSettleAttempt(latest.id);
    if (!settled) {
      return { created: false, attempt: await attemptView(latest.id) };
    }
  }

  const all = await attemptsOf(exam.id, userId);
  if (all.some((a) => a.status === 'GRADING')) {
    throw new HttpError(409, '前回の提出を採点中です。採点が終わってからもう一度お試しください。');
  }
  const submittedCount = all.filter((a) => a.status === 'SUBMITTED').length;
  const maxAttempts = effectiveMaxAttempts(exam.maxAttempts, own.extraAttempts);
  if (!canStartAnother(maxAttempts, submittedCount)) {
    throw new HttpError(409, 'この試験の受験可能回数を超えています。');
  }

  // Only a new attempt asks for it; resuming one returned above.
  assertStartCode(exam, userId, startCode);

  // startedAt by this server's clock, not the database's: the deadline is
  // compared with this one, so a difference would change everyone's time.
  const nextNumber = all.reduce((max, a) => Math.max(max, a.attemptNumber), 0) + 1;
  try {
    const [created] = await sql<{ id: string }[]>`
      INSERT INTO exam_attempts ("examId", "studentId", "attemptNumber", status, "startedAt")
      VALUES (${exam.id}, ${userId}, ${nextNumber}, 'IN_PROGRESS', ${new Date()})
      RETURNING id`;
    return { created: true, attempt: await attemptView(created!.id) };
  } catch (err) {
    // Two rapid "受験する" clicks race to create the same attemptNumber; the
    // unique constraint rejects the loser. Fall back to whatever attempt now
    // exists.
    if (isUniqueViolation(err)) {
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
  const examRow = await publishedExam(examId, userId);
  if (!examRow || !(await examVisibleTo(examRow.courseId, userId))) {
    throw notFound('試験が見つかりません。');
  }
  const exam = { ...examRow, tasks: await taskSummaries(examRow, userId) };

  const latest = await latestAttempt(exam.id, userId);
  if (latest && latest.status === 'IN_PROGRESS') {
    await maybeSettleAttempt(latest.id);
  }

  const all = await attemptsOf(exam.id, userId);
  const current = all[0]?.status === 'IN_PROGRESS' ? all[0] : null;
  const grading = all[0]?.status === 'GRADING';
  const submittedCount = all.filter((a) => a.status === 'SUBMITTED' || a.status === 'GRADING').length;
  const own = await accommodationFor(exam.id, userId);
  const { closesAt, open } = studentWindow(exam, own);
  const maxAttempts = effectiveMaxAttempts(exam.maxAttempts, own.extraAttempts);

  return {
    exam: {
      id: exam.id,
      title: exam.title,
      description: exam.description,
      timeLimitMinutes: exam.timeLimitMinutes,
      tasks: exam.tasks,
      maxAttempts,
      opensAt: exam.opensAt,
      closesAt, // this student's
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
      open &&
      canStartAnother(maxAttempts, submittedCount),
  };
}

// The review page before the final submit: per task, whether it has a saved
// draft (and its code, to spot unsaved local edits). 404 if there is no in-progress attempt; 409 if the deadline passed and it
// was auto-finalized as a result of this call.
export async function getAttemptReview(examId: string, userId: string) {
  const examRow = await publishedExam(examId, userId);
  if (!examRow) {
    throw notFound('試験が見つかりません。');
  }
  const exam = {
    ...examRow,
    tasks: orderForStudent(
      examRow,
      userId,
      await sql<Task[]>`SELECT * FROM tasks WHERE "examId" = ${examRow.id} ORDER BY "order", id`,
    ),
  };

  const latest = await latestAttempt(exam.id, userId);
  if (!latest || latest.status !== 'IN_PROGRESS') {
    throw notFound('進行中の受験がありません。');
  }
  if (await maybeSettleAttempt(latest.id, 0)) {
    throw new HttpError(409, '制限時間が終了したため、受験は自動的に提出されました。');
  }

  const drafts = await sql<TaskDraft[]>`SELECT * FROM task_drafts WHERE "attemptId" = ${latest.id}`;
  const draftByTask = new Map(drafts.map((d) => [d.taskId, d]));
  const { deadline } = await attemptView(latest.id);
  const maxAttempts = effectiveMaxAttempts(exam.maxAttempts, (await accommodationFor(exam.id, userId)).extraAttempts);
  const finished = (await attemptsOf(exam.id, userId)).filter((a) => a.status !== 'IN_PROGRESS').length;

  return {
    // How many more times the exam can be taken after this submit (null = no limit).
    attemptsLeftAfter: maxAttempts === null ? null : Math.max(0, maxAttempts - finished - 1),
    attempt: {
      id: latest.id,
      attemptNumber: latest.attemptNumber,
      startedAt: latest.startedAt,
      deadline,
    },
    // The server was started a moment ago and waits with the auto-submit, in
    // case a teacher extends the time (holdSettling()).
    heldUntil: deadline.getTime() <= Date.now() ? settlingHeldUntil() : null,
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
  const exam = await publishedExam(examId, userId);
  if (!exam) {
    throw notFound('試験が見つかりません。');
  }

  const latest = await latestAttempt(exam.id, userId);
  if (!latest || latest.status !== 'IN_PROGRESS') {
    throw new HttpError(409, 'この試験には進行中の受験がありません。');
  }
  // Past the deadline the attempt is finalized at the deadline (submit time =
  // the deadline, not this late click).
  if (await maybeSettleAttempt(latest.id, 0)) {
    throw new HttpError(409, '制限時間を過ぎたため、締切の時点で自動的に提出しました。');
  }

  // While finalizing is held after a start, a submit may come after the deadline.
  const { deadline } = await attemptView(latest.id);
  const submittedAt = new Date(Math.min(Date.now(), deadline.getTime()));
  if (!(await beginGrading(latest.id, submittedAt))) {
    throw new HttpError(409, 'この受験は既に提出済みです。');
  }
  return {
    attempt: { attemptNumber: latest.attemptNumber, status: 'GRADING', submittedAt, score: null },
  };
}

// What teachers wrote on a student's earlier attempts: 講評, the comments and
// the replies to 申告. No code and no verdicts.
async function pastFeedback(attempts: ExamAttempt[], tasks: { id: string; order: number }[]) {
  if (attempts.length === 0) return [];
  const rows = await sql<{ attemptId: string; kind: 'comment' | 'reply'; taskId: string; taskTitle: string; text: string }[]>`
    SELECT x.*, t.title AS "taskTitle" FROM (
      SELECT s."attemptId", s."taskId", 'comment' AS kind, f.comment AS text
      FROM submission_feedback f JOIN submissions s ON s.id = f."submissionId"
      WHERE s."attemptId" IN ${sql(attempts.map((a) => a.id))}
      UNION ALL
      SELECT "attemptId", "taskId", 'reply', reply FROM code_claims
      WHERE "attemptId" IN ${sql(attempts.map((a) => a.id))} AND status <> 'PENDING' AND reply <> ''
    ) x JOIN tasks t ON t.id = x."taskId"
    ORDER BY x.kind`;
  const orders = new Map(tasks.map((t) => [t.id, t.order]));
  return attempts
    .map((a) => ({
      attemptNumber: a.attemptNumber,
      feedback: a.feedback,
      items: rows
        .filter((r) => r.attemptId === a.id)
        .map(({ kind, taskId, taskTitle, text }) => ({ kind, taskOrder: orders.get(taskId) ?? 0, taskTitle, text }))
        .sort((x, y) => x.taskOrder - y.taskOrder),
    }))
    .filter((a) => a.feedback || a.items.length > 0);
}

// Latest SUBMITTED attempt's result — the exam's finished/summary page.
export async function getStudentResult(examId: string, userId: string) {
  const examRow = await publishedExam(examId, userId);
  if (!examRow || !(await examVisibleTo(examRow.courseId, userId))) {
    throw notFound('試験が見つかりません。');
  }
  const exam = { ...examRow, tasks: await taskSummaries(examRow, userId) };

  let all = await attemptsOf(exam.id, userId);
  // Only check deadline settlement when the latest attempt is still IN_PROGRESS
  // (avoids redundant queries while polling a GRADING or SUBMITTED attempt).
  if (all[0]?.status === 'IN_PROGRESS') {
    const settled = await maybeSettleAttempt(all[0].id);
    if (settled) {
      all = await attemptsOf(exam.id, userId);
    }
  }

  const finished = all.filter((a) => a.status === 'SUBMITTED' || a.status === 'GRADING');
  const latestSubmitted = all.find((a) => a.status === 'SUBMITTED') ?? null;
  const hasInProgress = all.some((a) => a.status === 'IN_PROGRESS');
  const gradingAttempt = all[0]?.status === 'GRADING' ? all[0] : null;
  const totalPoints = exam.tasks.reduce((sum, t) => sum + t.points, 0);
  // Effective cap (incl. the teacher's もう1回受けさせる grants), in both the
  // grading and the graded answer.
  const own = await accommodationFor(exam.id, userId);
  const maxAttempts = effectiveMaxAttempts(exam.maxAttempts, own.extraAttempts);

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
      resultsReleased: exam.resultsReleased && !exam.scoresHeld,
      scoresHeld: exam.scoresHeld,
      returnedAt: null,
      queuePosition: queueInfo?.position ?? null,
      gradingTotal: queueInfo?.total ?? null,
      attempt: {
        id: gradingAttempt.id,
        attemptNumber: gradingAttempt.attemptNumber,
        score: null,
        submittedAt: gradingAttempt.submittedAt,
        startedAt: gradingAttempt.startedAt,
        feedback: null,
      },
      claims: await studentClaims(gradingAttempt.id),
      canClaim: claimsOpen(exam, gradingAttempt),
      pastFeedback: [],
      perTask: [],
    };
  }

  // As startAttempt decides: within the exam's window, too.
  const canRetake = studentWindow(exam, own).open && !hasInProgress && canStartAnother(maxAttempts, finished.length);

  const base = {
    exam: { id: exam.id, title: exam.title, tasks: exam.tasks, totalPoints },
    attemptsUsed: finished.length,
    maxAttempts,
    canRetake,
    grading: false,
    // The teacher released each task's detail (studentResultDetail.ts).
    resultsReleased: exam.resultsReleased && !exam.scoresHeld,
    scoresHeld: exam.scoresHeld,
    returnedAt: null as Date | null,
  };

  if (!latestSubmitted) {
    return { ...base, attempt: null, claims: [], canClaim: false, pastFeedback: [], perTask: [] };
  }

  const claims = await studentClaims(latestSubmitted.id);
  const canClaim = claimsOpen(exam, latestSubmitted);
  if (exam.scoresHeld) {
    // Submitted; everything a teacher or the judge says about it waits.
    const { id, attemptNumber, submittedAt, startedAt } = latestSubmitted;
    return {
      ...base,
      attempt: { id, attemptNumber, submittedAt, startedAt, score: null, feedback: null },
      claims,
      canClaim,
      pastFeedback: [],
      perTask: [],
    };
  }

  const subs = await sql<Submission[]>`SELECT * FROM submissions WHERE "attemptId" = ${latestSubmitted.id}`;
  const feedback = subs.length
    ? await sql<{ submissionId: string; comment: string }[]>`
        SELECT "submissionId", comment FROM submission_feedback WHERE "submissionId" IN ${sql(subs.map((x) => x.id))}`
    : [];
  const feedbackBySubmission = new Map(feedback.map((f) => [f.submissionId, f.comment]));
  return {
    ...base,
    returnedAt: hasInProgress ? null : ((await returnedTimes([latestSubmitted.id])).get(latestSubmitted.id) ?? null),
    attempt: {
      id: latestSubmitted.id,
      attemptNumber: latestSubmitted.attemptNumber,
      score: latestSubmitted.score ?? 0,
      submittedAt: latestSubmitted.submittedAt,
      startedAt: latestSubmitted.startedAt,
      // 講評, like the comments below.
      feedback: latestSubmitted.feedback,
    },
    claims,
    canClaim,
    // Like latestScore: nothing of a past attempt while a retake is running.
    pastFeedback: hasInProgress ? [] : await pastFeedback(all.filter((a) => a.status === 'SUBMITTED' && a !== latestSubmitted), exam.tasks),
    perTask: exam.tasks.map((t) => {
      const s = subs.find((x) => x.taskId === t.id);
      return {
        taskId: t.id,
        status: s?.overallStatus ?? null,
        score: s?.score ?? 0,
        // The teacher's comment on this answer, shown whether or not the
        // detail is released.
        feedback: (s && feedbackBySubmission.get(s.id)) ?? null,
      };
    }),
  };
}
