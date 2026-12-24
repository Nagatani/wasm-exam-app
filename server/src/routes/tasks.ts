import { z } from '../lib/schema.ts';
import { sql, updateById, type Db } from '../lib/db.ts';
import type { ExamMode, ExamStatus, Solution, Task, TestCase } from '../lib/dbTypes.ts';
import {
  closeTestCaseOrderGaps,
  insertTask,
  nextTaskOrder,
  nextTestCaseOrder,
  taskContent,
  taskWithChildren,
  taskWithTestCases,
} from '../lib/taskQueries.ts';
import { deleteTask, taskDeletionImpact } from '../lib/deletion.ts';
import { requireAuth, requireRole } from '../middleware/auth.ts';
import { isServerExec, languageSchema, parseLanguageParam } from '../lib/language.ts';
import { isJudgeConfigured, runOnJudge, JudgeError } from '../lib/judgeClient.ts';
import {
  withJudgeSlot,
  QueueAbortedError,
  QueueRejectedError,
} from '../lib/executionQueue.ts';
import { attachRequestAbort, MAX_RUNTIME_STDERR_CHARS } from '../lib/execution.ts';
import { JAVA_MEMORY_LIMIT_MB, JAVA_TIME_LIMIT_MS } from '../../../judge/runner/shared/limits.js';
import { javaMemoryLimitMb, javaTimeLimitMs } from '../lib/javaLimits.ts';
import { embeddedImages } from '../lib/portableImages.ts';
import { PORTABLE_TASK_FORMAT } from '../lib/taskPortable.ts';
import { assertTaskInputsFit, codeField } from '../lib/judgeLimits.ts';
import { testCaseText } from '../lib/testCaseText.ts';
import { createRouter, parseRequest } from '../lib/http.ts';
import { assertNoConflict } from '../lib/editConflict.ts';
import { auditTaskChange, auditTestCaseCount, describeTaskChange } from '../lib/changeAudit.ts';
import { replaceWrongAnswers, wrongAnswersSchema } from '../lib/wrongAnswers.ts';
import { assertCanEditExam, assertCanEditTask, examAccess } from '../lib/examAccess.ts';
import { orderField, pointsField } from '../lib/fields.ts';
import { recordSolutionCheck } from '../lib/solutionCheck.ts';
import { startRegrade, taskUsage } from '../lib/regrade.ts';
import { assertObjectiveInExam, examObjectives } from '../lib/examObjectives.ts';

export const tasksRouter = createRouter();

tasksRouter.use(requireAuth, requireRole('TEACHER'));

const taskUpdateSchema = z.object({
  order: orderField.optional(),
  title: z.string().min(1).optional(),
  statementMarkdown: z.string().optional(),
  // The single language this task must be answered in, and its editor
  // template. Both save as part of this task PATCH (unlike the reference
  // solution, which has its own route).
  language: languageSchema.optional(),
  starterCode: z.string().nullable().optional(),
  points: pointsField.optional(),
  comparisonMode: z
    .enum(['EXACT', 'TRIM_TRAILING_WS', 'IGNORE_BLANK_LINES', 'FLOAT', 'IGNORE_CASE'])
    .optional(),
  floatTolerance: z.number().positive().optional(),
  allowPartialCredit: z.boolean().optional(),
  // Task-bank fields — free-form labels + the public/private discovery flag.
  tags: z.array(z.string().min(1).max(40)).max(20).optional(),
  isPublic: z.boolean().optional(),
  // Practice-mode staged AI hint panel opt-in — no effect on the timed exam
  // flow. See src/components/HintPanel.tsx.
  aiHintEnabled: z.boolean().optional(),
  // How many of the 3 fixed hint stages are exposed, only meaningful when
  // aiHintEnabled.
  aiHintMaxStage: z.number().int().min(1).max(3).optional(),
  // For students who solved it (PRACTICE; lib/practiceExplanation.ts).
  explanationMarkdown: z.string().max(100_000).optional(),
  solutionAfterSolved: z.boolean().optional(),
  // 学習のねらい (an exam_objectives row of the task's exam); null clears.
  objectiveId: z.string().nullable().optional(),
});

// For the message of a conflicting save.
const TASK_FIELD_LABELS: Record<string, string> = {
  title: 'タイトル',
  statementMarkdown: '問題文',
  language: '言語',
  starterCode: '初期コード',
  points: '配点',
  comparisonMode: '比較方法',
  floatTolerance: '許容誤差',
  allowPartialCredit: '部分点',
  tags: 'タグ',
  isPublic: '公開範囲',
  aiHintEnabled: 'AIヒント',
  aiHintMaxStage: 'AIヒント',
  objectiveId: '学習のねらい',
  explanationMarkdown: '正解後の解説',
  solutionAfterSolved: '正解後の解答例',
};

const testCaseInputSchema = z.object({
  input: testCaseText,
  expectedOutput: testCaseText,
  isSample: z.boolean().default(false),
  // Omitted: appended after the last one.
  order: orderField.optional(),
  timeLimitMs: javaTimeLimitMs.default(JAVA_TIME_LIMIT_MS.default),
  memoryLimitMb: javaMemoryLimitMb.default(JAVA_MEMORY_LIMIT_MB.default),
});

const solutionInputSchema = z.object({
  code: z.string(),
  // The saved code when the editor was opened ('' = none yet).
  expectedCode: z.string().optional(),
});

const solutionCheckReportSchema = z.object({
  code: z.string(),
  comparisonMode: z.string(),
  floatTolerance: z.number(),
  cases: z.array(z.object({ id: z.string(), input: z.string(), expectedOutput: z.string(), passed: z.boolean() })).max(1000),
});

tasksRouter.get('/:taskId', async (req, res) => {
  const task = await taskWithChildren(sql, req.params.taskId);
  if (!task) {
    res.status(404).json({ error: '問題が見つかりません。' });
    return;
  }

  const access = await examAccess(req.user!, task.examId);
  // examTitle: for the editor's breadcrumbs; examMode: AI hints are a
  // practice-only setting; examEditorCompletion: the preview's editor follows
  // the exam's 入力補完; objectives: the exam's 学習のねらい, to choose
  // this task's from; siblings: the exam's tasks, to go to the next one.
  const [[exam], objectives, siblings] = await Promise.all([
    sql<{ title: string; mode: ExamMode; status: ExamStatus; editorCompletion: boolean }[]>`
      SELECT title, mode, status, "editorCompletion" FROM exams WHERE id = ${task.examId}`,
    examObjectives(sql, task.examId),
    sql<{ id: string; title: string }[]>`
      SELECT id, title FROM tasks WHERE "examId" = ${task.examId} ORDER BY "order", id`,
  ]);
  res.json({
    task: {
      ...task,
      canEdit: access?.canEdit ?? false,
      examTitle: exam?.title ?? '',
      examMode: exam?.mode ?? 'EXAM',
      examPublished: exam?.status === 'PUBLISHED',
      examEditorCompletion: exam?.editorCompletion ?? true,
      objectives: objectives.map(({ id, unit, description }) => ({ id, unit, description })),
      siblings,
    },
  });
});

// Portable JSON download — statement, test cases, reference solutions, same
// content `duplicate` copies, but as a file a teacher can move between exam
// instances / share outside the shared task bank (which only ever works
// within one server). See ../lib/taskPortable.ts for the shape.
tasksRouter.get('/:taskId/export', async (req, res) => {
  const task = await taskWithChildren(sql, req.params.taskId);
  if (!task) {
    res.status(404).json({ error: '問題が見つかりません。' });
    return;
  }

  const payload = {
    format: PORTABLE_TASK_FORMAT,
    images: await embeddedImages([task.statementMarkdown, task.explanationMarkdown]),
    tasks: [
      {
        title: task.title,
        statementMarkdown: task.statementMarkdown,
        language: task.language,
        starterCode: task.starterCode,
        points: task.points,
        comparisonMode: task.comparisonMode,
        floatTolerance: task.floatTolerance,
        allowPartialCredit: task.allowPartialCredit,
        tags: task.tags,
        aiHintEnabled: task.aiHintEnabled,
        aiHintMaxStage: task.aiHintMaxStage,
        explanationMarkdown: task.explanationMarkdown,
        solutionAfterSolved: task.solutionAfterSolved,
        testCases: task.testCases.map((tc) => ({
          input: tc.input,
          expectedOutput: tc.expectedOutput,
          isSample: tc.isSample,
          order: tc.order,
          timeLimitMs: tc.timeLimitMs,
          memoryLimitMb: tc.memoryLimitMb,
        })),
        solutions: task.solutions.map((s) => ({ language: s.language, code: s.code })),
        wrongAnswers: task.wrongAnswers.map(({ note, code }) => ({ note, code })),
      },
    ],
  };

  const safeName = task.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || 'task';
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="task.json"; filename*=UTF-8''${encodeURIComponent(`${safeName}.json`)}`,
  );
  res.send(JSON.stringify(payload, null, 2));
});

tasksRouter.patch('/:taskId', async (req, res) => {
  await assertCanEditTask(req.user!, req.params.taskId);
  const input = parseRequest(taskUpdateSchema, req.body);

  const [existing] = await sql<Task[]>`SELECT * FROM tasks WHERE id = ${req.params.taskId}`;
  if (!existing) {
    res.status(404).json({ error: '問題が見つかりません。' });
    return;
  }
  // Students' code is written in the task's language: once there is any
  // (drafts, exam or practice submissions), changing it would compile all of
  // it as another language.
  if (input.language !== undefined && input.language !== existing.language) {
    const [{ answered }] = await sql<{ answered: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM task_drafts WHERE "taskId" = ${existing.id})
          OR EXISTS (SELECT 1 FROM submissions WHERE "taskId" = ${existing.id})
          OR EXISTS (SELECT 1 FROM practice_submissions WHERE "taskId" = ${existing.id}) AS answered`;
    if (answered) {
      res.status(409).json({
        error: '生徒の解答がある問題は、言語を変更できません。問題を複製してから変更してください。',
      });
      return;
    }
  }

  if (input.objectiveId) await assertObjectiveInExam(input.objectiveId, existing.examId);

  const task = await sql.begin(async (tx) => {
    const [current] = await tx<Task[]>`SELECT * FROM tasks WHERE id = ${existing.id} FOR UPDATE`;
    if (current) {
      await assertNoConflict(tx, current, input, req.body.expected, TASK_FIELD_LABELS);
    }
    const updated = await updateById<Task>(tx, 'tasks', existing.id, { ...input, updatedById: req.user!.id });
    if (current && updated) await auditTaskChange(tx, req.user!, updated.id, describeTaskChange(current, updated));
    return updated;
  });
  res.json({ task });
});

// Authoring aid: run a candidate solution against every test case and return
// the raw stdout per case so the teacher can confirm (or fix) expected
// outputs. Java only — client-exec languages (C/JS/TS/Python) are run in the
// teacher's browser via the same `runClientSide` the student flow uses, so
// they never hit this endpoint. Never persists anything.
//
// With `inputs`, runs against those ad-hoc stdin values instead of the saved
// test cases (outcome `testCaseId` = the input's index as a string, default
// limits) — AI作問サポート uses this to compute expected outputs for a Java
// draft whose test cases don't exist yet (2026-09-26).
const checkSolutionSchema = z.object({
  code: codeField.refine((code) => code !== '', { message: 'code は必須です。' }),
  inputs: z.array(z.string().max(100_000)).min(1).max(50).optional(),
});

tasksRouter.post('/:taskId/check-solution', async (req, res) => {
  const task = await taskWithTestCases(sql, req.params.taskId);
  if (!task) {
    res.status(404).json({ error: '問題が見つかりません。' });
    return;
  }

  const input = parseRequest(checkSolutionSchema, req.body);

  if (!isServerExec(task.language)) {
    res.status(400).json({ error: 'この言語はブラウザ側で検証します。' });
    return;
  }
  if (!isJudgeConfigured()) {
    res.status(503).json({ error: 'この言語の実行環境が現在利用できません。' });
    return;
  }
  const { inputs } = input;
  if (!inputs && task.testCases.length === 0) {
    res.status(400).json({ error: 'テストケースがありません。' });
    return;
  }

  const tests = inputs
    ? inputs.map((stdin, i) => ({
        id: String(i),
        stdin,
        timeLimitMs: JAVA_TIME_LIMIT_MS.default,
        memoryLimitMb: JAVA_MEMORY_LIMIT_MB.default,
      }))
    : task.testCases.map((tc) => ({
        id: tc.id,
        stdin: tc.input,
        timeLimitMs: tc.timeLimitMs,
        memoryLimitMb: tc.memoryLimitMb,
      }));

  const { signal, cleanup } = attachRequestAbort(req, res);
  let jr;
  try {
    jr = await withJudgeSlot(
      req.user!.id,
      () => runOnJudge({ code: input.code, tests }),
      { signal },
    );
  } catch (err) {
    if (err instanceof QueueAbortedError) {
      if (!res.writableEnded) res.status(499).json({ error: err.message });
      return;
    }
    if (err instanceof QueueRejectedError) {
      res.status(429).json({ error: err.message });
      return;
    }
    if (err instanceof JudgeError) {
      res.status(502).json({ error: '実行環境でエラーが発生しました。' });
      return;
    }
    throw err;
  } finally {
    cleanup();
  }

  if (!jr.compile.ok) {
    res.json({ compileFailed: true, compileStderr: jr.compile.stderr, outcomes: [] });
    return;
  }
  res.json({
    compileFailed: false,
    compileStderr: '',
    outcomes: jr.results.map((r) => {
      const failed = r.timedOut || r.oom || (r.exitCode ?? 1) !== 0;
      return {
        testCaseId: r.id,
        stage: r.timedOut
          ? ('tle' as const)
          : r.oom
            ? ('mle' as const)
            : failed
              ? ('runtime_error' as const)
              : ('success' as const),
        stdout: r.stdout,
        // Teacher-only route: a failed run's stderr (AI作問サポート's
        // auto-repair shows it to the model).
        ...(failed && r.stderr.trim() !== '' ? { stderr: r.stderr.slice(0, MAX_RUNTIME_STDERR_CHARS) } : {}),
        timeMs: r.timeMs,
      };
    }),
  });
});

tasksRouter.delete('/:taskId', async (req, res) => {
  await assertCanEditTask(req.user!, req.params.taskId);
  await deleteTask(req.user!, req.params.taskId);
  res.status(204).end();
});

// What deleting the task would take with it, for the confirmation dialog.
tasksRouter.get('/:taskId/deletion-impact', async (req, res) => {
  await assertCanEditTask(req.user!, req.params.taskId);
  res.json(await taskDeletionImpact(req.params.taskId));
});

tasksRouter.post('/:taskId/test-cases', async (req, res) => {
  await assertCanEditTask(req.user!, req.params.taskId);
  const taskId = req.params.taskId;
  const input = parseRequest(testCaseInputSchema, req.body);
  await assertTaskInputsFit(sql, taskId, [input.input]);

  const [testCase] = await sql.begin((tx) =>
    auditTestCaseCount(
      tx,
      req.user!,
      taskId,
      '追加',
      async () =>
        tx<TestCase[]>`INSERT INTO test_cases ${tx({
          taskId,
          ...input,
          order: input.order ?? (await nextTestCaseOrder(tx, taskId)),
        })} RETURNING *`,
    ),
  );

  res.status(201).json({ testCase });
});

// Bulk import — add many test cases at once (paste from a spreadsheet /
// generator, a template, an AI draft): after the existing ones, or in their
// place with `replace`.
const bulkTestCaseSchema = z.object({
  cases: z
    .array(
      z.object({
        input: testCaseText,
        expectedOutput: testCaseText,
        isSample: z.boolean().default(false),
        timeLimitMs: javaTimeLimitMs.default(JAVA_TIME_LIMIT_MS.default),
        memoryLimitMb: javaMemoryLimitMb.default(JAVA_MEMORY_LIMIT_MB.default),
      }),
    )
    .min(1)
    .max(200),
  replace: z.boolean().default(false),
});

function testCasesOf(db: Db, taskId: string) {
  return db<TestCase[]>`SELECT * FROM test_cases WHERE "taskId" = ${taskId} ORDER BY "order", id`;
}

tasksRouter.post('/:taskId/test-cases/bulk', async (req, res) => {
  await assertCanEditTask(req.user!, req.params.taskId);
  const taskId = req.params.taskId;
  const input = parseRequest(bulkTestCaseSchema, req.body);
  const testCases = await sql.begin(async (tx) => {
    await auditTestCaseCount(tx, req.user!, taskId, input.replace ? '置き換え' : '追加', async () => {
      if (input.replace) await tx`DELETE FROM test_cases WHERE "taskId" = ${taskId}`;
      await assertTaskInputsFit(tx, taskId, input.cases.map((c) => c.input));
      const base = await nextTestCaseOrder(tx, taskId);
      await tx`INSERT INTO test_cases ${tx(input.cases.map((c, i) => ({ taskId, ...c, order: base + i })))}`;
    });
    return testCasesOf(tx, taskId);
  });
  res.status(201).json({ testCases });
});

// The editor's multiple selection: delete the chosen test cases, or make them
// samples / hidden. Ids of another task's (or already deleted) ones are
// ignored; the answer is the task's list as it is now.
const testCaseIds = z.array(z.string()).min(1).max(1000);

tasksRouter.post('/:taskId/test-cases/bulk-delete', async (req, res) => {
  await assertCanEditTask(req.user!, req.params.taskId);
  const taskId = req.params.taskId;
  const { ids } = parseRequest(z.object({ ids: testCaseIds }), req.body);
  const testCases = await sql.begin(async (tx) => {
    await auditTestCaseCount(tx, req.user!, taskId, '削除', async () => {
      await tx`DELETE FROM test_cases WHERE "taskId" = ${taskId} AND id IN ${tx(ids)}`;
      await closeTestCaseOrderGaps(tx, taskId);
    });
    return testCasesOf(tx, taskId);
  });
  res.json({ testCases });
});

tasksRouter.post('/:taskId/test-cases/bulk-sample', async (req, res) => {
  await assertCanEditTask(req.user!, req.params.taskId);
  const taskId = req.params.taskId;
  const { ids, isSample } = parseRequest(z.object({ ids: testCaseIds, isSample: z.boolean() }), req.body);
  await sql.begin(async (tx) => {
    const changed = await tx`
      UPDATE test_cases SET "isSample" = ${isSample}
      WHERE "taskId" = ${taskId} AND id IN ${tx(ids)} AND "isSample" <> ${isSample}`;
    if (changed.count > 0) {
      await auditTaskChange(tx, req.user!, taskId, [`テストケース ${changed.count} 件を${isSample ? 'サンプル' : '非公開'}に変更`]);
    }
  });
  res.json({ testCases: await testCasesOf(sql, taskId) });
});

// Re-grade this task's submissions (every exam one; of a practice task, those
// lib/practiceRegrade.ts picks) against its current test cases
// and settings, in the background (lib/regrade.ts; its progress:
// GET /api/exams/:examId/regrade). Needs a judge.
tasksRouter.post('/:taskId/regrade', async (req, res) => {
  await assertCanEditTask(req.user!, req.params.taskId);
  if (!isJudgeConfigured()) {
    res.status(503).json({ error: 'judge が未設定です。' });
    return;
  }
  const [task] = await sql<{ examId: string }[]>`SELECT "examId" FROM tasks WHERE id = ${req.params.taskId}`;
  res.status(202).json({ job: await startRegrade(req.user!, task.examId, { taskId: req.params.taskId, scope: 'all' }) });
});

// Whether students are on this task or have submitted it, and how many of
// the submissions need regrading.
tasksRouter.get('/:taskId/usage', async (req, res) => {
  res.json(await taskUsage(req.params.taskId));
});

// Duplicate a task (with its test cases + reference solutions) into the same
// exam by default, or into `examId` if given. The copy is appended last.
tasksRouter.post('/:taskId/duplicate', async (req, res) => {
  const src = await taskWithChildren(sql, req.params.taskId);
  if (!src) {
    res.status(404).json({ error: '問題が見つかりません。' });
    return;
  }

  const targetExamId: string =
    typeof req.body?.examId === 'string' && req.body.examId ? req.body.examId : src.examId;
  const [targetExam] = await sql`SELECT 1 FROM exams WHERE id = ${targetExamId}`;
  if (!targetExam) {
    res.status(400).json({ error: '複製先の試験が見つかりません。' });
    return;
  }
  await assertCanEditExam(req.user!, targetExamId);

  const created = await sql.begin(async (tx) =>
    insertTask(tx, targetExamId, {
      ...taskContent(src),
      order: await nextTaskOrder(tx, targetExamId),
      // Told apart from the original only where both are in one list.
      title: targetExamId === src.examId ? `${src.title}（コピー）` : src.title,
      // Within one exam a copy is meant to become another task.
      originId: targetExamId === src.examId ? null : (src.originId ?? src.id),
      // A copy starts private, like every new task.
      isPublic: false,
      // 学習のねらい belong to one exam: only a copy within it keeps one.
      objectiveId: targetExamId === src.examId ? src.objectiveId : null,
    }),
  );

  res.status(201).json({ task: created });
});

tasksRouter.put('/:taskId/solutions/:language', async (req, res) => {
  await assertCanEditTask(req.user!, req.params.taskId);
  const language = parseLanguageParam(req.params.language);
  if (!language) {
    res.status(400).json({ error: 'language の指定が不正です。' });
    return;
  }

  const taskId = req.params.taskId;
  const input = parseRequest(solutionInputSchema, req.body);

  const solution = await sql.begin(async (tx) => {
    const [current] = await tx<Solution[]>`
      SELECT * FROM solutions WHERE "taskId" = ${taskId} AND language = ${language} FOR UPDATE`;
    const saving = { code: current?.code ?? '', updatedById: current?.updatedById ?? null };
    await assertNoConflict(tx, saving, { code: input.code }, { code: input.expectedCode ?? saving.code }, { code: '解答例' });
    const [saved] = await tx<Solution[]>`
      INSERT INTO solutions ("taskId", language, code, "updatedById")
      VALUES (${taskId}, ${language}, ${input.code}, ${req.user!.id})
      ON CONFLICT ("taskId", language) DO UPDATE SET code = EXCLUDED.code, "updatedById" = EXCLUDED."updatedById"
      RETURNING *`;
    if ((current?.code ?? '') !== input.code) await auditTaskChange(tx, req.user!, taskId, ['解答例']);
    return saved;
  });

  res.json({ solution });
});

// 誤答例 (lib/wrongAnswers.ts): the whole list at once.
tasksRouter.put('/:taskId/wrong-answers', async (req, res) => {
  await assertCanEditTask(req.user!, req.params.taskId);
  const input = parseRequest(wrongAnswersSchema, req.body);
  res.json({ wrongAnswers: await replaceWrongAnswers(req.params.taskId, input) });
});

// What a 検証 of the reference solution found (run by the teacher's browser),
// for the publish check. `recorded: false` when it isn't about what is saved.
tasksRouter.post('/:taskId/solution-check-result', async (req, res) => {
  await assertCanEditTask(req.user!, req.params.taskId);
  const report = parseRequest(solutionCheckReportSchema, req.body);
  res.json({ recorded: await recordSolutionCheck(req.params.taskId, report) });
});

tasksRouter.delete('/:taskId/solutions/:language', async (req, res) => {
  await assertCanEditTask(req.user!, req.params.taskId);
  const language = parseLanguageParam(req.params.language);
  if (!language) {
    res.status(400).json({ error: 'language の指定が不正です。' });
    return;
  }

  const { taskId } = req.params;
  await sql.begin(async (tx) => {
    const removed = await tx`DELETE FROM solutions WHERE "taskId" = ${taskId} AND language = ${language}`;
    if (removed.count > 0) await auditTaskChange(tx, req.user!, taskId, ['解答例を削除']);
  });

  res.status(204).end();
});
