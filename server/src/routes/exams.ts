import { Router } from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireRole } from '../middleware/auth';
import { getPracticeStats } from '../lib/practiceStats';
import { getExamResults } from '../lib/examResults';
import { getTeacherDashboard } from '../lib/teacherDashboard';
import { toCsv, UTF8_BOM } from '../lib/csv';
import { languageSchema } from '../lib/language';
import { isServerExec } from '../lib/attempts';
import { isJudgeConfigured } from '../lib/judgeClient';
import {
  parsePortableExam,
  portableTaskFileSchema,
  toPortableExam,
  type PortableExam,
} from '../lib/taskPortable';
import { buildSampleExam } from '../lib/sampleExams';
import { UPLOADS_DIR, UPLOADS_URL_PREFIX } from '../lib/uploads';

export const examsRouter = Router();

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
    .nullable()
    .optional(),
  // How many times a student may take this exam. `null` = unlimited; omit to
  // keep the current value (default 1 on create).
  maxAttempts: z
    .number()
    .int()
    .positive('受験可能回数は1以上で入力してください。')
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
  order: z.number().int(),
  title: z.string().min(1, 'タイトルは必須です。'),
  statementMarkdown: z.string().default(''),
  // Omit to fall back to the exam's defaultLanguage (see the /:examId/tasks
  // handler below) rather than a hardcoded language.
  language: languageSchema.optional(),
  starterCode: z.string().nullable().optional(),
  points: z.number().int().nonnegative().default(0),
  comparisonMode: comparisonModeSchema.optional(),
  floatTolerance: z.number().positive().optional(),
  allowPartialCredit: z.boolean().optional(),
});

examsRouter.get('/dashboard', async (_req, res) => {
  const dashboard = await getTeacherDashboard();
  res.json(dashboard);
});

examsRouter.get('/', async (_req, res) => {
  const exams = await prisma.exam.findMany({
    orderBy: { createdAt: 'desc' },
    include: {
      _count: { select: { tasks: true } },
      course: { select: { id: true, name: true } },
    },
  });

  res.json({
    exams: exams.map((exam) => ({
      id: exam.id,
      title: exam.title,
      description: exam.description,
      timeLimitMinutes: exam.timeLimitMinutes,
      mode: exam.mode,
      status: exam.status,
      createdAt: exam.createdAt,
      updatedAt: exam.updatedAt,
      taskCount: exam._count.tasks,
      courseId: exam.courseId,
      courseName: exam.course?.name ?? null,
    })),
  });
});

examsRouter.post('/', async (req, res) => {
  const parsed = examInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid_request' });
    return;
  }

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
// JSON export (`wasm-exam/v1`). Always creates a brand-new DRAFT exam with no
// scheduling window (`opensAt`/`closesAt` null) and all tasks private
// (`isPublic: false`) inside one transaction.
// Creates an exam from a validated `wasm-exam/v1` document — shared by the
// JSON import and the 作問サポート sample sets. Always DRAFT, with private
// tasks, no schedule and no course.
async function createExamFromPortable(data: PortableExam, userId: string) {
  const { exam: meta, tasks } = data;
  const created = await prisma.exam.create({
    data: {
      title: meta.title,
      description: meta.description,
      mode: meta.mode,
      timeLimitMinutes: meta.mode === 'PRACTICE' ? null : meta.timeLimitMinutes,
      maxAttempts: meta.mode === 'PRACTICE' ? null : meta.maxAttempts,
      defaultLanguage: meta.defaultLanguage,
      opensAt: null,
      closesAt: null,
      courseId: null,
      status: 'DRAFT',
      createdById: userId,
      tasks: {
        create: tasks.map((t, i) => ({
          order: i,
          title: t.title,
          statementMarkdown: t.statementMarkdown,
          language: t.language,
          starterCode: t.starterCode,
          points: t.points,
          comparisonMode: t.comparisonMode,
          floatTolerance: t.floatTolerance,
          allowPartialCredit: t.allowPartialCredit,
          tags: t.tags,
          isPublic: false,
          aiHintEnabled: t.aiHintEnabled,
          aiHintMaxStage: t.aiHintMaxStage,
          testCases: { create: t.testCases },
          solutions: { create: t.solutions },
        })),
      },
    },
    include: { _count: { select: { tasks: true } } },
  });
  return {
    id: created.id,
    title: created.title,
    description: created.description,
    timeLimitMinutes: created.timeLimitMinutes,
    mode: created.mode,
    status: created.status,
    createdAt: created.createdAt,
    updatedAt: created.updatedAt,
    taskCount: created._count.tasks,
    courseId: created.courseId,
    courseName: null,
  };
}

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
  if (!exam) {
    res.status(404).json({ error: '試験が見つかりません。' });
    return;
  }

  const payload = toPortableExam(exam);
  const safeName = exam.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || 'exam';
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="exam.json"; filename*=UTF-8''${encodeURIComponent(`${safeName}.json`)}`,
  );
  res.send(JSON.stringify(payload, null, 2));
});

// Duplicate an entire exam: metadata + every task (statement, test cases,
// reference solutions, tags — same fields POST /api/tasks/:taskId/duplicate
// copies) in one call, instead of a teacher recreating a whole exam by hand
// or duplicating tasks into a fresh exam one at a time. Deliberately resets
// what would otherwise carry stale/unsafe state into the copy: always
// DRAFT (never silently publish a copy) and opensAt/closesAt cleared (a
// copied exam needs its own schedule, not the source's). courseId and
// maxAttempts are kept as-is since neither has any visibility effect on a
// DRAFT exam.
// Optional body `{ as: 'PRACTICE' }`: copy a timed exam as an untimed
// practice set (演習として複製), e.g. to reopen a past exam for review. Only
// EXAM → PRACTICE: the other direction would need a time limit chosen.
const duplicateExamSchema = z.object({ as: z.literal('PRACTICE').optional() }).optional();

examsRouter.post('/:examId/duplicate', async (req, res) => {
  const parsedBody = duplicateExamSchema.safeParse(req.body ?? undefined);
  if (!parsedBody.success) {
    res.status(400).json({ error: parsedBody.error.issues[0]?.message ?? 'invalid_request' });
    return;
  }
  const asPractice = parsedBody.data?.as === 'PRACTICE';
  const src = await prisma.exam.findUnique({
    where: { id: req.params.examId },
    include: {
      tasks: {
        orderBy: { order: 'asc' },
        include: { testCases: { orderBy: { order: 'asc' } }, solutions: true },
      },
    },
  });
  if (!src) {
    res.status(404).json({ error: '試験が見つかりません。' });
    return;
  }
  if (asPractice && src.mode !== 'EXAM') {
    res.status(400).json({ error: '演習として複製できるのは試験モードの試験だけです。' });
    return;
  }

  const created = await prisma.exam.create({
    data: {
      title: asPractice ? `${src.title}（演習）` : `${src.title}（コピー）`,
      description: src.description,
      // Practice has no time limit or attempt cap.
      timeLimitMinutes: asPractice ? null : src.timeLimitMinutes,
      mode: asPractice ? 'PRACTICE' : src.mode,
      maxAttempts: asPractice ? null : src.maxAttempts,
      courseId: src.courseId,
      defaultLanguage: src.defaultLanguage,
      status: 'DRAFT',
      createdById: req.user!.id,
      tasks: {
        create: src.tasks.map((t) => ({
          order: t.order,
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
          testCases: {
            create: t.testCases.map((tc) => ({
              input: tc.input,
              expectedOutput: tc.expectedOutput,
              isSample: tc.isSample,
              order: tc.order,
              timeLimitMs: tc.timeLimitMs,
              memoryLimitMb: tc.memoryLimitMb,
            })),
          },
          solutions: {
            create: t.solutions.map((s) => ({ language: s.language, code: s.code })),
          },
        })),
      },
    },
    include: { _count: { select: { tasks: true } }, course: { select: { id: true, name: true } } },
  });

  res.status(201).json({
    exam: {
      id: created.id,
      title: created.title,
      description: created.description,
      timeLimitMinutes: created.timeLimitMinutes,
      mode: created.mode,
      status: created.status,
      createdAt: created.createdAt,
      updatedAt: created.updatedAt,
      taskCount: created._count.tasks,
      courseId: created.courseId,
      courseName: created.course?.name ?? null,
    },
  });
});

// Pre-publish sanity check — surfaces things a teacher usually wants to fix
// before making an exam visible to students. Advisory only; publishing isn't
// blocked.
examsRouter.get('/:examId/publish-check', async (req, res) => {
  const exam = await prisma.exam.findUnique({
    where: { id: req.params.examId },
    include: {
      tasks: {
        orderBy: { order: 'asc' },
        include: { testCases: { orderBy: { order: 'asc' } }, solutions: true },
      },
    },
  });
  if (!exam) {
    res.status(404).json({ error: '試験が見つかりません。' });
    return;
  }

  const LANGUAGE_LABEL: Record<string, string> = {
    C: 'C',
    JAVA: 'Java',
    JS: 'JavaScript',
    TS: 'TypeScript',
    PYTHON: 'Python',
  };

  const issues: { level: 'error' | 'warn'; message: string; taskId?: string }[] = [];
  if (exam.tasks.length === 0) {
    issues.push({ level: 'error', message: '問題が1つも登録されていません。' });
  }

  const uploadPrefix = `${UPLOADS_URL_PREFIX}/`;
  const uploadRefRe = /\/uploads\/([^\s)"'<>?#]+)/g;

  let totalPoints = 0;
  for (const t of exam.tasks) {
    totalPoints += t.points;
    const label = `問題「${t.title}」`;
    if (t.testCases.length === 0) {
      issues.push({ level: 'error', taskId: t.id, message: `${label}: テストケースがありません。` });
    } else if (!t.testCases.some((tc) => tc.isSample)) {
      issues.push({
        level: 'warn',
        taskId: t.id,
        message: `${label}: サンプルテストケースがありません（生徒に入出力例が表示されません）。`,
      });
    }
    if (t.points === 0) {
      issues.push({ level: 'warn', taskId: t.id, message: `${label}: 配点が0点です。` });
    }
    if (t.statementMarkdown.trim() === '') {
      issues.push({ level: 'warn', taskId: t.id, message: `${label}: 問題文が空です。` });
    }
    if (!t.solutions.some((s) => s.language === t.language && s.code.trim() !== '')) {
      issues.push({
        level: 'warn',
        taskId: t.id,
        message: `${label}: ${LANGUAGE_LABEL[t.language]} の解答例が登録されていません。`,
      });
    }
    if (t.testCases.some((tc) => tc.expectedOutput.trim() === '')) {
      issues.push({
        level: 'warn',
        taskId: t.id,
        message: `${label}: 期待される出力が空のテストケースがあります。`,
      });
    }
    const seenInputs = new Set<string>();
    let hasDuplicateInput = false;
    for (const tc of t.testCases) {
      if (seenInputs.has(tc.input)) {
        hasDuplicateInput = true;
        break;
      }
      seenInputs.add(tc.input);
    }
    if (hasDuplicateInput) {
      issues.push({
        level: 'warn',
        taskId: t.id,
        message: `${label}: 入力が重複しているテストケースがあります。`,
      });
    }
    if (t.comparisonMode === 'FLOAT' && t.testCases.some((tc) => !/-?\d/.test(tc.expectedOutput))) {
      issues.push({
        level: 'warn',
        taskId: t.id,
        message: `${label}: 比較モードが「数値許容誤差」ですが、数値を含まない期待出力があります。`,
      });
    }
    if (isServerExec(t.language) && !isJudgeConfigured()) {
      issues.push({
        level: 'error',
        taskId: t.id,
        message: `${label}: Java の実行環境（judge）が未設定のため、この問題は受験できません。`,
      });
    }

    // Check `/uploads/<filename>` image references in statementMarkdown against UPLOADS_DIR.
    const checkedUploads = new Set<string>();
    for (const match of t.statementMarkdown.matchAll(uploadRefRe)) {
      const rawRef = match[1];
      if (!rawRef || checkedUploads.has(rawRef)) continue;
      checkedUploads.add(rawRef);
      const safeName = path.basename(rawRef);
      const resolved = path.resolve(UPLOADS_DIR, safeName);
      const isSafe =
        safeName === rawRef &&
        safeName !== '.' &&
        safeName !== '..' &&
        resolved.startsWith(UPLOADS_DIR + path.sep);
      let exists = false;
      if (isSafe) {
        try {
          await fs.access(resolved);
          exists = true;
        } catch {
          exists = false;
        }
      }
      if (!exists) {
        issues.push({
          level: 'error',
          taskId: t.id,
          message: `${label}: 問題文で参照されている画像が見つかりません（${uploadPrefix}${rawRef}）。`,
        });
      }
    }
  }
  if (exam.tasks.length > 0 && totalPoints === 0) {
    issues.push({ level: 'warn', message: '合計配点が0点です。' });
  }
  // Without a judge, an EXAM's grading falls back to browser-reported outcomes
  // for C/JS/TS/Python (and a deadline auto-finalize can't run those drafts:
  // they score 0). One exam-level warning — Java tasks already get a per-task
  // error above. PRACTICE submits are graded client-side by design either way.
  const browserGradedLanguages = [
    ...new Set(exam.tasks.map((t) => t.language).filter((l) => !isServerExec(l))),
  ];
  if (exam.mode === 'EXAM' && !isJudgeConfigured() && browserGradedLanguages.length > 0) {
    issues.push({
      level: 'warn',
      message:
        `採点サーバー（judge）が未設定のため、${browserGradedLanguages.map((l) => LANGUAGE_LABEL[l]).join(' / ')} の問題は生徒のブラウザでの実行結果で採点されます` +
        '（生徒の端末の速さで時間切れの判定が変わることがあり、時間切れの自動提出ではこれらの問題は0点になります）。確認テストでは judge の設定を推奨します。',
    });
  }
  // opensAt/closesAt are EXAM-only concepts — a PRACTICE exam ignores them
  // even if somehow set, so there's nothing to warn about here.
  if (exam.mode === 'EXAM') {
    if (exam.opensAt && exam.closesAt && exam.closesAt.getTime() <= exam.opensAt.getTime()) {
      issues.push({ level: 'error', message: '受付終了日時が公開開始日時より前（または同時）です。' });
    }
    if (exam.closesAt && exam.closesAt.getTime() < Date.now()) {
      issues.push({ level: 'warn', message: '受付終了日時が既に過去です。' });
    }
  }

  res.json({ issues });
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
  if (!exam) {
    res.status(404).json({ error: '試験が見つかりません。' });
    return;
  }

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
    },
  });

  if (!exam) {
    res.status(404).json({ error: '試験が見つかりません。' });
    return;
  }

  res.json({ exam });
});

examsRouter.patch('/:examId', async (req, res) => {
  const parsed = examInputBaseSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid_request' });
    return;
  }

  const existing = await prisma.exam.findUnique({ where: { id: req.params.examId } });
  if (!existing) {
    res.status(404).json({ error: '試験が見つかりません。' });
    return;
  }

  const exam = await prisma.exam.update({
    where: { id: req.params.examId },
    data: parsed.data,
  });

  res.json({ exam });
});

examsRouter.delete('/:examId', async (req, res) => {
  const existing = await prisma.exam.findUnique({ where: { id: req.params.examId } });
  if (!existing) {
    res.status(404).json({ error: '試験が見つかりません。' });
    return;
  }

  await prisma.exam.delete({ where: { id: req.params.examId } });
  res.status(204).end();
});

examsRouter.get('/:examId/results', async (req, res) => {
  const results = await getExamResults(req.params.examId);
  if (!results) {
    res.status(404).json({ error: '試験が見つかりません。' });
    return;
  }
  res.json(results);
});

examsRouter.get('/:examId/results/csv', async (req, res) => {
  const results = await getExamResults(req.params.examId);
  if (!results) {
    res.status(404).json({ error: '試験が見つかりません。' });
    return;
  }

  // Mirrors the dashboard: the summary columns (matching its collapsed row)
  // come first, then the per-task detail (matching its accordion contents)
  // is appended at the tail rather than interleaved with the summary.
  const header = [
    '学籍番号',
    '氏名',
    '試験名',
    ...results.tasks.map((t) => t.title),
    '合計点',
    '受験回数',
    '提出日時',
    '所要時間（秒）',
    ...results.tasks.map((t) => `${t.title}（解答時間・秒）`),
    ...results.tasks.map((t) => `${t.title}（打鍵数）`),
  ];

  const rows = results.students.map((student) => [
    student.studentNumber,
    student.displayName,
    results.exam.title,
    ...student.results.map((r) => String(r.score)),
    // Newest attempt still being graded on the judge (normally seconds).
    student.grading ? '採点中' : String(student.totalScore),
    String(student.attemptCount),
    student.lastSubmittedAt ? student.lastSubmittedAt.toISOString() : '',
    student.elapsedSeconds !== null ? String(student.elapsedSeconds) : '',
    ...student.results.map((r) => (r.timeSpentSeconds !== null ? String(r.timeSpentSeconds) : '')),
    ...student.results.map((r) => (r.keystrokeCount !== null ? String(r.keystrokeCount) : '')),
  ]);

  const csv = UTF8_BOM + toCsv([header, ...rows]);
  const asciiFilename = `exam-results-${results.exam.id}.csv`;
  const utf8Filename = encodeURIComponent(`${results.exam.title}-成績.csv`);

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${asciiFilename}"; filename*=UTF-8''${utf8Filename}`,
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

// Per-student extra attempts ("もう1回受けさせる"), added to the exam's
// maxAttempts for this student only — unlike 差し戻し, their history stays.
// `extraAttempts: 0` removes it. Rejected for an unlimited-attempts exam,
// where it would mean nothing.
const extraAttemptsSchema = z.object({ extraAttempts: z.number().int().min(0).max(100) });

examsRouter.put('/:examId/students/:studentId/extra-attempts', async (req, res) => {
  const { examId, studentId } = req.params;
  const parsed = extraAttemptsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid_request' });
    return;
  }
  const exam = await prisma.exam.findUnique({ where: { id: examId } });
  const student = await prisma.user.findUnique({ where: { id: studentId } });
  if (!exam || !student || student.role !== 'STUDENT') {
    res.status(404).json({ error: '試験または生徒が見つかりません。' });
    return;
  }
  const { extraAttempts } = parsed.data;
  if (exam.maxAttempts === null && extraAttempts > 0) {
    res.status(400).json({ error: 'この試験は受験回数が無制限のため、追加は不要です。' });
    return;
  }

  if (extraAttempts === 0) {
    await prisma.examAttemptGrant
      .delete({ where: { examId_studentId: { examId, studentId } } })
      .catch(() => null);
  } else {
    await prisma.examAttemptGrant.upsert({
      where: { examId_studentId: { examId, studentId } },
      create: { examId, studentId, extraAttempts },
      update: { extraAttempts },
    });
  }
  res.json({ extraAttempts });
});

// Per-student time accommodation for this exam (extra minutes added to the
// student's time limit and personal closesAt). `extraMinutes: 0` removes it.
const timeExtensionSchema = z.object({ extraMinutes: z.number().int().min(0).max(600) });

examsRouter.put('/:examId/students/:studentId/time-extension', async (req, res) => {
  const { examId, studentId } = req.params;
  const parsed = timeExtensionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid_request' });
    return;
  }
  const exam = await prisma.exam.findUnique({ where: { id: examId } });
  const student = await prisma.user.findUnique({ where: { id: studentId } });
  if (!exam || !student || student.role !== 'STUDENT') {
    res.status(404).json({ error: '試験または生徒が見つかりません。' });
    return;
  }

  const { extraMinutes } = parsed.data;
  if (extraMinutes === 0) {
    await prisma.examTimeExtension
      .delete({ where: { examId_studentId: { examId, studentId } } })
      .catch(() => null);
  } else {
    await prisma.examTimeExtension.upsert({
      where: { examId_studentId: { examId, studentId } },
      create: { examId, studentId, extraMinutes },
      update: { extraMinutes },
    });
  }
  res.json({ extraMinutes });
});

// The submitted code + per-test-case outcomes for one student's *latest
// submitted attempt* — so a teacher can see why a submission got its verdict.
// Mirrors `getExamResults`'s "latest SUBMITTED attempt" rule by default;
// `?attempt=N` selects an earlier SUBMITTED attempt instead (drill-down into
// past attempts — they're kept, only the latest one counts as the grade).
// `attempts` lists every SUBMITTED attempt so the UI can offer the choice.
examsRouter.get('/:examId/students/:studentId/submission-detail', async (req, res) => {
  const { examId, studentId } = req.params;
  const exam = await prisma.exam.findUnique({
    where: { id: examId },
    include: {
      tasks: {
        orderBy: { order: 'asc' },
        include: { testCases: { orderBy: { order: 'asc' } } },
      },
    },
  });
  if (!exam) {
    res.status(404).json({ error: '試験が見つかりません。' });
    return;
  }

  const submittedAttempts = await prisma.examAttempt.findMany({
    where: { examId, studentId, status: 'SUBMITTED' },
    orderBy: { attemptNumber: 'asc' },
  });
  const attempts = submittedAttempts.map((a) => ({
    attemptNumber: a.attemptNumber,
    score: a.score ?? 0,
    startedAt: a.startedAt,
    submittedAt: a.submittedAt,
  }));
  const latestAttemptNumber = submittedAttempts.at(-1)?.attemptNumber ?? null;

  let attempt = submittedAttempts.at(-1) ?? null;
  if (req.query.attempt !== undefined) {
    const requested = Number(req.query.attempt);
    attempt = submittedAttempts.find((a) => a.attemptNumber === requested) ?? null;
    if (!attempt) {
      res.status(404).json({ error: '指定された回の提出済みの受験が見つかりません。' });
      return;
    }
  }
  if (!attempt) {
    res.json({ attemptNumber: null, latestAttemptNumber, attempts, tasks: [] });
    return;
  }

  const submissions = await prisma.submission.findMany({ where: { attemptId: attempt.id } });
  const byTask = new Map(submissions.map((s) => [s.taskId, s]));

  res.json({
    attemptNumber: attempt.attemptNumber,
    latestAttemptNumber,
    attempts,
    tasks: exam.tasks.map((t) => {
      const s = byTask.get(t.id);
      return {
        taskId: t.id,
        title: t.title,
        order: t.order,
        points: t.points,
        language: t.language,
        submitted: !!s,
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
          isSample: tc.isSample,
        })),
      };
    }),
  });
});

// "差し戻し": wipes a single student's attempt at this exam back to
// never-took-it — deletes every Submission plus the ExamAttempt row so the
// student-side countdown restarts from scratch the next time they open it.
// Irreversible (submissions are otherwise immutable by design), so this is
// the one place that deliberately breaks that invariant, and only a teacher
// can reach it.
examsRouter.delete('/:examId/students/:studentId/results', async (req, res) => {
  const { examId, studentId } = req.params;

  const exam = await prisma.exam.findUnique({ where: { id: examId } });
  if (!exam) {
    res.status(404).json({ error: '試験が見つかりません。' });
    return;
  }

  const student = await prisma.user.findUnique({ where: { id: studentId } });
  if (!student || student.role !== 'STUDENT') {
    res.status(404).json({ error: '生徒が見つかりません。' });
    return;
  }

  await prisma.$transaction([
    prisma.submission.deleteMany({ where: { examId, studentId } }),
    prisma.examAttempt.deleteMany({ where: { examId, studentId } }),
  ]);

  res.status(204).end();
});

examsRouter.post('/:examId/tasks', async (req, res) => {
  const exam = await prisma.exam.findUnique({ where: { id: req.params.examId } });
  if (!exam) {
    res.status(404).json({ error: '試験が見つかりません。' });
    return;
  }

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
    },
  });

  res.status(201).json({ task });
});

// Import one or more tasks from a portable JSON export (see
// ../lib/taskPortable.ts) — the counterpart to GET /api/tasks/:taskId/export.
// Always private on arrival (isPublic defaults false) regardless of the
// source's flag; a teacher opts back into the bank explicitly after review.
examsRouter.post('/:examId/tasks/import', async (req, res) => {
  const exam = await prisma.exam.findUnique({
    where: { id: req.params.examId },
    include: { _count: { select: { tasks: true } } },
  });
  if (!exam) {
    res.status(404).json({ error: '試験が見つかりません。' });
    return;
  }

  const parsed = portableTaskFileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'インポートするファイルの形式が正しくありません。' });
    return;
  }

  const base = exam._count.tasks;
  const created = [];
  for (const [i, t] of parsed.data.tasks.entries()) {
    const task = await prisma.task.create({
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
    created.push(task);
  }

  res.status(201).json({ tasks: created });
});
