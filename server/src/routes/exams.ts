import { z } from 'zod';
import { prisma } from '../lib/prisma.ts';
import { requireAuth, requireRole } from '../middleware/auth.ts';
import { getPracticeStats } from '../lib/practiceStats.ts';
import { examResultsCsv, getExamResults } from '../lib/examResults.ts';
import { getTeacherDashboard } from '../lib/teacherDashboard.ts';
import { languageSchema } from '../lib/language.ts';
import { parsePortableExam, portableTaskFileSchema, toPortableExam } from '../lib/taskPortable.ts';
import { buildSampleExam } from '../lib/sampleExams.ts';
import { assertCourseExists, orderField, pointsField } from '../lib/fields.ts';
import { createRouter, notFound } from '../lib/http.ts';
import {
  accessFor,
  assertCanEditExam,
  assertCanManageEditors,
  editableExamIds,
  examAccess,
} from '../lib/examAccess.ts';
import { createExamFromPortable, duplicateExam, examSummary } from '../lib/examCopy.ts';
import { getPublishIssues } from '../lib/publishCheck.ts';
import { getSubmissionDetail } from '../lib/submissionDetail.ts';
import { resetStudentResults, setExtraAttempts, setTimeExtension } from '../lib/studentAccommodations.ts';

export const examsRouter = createRouter();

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
  timeLimitMinutes: z
    .number()
    .int()
    .positive('制限時間は1分以上で入力してください。')
    .max(10_080, '制限時間は10080分（7日）以下で入力してください。')
    .nullable()
    .optional(),
  // How many times a student may take this exam. `null` = unlimited; omit to
  // keep the current value (default 1 on create).
  maxAttempts: z
    .number()
    .int()
    .positive('受験可能回数は1以上で入力してください。')
    .max(100, '受験可能回数は100以下で入力してください。')
    .nullable()
    .optional(),
  // Optional scheduling window. `null` clears; omit to keep.
  opensAt: z.coerce.date().nullable().optional(),
  closesAt: z.coerce.date().nullable().optional(),
  // Class scoping. `null` → visible to every student; omit to keep.
  courseId: z.string().nullable().optional(),
  // Default Task.language for new tasks created in this exam (omit to keep;
  // Prisma's own @default(C) applies on create). Never retroactive.
  defaultLanguage: languageSchema.optional(),
  status: z.enum(['DRAFT', 'PUBLISHED']).optional(),
  mode: examModeSchema.optional(),
});

const examInputSchema = examInputBaseSchema.superRefine((data, ctx) => {
  if (data.mode !== 'PRACTICE' && data.timeLimitMinutes == null) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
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
  order: orderField,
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
});

examsRouter.get('/dashboard', async (_req, res) => {
  const dashboard = await getTeacherDashboard();
  res.json(dashboard);
});

examsRouter.get('/', async (req, res) => {
  const [exams, editable] = await Promise.all([
    prisma.exam.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        _count: { select: { tasks: true } },
        course: { select: { id: true, name: true } },
      },
    }),
    editableExamIds(req.user!),
  ]);

  res.json({
    exams: exams.map((exam) => ({ ...examSummary(exam), canEdit: editable === null || editable.has(exam.id) })),
  });
});

examsRouter.post('/', async (req, res) => {
  const parsed = examInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid_request' });
    return;
  }

  await assertCourseExists(parsed.data.courseId);
  const exam = await prisma.exam.create({
    data: {
      title: parsed.data.title,
      description: parsed.data.description ?? null,
      timeLimitMinutes: parsed.data.timeLimitMinutes,
      // `undefined` → schema default (1); `null` → unlimited.
      ...(parsed.data.maxAttempts !== undefined
        ? { maxAttempts: parsed.data.maxAttempts }
        : {}),
      ...(parsed.data.opensAt !== undefined ? { opensAt: parsed.data.opensAt } : {}),
      ...(parsed.data.closesAt !== undefined ? { closesAt: parsed.data.closesAt } : {}),
      ...(parsed.data.courseId !== undefined ? { courseId: parsed.data.courseId } : {}),
      ...(parsed.data.defaultLanguage !== undefined
        ? { defaultLanguage: parsed.data.defaultLanguage }
        : {}),
      status: parsed.data.status ?? 'DRAFT',
      mode: parsed.data.mode ?? 'EXAM',
      createdById: req.user!.id,
    },
  });

  res.status(201).json({ exam });
});

// Import an entire exam (metadata + tasks/testCases/solutions) from a portable
// JSON export (`wasm-exam/v1`): a new DRAFT exam with private tasks, no
// schedule and no course (lib/examCopy.ts).

examsRouter.post('/import', async (req, res) => {
  const parsed = parsePortableExam(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'インポートする試験ファイルの形式が正しくありません。' });
    return;
  }

  const uploadRefRe = /\/uploads\/[^\s)"'<>?#]+/;
  const hasUploadReferences = parsed.data.tasks.some((t) => uploadRefRe.test(t.statementMarkdown));
  const exam = await createExamFromPortable(parsed.data, req.user!.id);
  res.status(201).json({ exam, hasUploadReferences });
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
  const exam = await prisma.exam.findUnique({
    where: { id: req.params.examId },
    include: {
      tasks: {
        orderBy: { order: 'asc' },
        include: { testCases: { orderBy: { order: 'asc' } }, solutions: true },
      },
    },
  });
  if (!exam) throw notFound('試験が見つかりません。');

  const payload = toPortableExam(exam);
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
  const exam = await prisma.exam.findUnique({
    where: { id: req.params.examId },
    include: {
      tasks: {
        orderBy: { order: 'asc' },
        include: {
          testCases: { orderBy: { order: 'asc' } },
          solutions: true,
        },
      },
    },
  });
  if (!exam) throw notFound('試験が見つかりません。');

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
    })),
  });
});

examsRouter.get('/:examId', async (req, res) => {
  const exam = await prisma.exam.findUnique({
    where: { id: req.params.examId },
    include: {
      tasks: {
        orderBy: { order: 'asc' },
        select: {
          id: true,
          order: true,
          title: true,
          points: true,
          language: true,
          _count: { select: { testCases: true, solutions: true } },
        },
      },
      createdBy: { select: { id: true, studentNumber: true, displayName: true } },
      editors: {
        orderBy: { createdAt: 'asc' },
        select: { userId: true, user: { select: { studentNumber: true, displayName: true } } },
      },
    },
  });

  if (!exam) throw notFound('試験が見つかりません。');

  const { editors, ...rest } = exam;
  res.json({
    exam: {
      ...rest,
      editors: editors.map((e) => ({ id: e.userId, ...e.user })),
      ...accessFor(req.user!, exam),
    },
  });
});

// Co-editors (lib/examAccess.ts): the creator or an administrator adds
// another teacher by 学籍番号 / removes one.
const addEditorSchema = z.object({ studentNumber: z.string().trim().min(1, '学籍番号を入力してください。') });

examsRouter.post('/:examId/editors', async (req, res) => {
  await assertCanManageEditors(req.user!, req.params.examId);
  const parsed = addEditorSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid_request' });
    return;
  }
  const target = await prisma.user.findUnique({ where: { studentNumber: parsed.data.studentNumber } });
  if (!target || target.role !== 'TEACHER') {
    res.status(404).json({ error: 'その学籍番号の教員が見つかりません。' });
    return;
  }
  const exam = await prisma.exam.findUniqueOrThrow({ where: { id: req.params.examId }, select: { createdById: true } });
  if (target.id === exam.createdById) {
    res.status(400).json({ error: '作成者はすでにこの試験を編集できます。' });
    return;
  }
  await prisma.examEditor.upsert({
    where: { examId_userId: { examId: req.params.examId, userId: target.id } },
    create: { examId: req.params.examId, userId: target.id },
    update: {},
  });
  res.status(201).json({ editor: { id: target.id, studentNumber: target.studentNumber, displayName: target.displayName } });
});

examsRouter.delete('/:examId/editors/:userId', async (req, res) => {
  await assertCanManageEditors(req.user!, req.params.examId);
  await prisma.examEditor.deleteMany({ where: { examId: req.params.examId, userId: req.params.userId } });
  res.status(204).end();
});

examsRouter.patch('/:examId', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  const parsed = examInputBaseSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid_request' });
    return;
  }

  const existing = await prisma.exam.findUnique({ where: { id: req.params.examId } });
  if (!existing) throw notFound('試験が見つかりません。');
  await assertCourseExists(parsed.data.courseId);

  // The partial schema can't see the other fields: check the exam as it
  // would be after the update (an EXAM without a time limit would end every
  // attempt the moment it starts).
  const mode = parsed.data.mode ?? existing.mode;
  const timeLimitMinutes =
    parsed.data.timeLimitMinutes !== undefined ? parsed.data.timeLimitMinutes : existing.timeLimitMinutes;
  if (mode === 'EXAM' && timeLimitMinutes == null) {
    res.status(400).json({ error: '制限時間は1分以上で入力してください。' });
    return;
  }
  // Attempts exist only for EXAM and practice submissions only for PRACTICE;
  // switching after students started would strand them.
  if (parsed.data.mode !== undefined && parsed.data.mode !== existing.mode) {
    const [attempts, practiceSubmissions] = await Promise.all([
      prisma.examAttempt.count({ where: { examId: existing.id } }),
      prisma.practiceSubmission.count({ where: { task: { examId: existing.id } } }),
    ]);
    if (attempts > 0 || practiceSubmissions > 0) {
      res.status(409).json({
        error: '生徒の受験・提出がある試験は、試験と演習を切り替えられません。複製してから切り替えてください。',
      });
      return;
    }
  }

  const exam = await prisma.exam.update({
    where: { id: req.params.examId },
    data: parsed.data,
  });

  res.json({ exam });
});

examsRouter.delete('/:examId', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  const existing = await prisma.exam.findUnique({ where: { id: req.params.examId } });
  if (!existing) throw notFound('試験が見つかりません。');

  await prisma.exam.delete({ where: { id: req.params.examId } });
  res.status(204).end();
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

  const { csv, asciiFilename, utf8Filename } = examResultsCsv(results);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodeURIComponent(utf8Filename)}`,
  );
  res.send(csv);
});

// 演習の状況: activity overview of a PRACTICE-mode exam (lib/practiceStats).
examsRouter.get('/:examId/practice-stats', async (req, res) => {
  const result = await getPracticeStats(req.params.examId);
  if (!result.ok) {
    res
      .status(result.reason === 'not_found' ? 404 : 400)
      .json({ error: result.reason === 'not_found' ? '試験が見つかりません。' : '演習モードの試験ではありません。' });
    return;
  }
  res.json(result.stats);
});

// One student's full practice submission history for one task of this
// practice exam (newest first), with code — the teacher-side counterpart of
// the student's own 提出履歴.
examsRouter.get('/:examId/practice-stats/students/:studentId/tasks/:taskId', async (req, res) => {
  const { examId, studentId, taskId } = req.params;
  const task = await prisma.task.findUnique({ where: { id: taskId }, include: { exam: true } });
  if (!task || task.examId !== examId || task.exam.mode !== 'PRACTICE') {
    res.status(404).json({ error: '問題が見つかりません。' });
    return;
  }
  const submissions = await prisma.practiceSubmission.findMany({
    where: { taskId, studentId },
    orderBy: { submittedAt: 'desc' },
    select: { id: true, language: true, code: true, overallStatus: true, score: true, submittedAt: true },
  });
  res.json({ task: { id: task.id, title: task.title, points: task.points }, submissions });
});

// Per-student extra attempts ("もう1回受けさせる", lib/studentAccommodations.ts).
// `extraAttempts: 0` removes it.
const extraAttemptsSchema = z.object({ extraAttempts: z.number().int().min(0).max(100) });

examsRouter.put('/:examId/students/:studentId/extra-attempts', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  const parsed = extraAttemptsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid_request' });
    return;
  }
  const { extraAttempts } = parsed.data;
  await setExtraAttempts(req.params.examId, req.params.studentId, extraAttempts);
  res.json({ extraAttempts });
});

// Per-student time accommodation (lib/studentAccommodations.ts).
// `extraMinutes: 0` removes it.
const timeExtensionSchema = z.object({ extraMinutes: z.number().int().min(0).max(600) });

examsRouter.put('/:examId/students/:studentId/time-extension', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  const parsed = timeExtensionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid_request' });
    return;
  }
  const { extraMinutes } = parsed.data;
  await setTimeExtension(req.params.examId, req.params.studentId, extraMinutes);
  res.json({ extraMinutes });
});

// One student's submitted code + per-test outcomes (lib/submissionDetail.ts);
// `?attempt=N` selects an earlier SUBMITTED attempt.
examsRouter.get('/:examId/students/:studentId/submission-detail', async (req, res) => {
  const { examId, studentId } = req.params;
  res.json(await getSubmissionDetail(examId, studentId, req.query.attempt));
});

// "差し戻し" (lib/studentAccommodations.ts resetStudentResults): irreversible.
examsRouter.delete('/:examId/students/:studentId/results', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  await resetStudentResults(req.params.examId, req.params.studentId);
  res.status(204).end();
});

examsRouter.post('/:examId/tasks', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  const exam = await prisma.exam.findUnique({ where: { id: req.params.examId } });
  if (!exam) throw notFound('試験が見つかりません。');

  const parsed = taskInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid_request' });
    return;
  }

  const task = await prisma.task.create({
    data: {
      examId: exam.id,
      order: parsed.data.order,
      title: parsed.data.title,
      statementMarkdown: parsed.data.statementMarkdown,
      // Falls back to the exam's default when the caller doesn't specify one
      // (the common case: "＋問題を追加" never sends a language at all).
      language: parsed.data.language ?? exam.defaultLanguage,
      starterCode: parsed.data.starterCode ?? null,
      points: parsed.data.points,
      ...(parsed.data.comparisonMode !== undefined ? { comparisonMode: parsed.data.comparisonMode } : {}),
      ...(parsed.data.floatTolerance !== undefined ? { floatTolerance: parsed.data.floatTolerance } : {}),
      ...(parsed.data.allowPartialCredit !== undefined
        ? { allowPartialCredit: parsed.data.allowPartialCredit }
        : {}),
    },
  });

  res.status(201).json({ task });
});

// Import one or more tasks from a portable JSON export (see
// ../lib/taskPortable.ts) — the counterpart to GET /api/tasks/:taskId/export.
// Always private on arrival (isPublic defaults false) regardless of the
// source's flag; a teacher opts back into the bank explicitly after review.
examsRouter.post('/:examId/tasks/import', async (req, res) => {
  await assertCanEditExam(req.user!, req.params.examId);
  const exam = await prisma.exam.findUnique({
    where: { id: req.params.examId },
    include: { _count: { select: { tasks: true } } },
  });
  if (!exam) throw notFound('試験が見つかりません。');

  const parsed = portableTaskFileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'インポートするファイルの形式が正しくありません。' });
    return;
  }

  // All or nothing: a task failing mid-way must not leave the earlier ones.
  const base = exam._count.tasks;
  const created = await prisma.$transaction(async (tx) => {
    const out = [];
    for (const [i, t] of parsed.data.tasks.entries()) {
      const task = await tx.task.create({
        data: {
          examId: exam.id,
          order: base + i,
          title: t.title,
          statementMarkdown: t.statementMarkdown,
          language: t.language,
          starterCode: t.starterCode,
          points: t.points,
          comparisonMode: t.comparisonMode,
          floatTolerance: t.floatTolerance,
          allowPartialCredit: t.allowPartialCredit,
          tags: t.tags,
          aiHintEnabled: t.aiHintEnabled,
          aiHintMaxStage: t.aiHintMaxStage,
          testCases: { create: t.testCases },
          solutions: { create: t.solutions },
        },
        include: { testCases: { orderBy: { order: 'asc' } }, solutions: true },
      });
      out.push(task);
    }
    return out;
  });

  res.status(201).json({ tasks: created });
});
