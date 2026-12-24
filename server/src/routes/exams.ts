import { auditExamChange } from '../lib/changeAudit.ts';
import { submittedCodes } from '../lib/submittedCodes.ts';
import { signalReviewSchema, updateSignalReview } from '../lib/signalReviews.ts';
import { getTaskFailures } from '../lib/taskFailures.ts';
import { practiceTaskActivity } from '../lib/activityLog.ts';
import { z } from '../lib/schema.ts';
import { recordAudit } from '../lib/auditLog.ts';
import { defined, sql, updateById } from '../lib/db.ts';
import type { Exam, PracticeSubmission, Task, User } from '../lib/dbTypes.ts';
import { examTasks, insertTask, nextTaskOrder, withChildren } from '../lib/taskQueries.ts';
import { requireAuth, requireRole } from '../middleware/auth.ts';
import { getPracticeStats, practiceStatsCsv, type PracticeStats } from '../lib/practiceStats.ts';
import { examResultsCsv, getExamResults } from '../lib/examResults.ts';
import { getTeacherDashboard } from '../lib/teacherDashboard.ts';
import { languageSchema } from '../lib/language.ts';
import {
  parsePortableExam,
  PORTABLE_EXAM_SCHEMA,
  PORTABLE_TASK_FORMAT,
  portableTaskFileSchema,
  toPortableExam,
} from '../lib/taskPortable.ts';
import { portableImportError } from '../lib/portableErrors.ts';
import { buildSampleExam } from '../lib/sampleExams.ts';
import { assertCourseExists, maxAttemptsField, orderField, pointsField, timeLimitField } from '../lib/fields.ts';
import { assertNoConflict } from '../lib/editConflict.ts';
import { createRouter, HttpError, notFound, parseRequest } from '../lib/http.ts';
import { jsonBody } from '../lib/web.ts';
import { sendCsv } from '../lib/csv.ts';
import { acceptClaim, listClaims, pendingClaims, rejectClaim } from '../lib/codeClaims.ts';
import { practiceComments, setPracticeFeedback } from '../lib/practiceFeedback.ts';
import { embeddedImages, IMPORT_BODY_LIMIT, storeImages } from '../lib/portableImages.ts';
import { findActiveTeacher, studentNumberField } from '../lib/users.ts';
import { transferExams } from '../lib/examTransfer.ts';
import {
  accessFor,
  assertCanEditExam,
  assertCanManageEditors,
  editableExamIds,
  examAccess,
} from '../lib/examAccess.ts';
import { createExamFromPortable, duplicateExam, examSummary, portableTaskContent } from '../lib/examCopy.ts';
import { deleteExam, examDeletionImpact } from '../lib/deletion.ts';
import { getPublishIssues } from '../lib/publishCheck.ts';
import { getSubmissionDetail, setAttemptFeedback, setSubmissionFeedback } from '../lib/submissionDetail.ts';
import { historyColumns, type PracticeHistoryRow } from '../lib/practiceRegrade.ts';
import { getRegradeJob, startRegrade } from '../lib/regrade.ts';
import { isJudgeConfigured } from '../lib/judgeClient.ts';
import { addExamNotice, deleteExamNotice } from '../lib/examNotices.ts';
import { extendInProgress, resetStudentResults, setExtraAttempts, setLateAccess, setTimeExtension } from '../lib/studentAccommodations.ts';
import {
  examObjectives,
  objectivesInputSchema,
  replaceObjectives,
  scaffoldInputSchema,
  scaffoldObjectives,
} from '../lib/examObjectives.ts';

export const examsRouter = createRouter();

// An exam with its objectives and its tasks (in order), their test cases and
// solutions.
async function examWithTasks(examId: string) {
  const [exam] = await sql<Exam[]>`SELECT * FROM exams WHERE id = ${examId}`;
  if (!exam) throw notFound('試験が見つかりません。');
  const [tasks, objectives] = await Promise.all([
    withChildren(sql, await examTasks(sql, examId)),
    examObjectives(sql, examId),
  ]);
  return { ...exam, objectives, tasks };
}

// Every route here is teacher-only admin console functionality — students
// browsing published exams is a separate (Phase 4) concern with its own,
// much narrower read endpoint.
examsRouter.use(requireAuth, requireRole('TEACHER'));

// EXAM (default): the existing timed/attempt-limited flow, timeLimitMinutes
// required. PRACTICE: untimed/unlimited-retry learning support — the four
// EXAM-only fields below are meaningless there and left null/default by the
// frontend, so no such requirement applies.
const examModeSchema = z.enum(['EXAM', 'PRACTICE']);

const examInputBaseSchema = z.object({
  title: z.string().min(1, 'タイトルは必須です。'),
  description: z.string().nullable().optional(),
  // Nullable: required for mode EXAM, meaningless for mode PRACTICE — the
  // POST (create) schema below enforces that with `.superRefine`; PATCH
  // stays a plain `.partial()` of this base (same as every other field, no
  // cross-field validation there, matching its pre-existing behaviour).
  timeLimitMinutes: timeLimitField.nullable().optional(),
  // How many times a student may take this exam. `null` = unlimited; omit to
  // keep the current value (default 1 on create).
  maxAttempts: maxAttemptsField.nullable().optional(),
  // Optional scheduling window. `null` clears; omit to keep.
  opensAt: z.coerce.date().nullable().optional(),
  closesAt: z.coerce.date().nullable().optional(),
  // Class scoping. `null` → visible to every student; omit to keep.
  courseId: z.string().nullable().optional(),
  // Default Task.language for new tasks created in this exam (omit to keep;
  // the column's DEFAULT 'C' applies on create). Never retroactive.
  defaultLanguage: languageSchema.optional(),
  status: z.enum(['DRAFT', 'PUBLISHED']).optional(),
  mode: examModeSchema.optional(),
  // Let students see their submissions' detail / the model solutions
  // (lib/studentResultDetail.ts). EXAM only; omit to keep.
  resultsReleased: z.boolean().optional(),
  solutionsReleased: z.boolean().optional(),
  // お試し試験 (EXAM only): left out of the dashboards' averages.
  isTrial: z.boolean().optional(),
  // 入力補完 in the students' code editor (both modes); omit to keep.
  editorCompletion: z.boolean().optional(),
  practiceDuringExam: z.boolean().optional(),
  // Each student gets the tasks in an order of their own (EXAM only).
  shuffleTasks: z.boolean().optional(),
  // 目安の期限 (PRACTICE only). `null` clears; omit to keep.
  dueAt: z.coerce.date().nullable().optional(),
  // Keep scores and verdicts from the students until returned (EXAM only).
  scoresHeld: z.boolean().optional(),
  // 開始の合言葉 (EXAM only; lib/startCode.ts). `null` = none; omit to keep.
  startCode: z.string().trim().min(1).max(50, '合言葉は50文字以内で入力してください。').nullable().optional(),
});

const examInputSchema = examInputBaseSchema.superRefine((data, ctx) => {
  if (data.mode !== 'PRACTICE' && data.timeLimitMinutes == null) {
    ctx.addIssue({
      message: '制限時間は1分以上で入力してください。',
      path: ['timeLimitMinutes'],
    });
  }
});

const comparisonModeSchema = z.enum([
  'EXACT',
  'TRIM_TRAILING_WS',
  'IGNORE_BLANK_LINES',
  'FLOAT',
  'IGNORE_CASE',
]);

const taskInputSchema = z.object({
  // Omitted: appended after the last task.
  order: orderField.optional(),
  title: z.string().min(1, 'タイトルは必須です。'),
  statementMarkdown: z.string().default(''),
  // Omit to fall back to the exam's defaultLanguage (see the /:examId/tasks
  // handler below) rather than a hardcoded language.
  language: languageSchema.optional(),
  starterCode: z.string().nullable().optional(),
  points: pointsField.default(0),
  comparisonMode: comparisonModeSchema.optional(),
  floatTolerance: z.number().positive().optional(),
  allowPartialCredit: z.boolean().optional(),
  aiHintEnabled: z.boolean().optional(),
  aiHintMaxStage: z.number().int().min(1).max(3).optional(),
});

examsRouter.get('/dashboard', async (_req, res) => {
  const dashboard = await getTeacherDashboard();
  res.json(dashboard);
});

examsRouter.get('/', async (req, res) => {
  const [exams, editable] = await Promise.all([
    sql<(Exam & { taskCount: number; courseName: string | null; courseArchived: boolean; toReturn: number })[]>`
      SELECT e.*, c.name AS "courseName",
        c."archivedAt" IS NOT NULL AS "courseArchived",
        CASE WHEN e."scoresHeld" THEN (
          SELECT count(DISTINCT a."studentId")::int FROM exam_attempts a
          WHERE a."examId" = e.id AND a.status = 'SUBMITTED') ELSE 0 END AS "toReturn",
        (SELECT count(*)::int FROM tasks t WHERE t."examId" = e.id) AS "taskCount"
      FROM exams e LEFT JOIN courses c ON c.id = e."courseId"
      ORDER BY e."createdAt" DESC, e.id`,
    editableExamIds(req.user!),
  ]);

  res.json({
    exams: exams.map((exam) => ({ ...examSummary(exam), canEdit: editable === null || editable.has(exam.id) })),
  });
});

examsRouter.post('/', async (req, res) => {
  const input = parseRequest(examInputSchema, req.body);

  await assertCourseExists(input.courseId);
  const values = defined({
    title: input.title,
    description: input.description ?? null,
    timeLimitMinutes: input.timeLimitMinutes ?? null,
    // `undefined` → the column default (1); `null` → unlimited.
    maxAttempts: input.maxAttempts,
    opensAt: input.opensAt,
    closesAt: input.closesAt,
    courseId: input.courseId,
    defaultLanguage: input.defaultLanguage,
    status: input.status ?? 'DRAFT',
    mode: input.mode ?? 'EXAM',
    editorCompletion: input.editorCompletion,
    practiceDuringExam: input.practiceDuringExam,
    shuffleTasks: input.shuffleTasks,
    dueAt: input.dueAt,
    scoresHeld: input.scoresHeld,
    startCode: input.startCode,
    createdById: req.user!.id,
  });
  const [exam] = await sql<Exam[]>`INSERT INTO exams ${sql(values)} RETURNING *`;

  res.status(201).json({ exam });
});

// Import an entire exam (metadata + tasks/testCases/solutions) from a portable
// JSON export (`wasm-exam/v1`): a new DRAFT exam with private tasks, no
// schedule and no course (lib/examCopy.ts). The two import routes read a larger
// body than the rest, for the images in the file (app.ts leaves it to them).
const importBody = jsonBody({ limit: IMPORT_BODY_LIMIT });

examsRouter.post('/import', importBody, async (req, res) => {
  const parsed = parsePortableExam(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: portableImportError(req.body, PORTABLE_EXAM_SCHEMA, parsed.error.issues[0]) });
    return;
  }

  const { exam: meta, tasks, images = [] } = parsed.data;
  const { rewrite, missing } = await storeImages(images, [
    meta.description ?? '',
    ...tasks.flatMap((t) => [t.statementMarkdown, t.explanationMarkdown]),
  ]);
  const exam = await createExamFromPortable(
    {
      ...parsed.data,
      exam: { ...meta, description: meta.description && rewrite(meta.description) },
      tasks: tasks.map((t) => ({
        ...t,
        statementMarkdown: rewrite(t.statementMarkdown),
        explanationMarkdown: rewrite(t.explanationMarkdown),
      })),
    },
    req.user!.id,
  );
  res.status(201).json({ exam, missingImages: missing });
});

// 作問サポート: create a ready-made sample exam or practice set (fixed
// content in lib/sampleExams.ts, tasks/test cases/solutions in `language`).
const sampleInputSchema = z.object({
  mode: examModeSchema,
  language: languageSchema,
});

examsRouter.post('/samples', async (req, res) => {
  const parsed = sampleInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'モードと言語を指定してください。' });
    return;
  }
  const exam = await createExamFromPortable(
    buildSampleExam(parsed.data.mode, parsed.data.language),
    req.user!.id,
  );
  res.status(201).json({ exam });
});

// Export an entire exam (metadata + tasks/testCases/solutions) as a portable
// JSON file (`wasm-exam/v1`).
examsRouter.get('/:examId/export', async (req, res) => {
  const exam = await examWithTasks(req.params.examId);
  const payload = {
    ...toPortableExam(exam),
    images: await embeddedImages([exam.description ?? '', ...exam.tasks.flatMap((t) => [t.statementMarkdown, t.explanationMarkdown])]),
  };
  const safeName = exam.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || 'exam';
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="exam.json"; filename*=UTF-8''${encodeURIComponent(`${safeName}.json`)}`,
  );
  res.send(JSON.stringify(payload, null, 2));
});

// Duplicate an entire exam (lib/examCopy.ts duplicateExam). Optional body
// `{ as: 'PRACTICE' }` copies a timed exam as an untimed practice set.
const duplicateExamSchema = z.object({ as: z.literal('PRACTICE').optional() }).optional();

examsRouter.post('/:examId/duplicate', async (req, res) => {
  const parsedBody = duplicateExamSchema.safeParse(req.body ?? undefined);
  if (!parsedBody.success) {
    res.status(400).json({ error: parsedBody.error.issues[0]?.message ?? 'invalid_request' });
    return;
  }
  const asPractice = parsedBody.data?.as === 'PRACTICE';
  const exam = await duplicateExam(req.params.examId, req.user!.id, asPractice);
  res.status(201).json({ exam });
});

// Pre-publish sanity check (lib/publishCheck.ts). Advisory only.
examsRouter.get('/:examId/publish-check', async (req, res) => {
  res.json({ issues: await getPublishIssues(req.params.examId) });
});

// Teacher-only bundle of every task's test cases + matching reference solution
// so ExamDetailPage can verify all solutions in one pass.
examsRouter.get('/:examId/verification-bundle', async (req, res) => {
  const exam = await examWithTasks(req.params.examId);
  res.json({
    tasks: exam.tasks.map((t) => ({
      id: t.id,
      order: t.order,
      title: t.title,
      language: t.language,
      comparisonMode: t.comparisonMode,
      floatTolerance: t.floatTolerance,
      testCases: t.testCases.map((tc) => ({
        id: tc.id,
        order: tc.order,
        input: tc.input,
        expectedOutput: tc.expectedOutput,
        isSample: tc.isSample,
        timeLimitMs: tc.timeLimitMs,
        memoryLimitMb: tc.memoryLimitMb,
      })),
      solutionCode: t.solutions.find((s) => s.language === t.language)?.code ?? null,
      points: t.points,
      allowPartialCredit: t.allowPartialCredit,
      starterCode: t.starterCode,
      wrongAnswers: t.wrongAnswers.map(({ note, code }) => ({ note, code })),
    })),
  });
});

examsRouter.get('/:examId', async (req, res) => {
  const [exam] = await sql<Exam[]>`SELECT * FROM exams WHERE id = ${req.params.examId}`;
  if (!exam) throw notFound('試験が見つかりません。');

  const [taskRows, [createdBy], editors, objectives] = await Promise.all([
    sql<(Pick<Task, 'id' | 'order' | 'title' | 'points' | 'language' | 'objectiveId' | 'comparisonMode' | 'floatTolerance' | 'allowPartialCredit' | 'aiHintEnabled' | 'aiHintMaxStage'> & { testCaseCount: number; sampleCount: number; solutionCount: number })[]>`
      SELECT t.id, t."order", t.title, t.points, t.language, t."objectiveId",
        t."comparisonMode", t."floatTolerance", t."allowPartialCredit", t."aiHintEnabled", t."aiHintMaxStage",
        (SELECT count(*)::int FROM test_cases c WHERE c."taskId" = t.id) AS "testCaseCount",
        (SELECT count(*)::int FROM test_cases c WHERE c."taskId" = t.id AND c."isSample") AS "sampleCount",
        (SELECT count(*)::int FROM solutions s WHERE s."taskId" = t.id) AS "solutionCount"
      FROM tasks t WHERE t."examId" = ${exam.id} ORDER BY t."order", t.id`,
    sql<Pick<User, 'id' | 'studentNumber' | 'displayName'>[]>`
      SELECT id, "studentNumber", "displayName" FROM users WHERE id = ${exam.createdById}`,
    sql<{ id: string; studentNumber: string; displayName: string }[]>`
      SELECT u.id, u."studentNumber", u."displayName"
      FROM exam_editors x JOIN users u ON u.id = x."userId"
      WHERE x."examId" = ${exam.id} ORDER BY x."createdAt"`,
    examObjectives(sql, exam.id),
  ]);
  const tasks = taskRows.map(({ testCaseCount, sampleCount, solutionCount, ...t }) => ({
    ...t,
    _count: { testCases: testCaseCount, samples: sampleCount, solutions: solutionCount },
  }));

  res.json({
    exam: {
      ...exam,
      tasks,
      objectives,
      createdBy,
      editors,
      ...accessFor(req.user!, { createdById: exam.createdById, editors: editors.map((e) => ({ userId: e.id })) }),
    },
  });
});

// 学習のねらい (lib/examObjectives.ts): replace the whole list (order = the
// array's), and ねらいから問題枠を作る (objectives + placeholder tasks).
examsRouter.put('/:examId/objectives', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  const input = parseRequest(objectivesInputSchema, req.body);
  res.json({ objectives: await replaceObjectives(req.params.examId, input) });
});

examsRouter.post('/:examId/scaffold', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  const input = parseRequest(scaffoldInputSchema, req.body);
  const created = await scaffoldObjectives(req.params.examId, input);
  res.status(201).json({
    objectiveCount: created.length,
    taskCount: created.reduce((n, c) => n + c.tasks.length, 0),
  });
});

// Co-editors (lib/examAccess.ts): the creator or an administrator adds
// another teacher by 学籍番号 / removes one.
const addEditorSchema = z.object({ studentNumber: z.string().trim().min(1, '学籍番号を入力してください。') });

examsRouter.post('/:examId/editors', async (req, res) => {
  await assertCanManageEditors(req.user!, req.params.examId);
  const input = parseRequest(addEditorSchema, req.body);
  const target = await findActiveTeacher(input.studentNumber);
  const [exam] = await sql<{ createdById: string }[]>`SELECT "createdById" FROM exams WHERE id = ${req.params.examId}`;
  if (target.id === exam!.createdById) {
    res.status(400).json({ error: '作成者はすでにこの試験を編集できます。' });
    return;
  }
  await sql.begin(async (tx) => {
    const added = await tx`
      INSERT INTO exam_editors ("examId", "userId") VALUES (${req.params.examId}, ${target.id})
      ON CONFLICT ("examId", "userId") DO NOTHING`;
    if (added.count === 0) return;
    await recordAudit(tx, req.user!, { action: 'EDITORS', examId: req.params.examId, userId: target.id, detail: '追加' });
  });
  res.status(201).json({ editor: { id: target.id, studentNumber: target.studentNumber, displayName: target.displayName } });
});

// The exam's creator hands it over (or an administrator does): the new one
// manages its co-editors and finds its tasks among their own. The previous
// creator stays as a co-editor when asked.
const transferSchema = z.object({ studentNumber: studentNumberField, keepAsEditor: z.boolean().default(true) });

examsRouter.put('/:examId/creator', async (req, res) => {
  await assertCanManageEditors(req.user!, req.params.examId);
  const input = parseRequest(transferSchema, req.body);
  const target = await findActiveTeacher(input.studentNumber);
  await transferExams(sql, req.user!, { examIds: [req.params.examId], toUserId: target.id, keepAsEditor: input.keepAsEditor });
  res.json({ ok: true });
});

examsRouter.delete('/:examId/editors/:userId', async (req, res) => {
  await assertCanManageEditors(req.user!, req.params.examId);
  const { examId, userId } = req.params;
  await sql.begin(async (tx) => {
    const removed = await tx`DELETE FROM exam_editors WHERE "examId" = ${examId} AND "userId" = ${userId}`;
    if (removed.count > 0) await recordAudit(tx, req.user!, { action: 'EDITORS', examId, userId, detail: '解除' });
  });
  res.status(204).end();
});

// For the message of a conflicting save.
const EXAM_FIELD_LABELS: Record<string, string> = {
  title: 'タイトル',
  description: '説明',
  mode: 'モード',
  timeLimitMinutes: '制限時間',
  maxAttempts: '受験可能回数',
  opensAt: '受付開始',
  closesAt: '受付終了',
  courseId: '対象クラス',
  defaultLanguage: '既定の言語',
  status: '公開状態',
  resultsReleased: '結果の公開',
  solutionsReleased: '解答例の公開',
  isTrial: 'お試し試験',
  editorCompletion: '入力補完',
  practiceDuringExam: '受験中の演習・自由に試す・過去の結果',
  shuffleTasks: '問題の順番',
  dueAt: '目安の期限',
  scoresHeld: '得点の返却',
  startCode: '開始の合言葉',
};

examsRouter.patch('/:examId', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  const input = parseRequest(examInputBaseSchema.partial(), req.body);

  const [existing] = await sql<Exam[]>`SELECT * FROM exams WHERE id = ${req.params.examId}`;
  if (!existing) throw notFound('試験が見つかりません。');
  await assertCourseExists(input.courseId);

  // The partial schema can't see the other fields: check the exam as it
  // would be after the update (an EXAM without a time limit would end every
  // attempt the moment it starts).
  const mode = input.mode ?? existing.mode;
  const timeLimitMinutes =
    input.timeLimitMinutes !== undefined ? input.timeLimitMinutes : existing.timeLimitMinutes;
  if (mode === 'EXAM' && timeLimitMinutes == null) {
    res.status(400).json({ error: '制限時間は1分以上で入力してください。' });
    return;
  }
  // Attempts exist only for EXAM and practice submissions only for PRACTICE;
  // switching after students started would strand them.
  if (input.mode !== undefined && input.mode !== existing.mode) {
    const [{ used }] = await sql<{ used: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM exam_attempts WHERE "examId" = ${existing.id})
          OR EXISTS (
            SELECT 1 FROM practice_submissions s JOIN tasks t ON t.id = s."taskId" WHERE t."examId" = ${existing.id}
          ) AS used`;
    if (used) {
      res.status(409).json({
        error: '生徒の受験・提出がある試験は、試験と演習を切り替えられません。複製してから切り替えてください。',
      });
      return;
    }
  }

  const exam = await sql.begin(async (tx) => {
    const [current] = await tx<Exam[]>`SELECT * FROM exams WHERE id = ${existing.id} FOR UPDATE`;
    if (!current) throw notFound('試験が見つかりません。');
    await assertNoConflict(tx, current, input, req.body.expected, EXAM_FIELD_LABELS);
    if (input.shuffleTasks !== undefined && input.shuffleTasks !== current.shuffleTasks) {
      const [answering] = await tx`
        SELECT 1 FROM exam_attempts WHERE "examId" = ${current.id} AND status = 'IN_PROGRESS' LIMIT 1`;
      if (answering) throw new HttpError(409, '受験中の生徒がいるため、問題の順番の設定は変えられません。');
    }
    const returned =
      (current.scoresHeld && input.scoresHeld === false) || (!current.resultsReleased && input.resultsReleased === true);
    const updated = (await updateById<Exam>(tx, 'exams', current.id, {
      ...input,
      updatedById: req.user!.id,
      ...(returned && { returnedAt: new Date() }),
    }))!;
    await auditExamChange(tx, req.user!, current, updated);
    if (updated.status !== current.status) {
      await recordAudit(tx, req.user!, {
        action: 'EXAM_STATUS',
        examId: current.id,
        detail: updated.status === 'PUBLISHED' ? '下書き → 公開' : '公開 → 下書き',
      });
    }
    const released = [
      { name: '得点と判定', before: !current.scoresHeld, after: !updated.scoresHeld },
      { name: '結果の詳細', before: current.resultsReleased, after: updated.resultsReleased },
      { name: '解答例', before: current.solutionsReleased, after: updated.solutionsReleased },
    ].filter((r) => r.before !== r.after);
    if (released.length > 0) {
      await recordAudit(tx, req.user!, {
        action: 'RESULTS_RELEASE',
        examId: current.id,
        detail: released.map((r) => `${r.name}を${r.after ? '公開' : '非公開に'}`).join('、'),
      });
    }
    return updated;
  });
  res.json({ exam });
});

examsRouter.delete('/:examId', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  await deleteExam(req.user!, req.params.examId);
  res.status(204).end();
});

// What deleting the exam would take with it, for the confirmation dialog.
examsRouter.get('/:examId/deletion-impact', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  res.json(await examDeletionImpact(req.params.examId));
});

// The caller's exams with claims waiting (three segments: never an :examId route).
examsRouter.get('/code-claims/pending/all', async (req, res) => {
  res.json({ exams: await pendingClaims(req.user!) });
});

examsRouter.get('/:examId/results', async (req, res) => {
  const results = await getExamResults(req.params.examId);
  if (!results) throw notFound('試験が見つかりません。');
  const access = await examAccess(req.user!, req.params.examId);
  res.json({ ...results, exam: { ...results.exam, canEdit: access?.canEdit ?? false } });
});

examsRouter.get('/:examId/results/csv', async (req, res) => {
  const results = await getExamResults(req.params.examId);
  if (!results) throw notFound('試験が見つかりません。');

  sendCsv(res, examResultsCsv(results));
});

async function practiceStatsOf(examId: string): Promise<PracticeStats> {
  const result = await getPracticeStats(examId);
  if (result.ok) return result.stats;
  if (result.reason === 'not_found') throw notFound('試験が見つかりません。');
  throw new HttpError(400, '演習モードの試験ではありません。');
}

// 演習の状況: activity overview of a PRACTICE-mode exam (lib/practiceStats).
// Where the class trips on a task, for the results and the 演習の状況.
examsRouter.get('/:examId/tasks/:taskId/submitted-codes', async (req, res) => {
  res.json(await submittedCodes(req.params.examId, req.params.taskId));
});

examsRouter.get('/:examId/tasks/:taskId/failures', async (req, res) => {
  res.json(await getTaskFailures(req.params.examId, req.params.taskId));
});

examsRouter.get('/:examId/practice-stats', async (req, res) => {
  const stats = await practiceStatsOf(req.params.examId);
  const access = await examAccess(req.user!, req.params.examId);
  res.json({ ...stats, exam: { ...stats.exam, canEdit: access?.canEdit ?? false } });
});

examsRouter.get('/:examId/practice-stats/csv', async (req, res) => {
  sendCsv(res, practiceStatsCsv(await practiceStatsOf(req.params.examId)));
});

// One practice submission's per-test outcomes beside the current test cases,
// fetched when the teacher opens it: a long history would be heavy otherwise.
examsRouter.get('/:examId/practice-stats/submissions/:submissionId', async (req, res) => {
  const { examId, submissionId } = req.params;
  const [submission] = await sql<Pick<PracticeSubmission, 'taskId' | 'results'>[]>`
    SELECT p."taskId", COALESCE(p."regradedResults", p.results) AS results FROM practice_submissions p JOIN tasks t ON t.id = p."taskId"
    WHERE p.id = ${submissionId} AND t."examId" = ${examId}`;
  if (!submission) throw notFound('提出が見つかりません。');
  const testCases = await sql`
    SELECT id, "order", input, "expectedOutput", "isSample" FROM test_cases
    WHERE "taskId" = ${submission.taskId} ORDER BY "order", id`;
  res.json({ results: submission.results, testCases });
});

// One student's full practice submission history for one task of this
// practice exam (newest first), with code — the teacher-side counterpart of
// the student's own 提出履歴.
examsRouter.get('/:examId/practice-stats/students/:studentId/tasks/:taskId', async (req, res) => {
  const { examId, studentId, taskId } = req.params;
  const [task] = await sql<(Task & { examMode: string })[]>`
    SELECT t.*, e.mode AS "examMode" FROM tasks t JOIN exams e ON e.id = t."examId" WHERE t.id = ${taskId}`;
  if (!task || task.examId !== examId || task.examMode !== 'PRACTICE') {
    res.status(404).json({ error: '問題が見つかりません。' });
    return;
  }
  const submissions = await sql<PracticeHistoryRow[]>`
    SELECT ${historyColumns(sql)} FROM practice_submissions
    WHERE "taskId" = ${taskId} AND "studentId" = ${studentId}
    ORDER BY "submittedAt" DESC`;
  // 操作の記録 of this student on this task (lib/activityLog.ts).
  const activity = await practiceTaskActivity(studentId, taskId);
  const comments = new Map((await practiceComments(taskId, studentId)).map((c) => [c.submissionId, c.comment]));
  res.json({
    task: { id: task.id, title: task.title, points: task.points },
    submissions: submissions.map((s) => ({ ...s, feedback: comments.get(s.id) ?? null })),
    activity,
  });
});

// Per-student extra attempts ("もう1回受けさせる", lib/studentAccommodations.ts).
// `extraAttempts: 0` removes it.
const extraAttemptsSchema = z.object({ extraAttempts: z.number().int().min(0).max(100) });

examsRouter.put('/:examId/students/:studentId/extra-attempts', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  const input = parseRequest(extraAttemptsSchema, req.body);
  const { extraAttempts } = input;
  await setExtraAttempts(req.user!, req.params.examId, req.params.studentId, extraAttempts);
  res.json({ extraAttempts });
});

// Per-student time accommodation (lib/studentAccommodations.ts).
// `extraMinutes: 0` removes it.
const timeExtensionSchema = z.object({ extraMinutes: z.number().int().min(0).max(600) });

examsRouter.put('/:examId/students/:studentId/time-extension', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  const input = parseRequest(timeExtensionSchema, req.body);
  const { extraMinutes } = input;
  await setTimeExtension(req.user!, req.params.examId, req.params.studentId, extraMinutes);
  res.json({ extraMinutes });
});

// After an outage: more time for everyone (of the listed) taking the exam now.
const bulkExtensionSchema = z.object({
  studentIds: z.array(z.string()).max(1000),
  addMinutes: z.number().int().min(1).max(600),
});

examsRouter.post('/:examId/time-extensions', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  const { studentIds, addMinutes } = parseRequest(bulkExtensionSchema, req.body);
  res.json({ extended: await extendInProgress(req.user!, req.params.examId, studentIds, addMinutes) });
});

// この生徒の受付終了; null removes it.
const lateAccessSchema = z.object({ closesAt: z.coerce.date().nullable() });

examsRouter.put('/:examId/students/:studentId/late-access', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  const { closesAt } = parseRequest(lateAccessSchema, req.body);
  await setLateAccess(req.user!, req.params.examId, req.params.studentId, closesAt);
  res.json({ closesAt });
});

// 受験中の連絡 (lib/examNotices.ts); the results carry the list.
const noticeSchema = z.object({
  body: z.string().trim().min(1, '連絡の内容を入力してください。').max(500, '連絡は500文字以内で入力してください。'),
});

examsRouter.post('/:examId/notices', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  await addExamNotice(req.user!, req.params.examId, parseRequest(noticeSchema, req.body).body);
  res.status(201).json({ ok: true });
});

examsRouter.delete('/:examId/notices/:noticeId', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  await deleteExamNotice(req.user!, req.params.examId, req.params.noticeId);
  res.status(204).end();
});

// One student's submitted code + per-test outcomes (lib/submissionDetail.ts);
// `?attempt=N` selects an earlier SUBMITTED attempt.
examsRouter.get('/:examId/students/:studentId/submission-detail', async (req, res) => {
  const { examId, studentId } = req.params;
  res.json(await getSubmissionDetail(examId, studentId, req.query.attempt));
});

// Regrades the exam's or practice set's submissions in the background (lib/regrade.ts): all of
// them, or only those graded before their task's settings changed.
const regradeSchema = z.object({ scope: z.enum(['all', 'stale']).default('stale') });

examsRouter.post('/:examId/regrade', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  const { scope } = parseRequest(regradeSchema, req.body);
  if (!isJudgeConfigured()) throw new HttpError(503, '採点環境（judge）が設定されていないため、再採点できません。');
  res.status(202).json({ job: await startRegrade(req.user!, req.params.examId, { scope }) });
});

// The exam's latest regrade, running or finished (null: none since the
// server started).
examsRouter.get('/:examId/regrade', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  res.json({ job: getRegradeJob(req.params.examId) });
});

// The comments already written on this exam's submissions, most used first:
// the same advice often fits many students.
examsRouter.get('/:examId/feedback-comments', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  // taskId '' = 講評, on whole attempts.
  const comments = await sql<{ taskId: string; comment: string; count: number }[]>`
    SELECT "taskId", comment, count(*)::int AS count FROM (
      SELECT s."taskId", f.comment FROM submission_feedback f JOIN submissions s ON s.id = f."submissionId"
      WHERE s."examId" = ${req.params.examId}
      UNION ALL
      SELECT p."taskId", f.comment FROM practice_feedback f
        JOIN practice_submissions p ON p.id = f."practiceSubmissionId" JOIN tasks t ON t.id = p."taskId"
      WHERE t."examId" = ${req.params.examId}
      UNION ALL
      SELECT '', feedback FROM exam_attempts WHERE "examId" = ${req.params.examId} AND feedback IS NOT NULL
    ) c GROUP BY "taskId", comment ORDER BY count DESC, comment LIMIT 200`;
  res.json({ comments });
});

const feedbackSchema = z.object({
  comment: z.string().max(2000, 'コメントは2000文字以内で入力してください。'),
});

// A teacher's comment on one submission, shown on the student's result page;
// an empty comment removes it.
examsRouter.put('/:examId/submissions/:submissionId/feedback', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  const { comment } = parseRequest(feedbackSchema, req.body);
  const feedback = await setSubmissionFeedback(req.params.examId, req.params.submissionId, comment, req.user!.id);
  res.json({ feedback });
});

// The same for a practice submission, shown on the student's practice task page.
examsRouter.put('/:examId/practice-stats/submissions/:submissionId/feedback', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  const { comment } = parseRequest(feedbackSchema, req.body);
  const { examId, submissionId } = req.params;
  res.json({ feedback: await setPracticeFeedback(examId, submissionId, comment, req.user!.id) });
});

// 気になる点: marks looked into, and the teachers' note on them.
examsRouter.put('/:examId/students/:studentId/signal-review', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  await updateSignalReview(req.user!, req.params.examId, req.params.studentId, parseRequest(signalReviewSchema, req.body));
  res.json({ ok: true });
});

// 講評: the same for a whole attempt.
examsRouter.put('/:examId/attempts/:attemptId/feedback', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  const { comment } = parseRequest(feedbackSchema, req.body);
  res.json({ feedback: await setAttemptFeedback(req.params.examId, req.params.attemptId, comment) });
});

// 未保存コードの申告 (lib/codeClaims.ts).
examsRouter.get('/:examId/code-claims', async (req, res) => {
  res.json({ claims: await listClaims(req.params.examId) });
});

const claimDecisionSchema = z.object({
  accept: z.boolean(),
  reply: z.string().trim().max(500, '返事は500文字以内で入力してください。').default(''),
});

examsRouter.put('/:examId/code-claims/:claimId/decision', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  const { accept, reply } = parseRequest(claimDecisionSchema, req.body);
  await (accept ? acceptClaim : rejectClaim)(req.user!, req.params.examId, req.params.claimId, reply);
  res.status(204).end();
});

// "差し戻し" (lib/studentAccommodations.ts resetStudentResults): irreversible.
examsRouter.delete('/:examId/students/:studentId/results', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  await resetStudentResults(req.user!, req.params.examId, req.params.studentId);
  res.status(204).end();
});

examsRouter.post('/:examId/tasks', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  const [exam] = await sql<Exam[]>`SELECT * FROM exams WHERE id = ${req.params.examId}`;
  if (!exam) throw notFound('試験が見つかりません。');

  const input = parseRequest(taskInputSchema, req.body);

  const values = defined({
    examId: exam.id,
    order: input.order ?? (await nextTaskOrder(sql, exam.id)),
    title: input.title,
    statementMarkdown: input.statementMarkdown,
    // Falls back to the exam's default when the caller doesn't specify one
    // (the common case: "＋問題を追加" never sends a language at all).
    language: input.language ?? exam.defaultLanguage,
    starterCode: input.starterCode ?? null,
    points: input.points,
    comparisonMode: input.comparisonMode,
    floatTolerance: input.floatTolerance,
    allowPartialCredit: input.allowPartialCredit,
    aiHintEnabled: input.aiHintEnabled,
    aiHintMaxStage: input.aiHintMaxStage,
  });
  const [task] = await sql<Task[]>`INSERT INTO tasks ${sql(values)} RETURNING *`;

  res.status(201).json({ task });
});

// Import one or more tasks from a portable JSON export (see
// ../lib/taskPortable.ts) — the counterpart to GET /api/tasks/:taskId/export.
// Always private on arrival (isPublic defaults false) regardless of the
// source's flag; a teacher opts back into the bank explicitly after review.
examsRouter.post('/:examId/tasks/import', importBody, async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  const examId = req.params.examId;
  const parsed = portableTaskFileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: portableImportError(req.body, PORTABLE_TASK_FORMAT, parsed.error.issues[0]) });
    return;
  }

  const { tasks, images = [] } = parsed.data;
  const { rewrite, missing } = await storeImages(images, tasks.flatMap((t) => [t.statementMarkdown, t.explanationMarkdown]));
  // All or nothing: a task failing mid-way must not leave the earlier ones.
  const created = await sql.begin(async (tx) => {
    const base = await nextTaskOrder(tx, examId);
    const out = [];
    for (const [i, t] of tasks.entries()) {
      const content = portableTaskContent(t, base + i);
      out.push(
        await insertTask(tx, examId, {
          ...content,
          statementMarkdown: rewrite(t.statementMarkdown),
          explanationMarkdown: rewrite(t.explanationMarkdown),
        }),
      );
    }
    return out;
  });

  res.status(201).json({ tasks: created, missingImages: missing });
});
