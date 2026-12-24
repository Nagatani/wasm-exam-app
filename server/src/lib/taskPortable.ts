import { z } from './schema.ts';
import { languageSchema } from './language.ts';
import { maxAttemptsField, orderField, pointsField, timeLimitField } from './fields.ts';
import { MAX_WRONG_ANSWERS, wrongAnswerField } from './wrongAnswers.ts';
import { testCaseText } from './testCaseText.ts';
import { importedJavaMemoryLimitMb, importedJavaTimeLimitMs } from './javaLimits.ts';

// JSON export/import shape for a task (statement, test cases, reference
// solutions). Used by both GET /api/tasks/:taskId/export (writes this) and
// POST /api/exams/:examId/tasks/import (validates this) — the shared schema
// keeps the two from drifting apart. Always wrapped as a `tasks` array, even
// for a single-task export, so a future bulk export (e.g. a whole exam) can
// reuse the same envelope without a breaking format change.
export const PORTABLE_TASK_FORMAT = 'wasm-exam-task/v1';

const comparisonModeSchema = z.enum([
  'EXACT',
  'TRIM_TRAILING_WS',
  'IGNORE_BLANK_LINES',
  'FLOAT',
  'IGNORE_CASE',
]);

const portableTestCaseSchema = z.object({
  input: testCaseText,
  expectedOutput: testCaseText,
  isSample: z.boolean(),
  order: orderField,
  timeLimitMs: importedJavaTimeLimitMs,
  memoryLimitMb: importedJavaMemoryLimitMb,
});

const portableSolutionSchema = z.object({
  language: languageSchema,
  code: z.string(),
});

const portableTaskSchema = z
  .object({
    title: z.string().min(1),
    statementMarkdown: z.string(),
    language: languageSchema,
    starterCode: z.string().nullable(),
    points: pointsField,
    comparisonMode: comparisonModeSchema,
    floatTolerance: z.number().positive(),
    allowPartialCredit: z.boolean(),
    tags: z.array(z.string()).default([]),
    // Defaulted (not required) so a file exported before this field existed
    // still validates.
    aiHintEnabled: z.boolean().default(false),
    aiHintMaxStage: z.number().int().min(1).max(3).default(2),
    explanationMarkdown: z.string().default(''),
    solutionAfterSolved: z.boolean().default(false),
    // Exam files only: index into the exam's `objectives` (学習のねらい).
    // A task file ignores it (ねらい belong to one exam).
    objectiveIndex: z.number().int().min(0).nullable().default(null),
    testCases: z.array(portableTestCaseSchema),
    solutions: z.array(portableSolutionSchema),
    // 誤答例; defaulted for a file exported before they existed.
    wrongAnswers: z.array(wrongAnswerField).max(MAX_WRONG_ANSWERS).default([]),
  })
  // `Solution` is @@unique([taskId, language]) — reject a file that would
  // violate that at insert time rather than letting the database 500 partway
  // through creating the task.
  .refine((t) => new Set(t.solutions.map((s) => s.language)).size === t.solutions.length, {
    message: '同じ言語の解答例が複数含まれています。',
    path: ['solutions'],
  });

// The statements' images (lib/portableImages.ts); a file exported before they
// were embedded has none.
const portableImagesSchema = z
  .array(z.object({ name: z.string().min(1).max(200), data: z.string() }))
  .max(500)
  .optional();

export const portableTaskFileSchema = z.object({
  format: z.literal(PORTABLE_TASK_FORMAT),
  images: portableImagesSchema,
  tasks: z.array(portableTaskSchema).min(1).max(200),
});

export type PortableTask = z.infer<typeof portableTaskSchema>;

// Exam-level portable JSON export/import shape (exam metadata + all tasks).
// Used by GET /api/exams/:examId/export and POST /api/exams/import.
export const PORTABLE_EXAM_SCHEMA = 'wasm-exam/v1';

const portableExamMetaSchema = z
  .object({
    title: z.string().min(1),
    description: z.string().nullable().default(null),
    mode: z.enum(['EXAM', 'PRACTICE']).default('EXAM'),
    timeLimitMinutes: timeLimitField.nullable().default(null),
    maxAttempts: maxAttemptsField.nullable().default(1),
    defaultLanguage: languageSchema.default('C'),
    // 入力補完; defaulted so a file exported before it existed validates.
    editorCompletion: z.boolean().default(true),
    practiceDuringExam: z.boolean().default(false),
    shuffleTasks: z.boolean().default(false),
    isTrial: z.boolean().default(false),
  })
  .superRefine((data, ctx) => {
    if (data.mode !== 'PRACTICE' && data.timeLimitMinutes == null) {
      ctx.addIssue({
        message: '制限時間は1分以上で入力してください。',
        path: ['timeLimitMinutes'],
      });
    }
  });

const portableObjectiveSchema = z.object({
  unit: z.string().max(40).default(''),
  description: z.string().trim().min(1).max(500),
});

const portableExamSchema = z
  .object({
    format: z.literal(PORTABLE_EXAM_SCHEMA),
    exam: portableExamMetaSchema,
    // 学習のねらい; defaulted so a file exported before they existed validates.
    objectives: z.array(portableObjectiveSchema).max(30).default([]),
    tasks: z.array(portableTaskSchema).max(200),
    images: portableImagesSchema,
  })
  .refine(
    (data) => data.tasks.every((t) => t.objectiveIndex == null || t.objectiveIndex < data.objectives.length),
    { message: '問題のねらいの指定が不正です。', path: ['tasks'] },
  );

export type PortableExam = z.infer<typeof portableExamSchema>;

export interface PortableExamSource {
  title: string;
  description: string | null;
  mode: 'EXAM' | 'PRACTICE';
  timeLimitMinutes: number | null;
  maxAttempts: number | null;
  defaultLanguage: PortableTask['language'];
  editorCompletion: boolean;
  practiceDuringExam: boolean;
  shuffleTasks: boolean;
  isTrial: boolean;
  objectives: Array<{ id: string; unit: string; description: string }>;
  tasks: Array<{
    objectiveId: string | null;
    title: string;
    statementMarkdown: string;
    language: PortableTask['language'];
    starterCode: string | null;
    points: number;
    comparisonMode: PortableTask['comparisonMode'];
    floatTolerance: number;
    allowPartialCredit: boolean;
    tags: string[];
    aiHintEnabled: boolean;
    aiHintMaxStage: number;
    explanationMarkdown: string;
    solutionAfterSolved: boolean;
    testCases: Array<{
      input: string;
      expectedOutput: string;
      isSample: boolean;
      order: number;
      timeLimitMs: number;
      memoryLimitMb: number;
    }>;
    wrongAnswers: Array<{ note: string; code: string }>;
    solutions: Array<{
      language: PortableTask['language'];
      code: string;
    }>;
  }>;
}

export function toPortableExam(src: PortableExamSource): PortableExam {
  return {
    format: PORTABLE_EXAM_SCHEMA,
    exam: {
      title: src.title,
      description: src.description,
      mode: src.mode,
      timeLimitMinutes: src.mode === 'PRACTICE' ? null : src.timeLimitMinutes,
      maxAttempts: src.mode === 'PRACTICE' ? null : src.maxAttempts,
      defaultLanguage: src.defaultLanguage,
      editorCompletion: src.editorCompletion,
      practiceDuringExam: src.practiceDuringExam,
      shuffleTasks: src.shuffleTasks,
      isTrial: src.isTrial,
    },
    objectives: src.objectives.map((o) => ({ unit: o.unit, description: o.description })),
    tasks: src.tasks.map((t) => ({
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
      explanationMarkdown: t.explanationMarkdown,
      solutionAfterSolved: t.solutionAfterSolved,
      objectiveIndex: objectiveIndex(src.objectives, t.objectiveId),
      testCases: t.testCases.map((tc) => ({
        input: tc.input,
        expectedOutput: tc.expectedOutput,
        isSample: tc.isSample,
        order: tc.order,
        timeLimitMs: tc.timeLimitMs,
        memoryLimitMb: tc.memoryLimitMb,
      })),
      wrongAnswers: t.wrongAnswers.map(({ note, code }) => ({ note, code })),
      solutions: t.solutions.map((s) => ({
        language: s.language,
        code: s.code,
      })),
    })),
  };
}

// A task's objective as a position in the exam's list (exports, copies).
export function objectiveIndex(objectives: readonly { id: string }[], objectiveId: string | null): number | null {
  if (objectiveId == null) return null;
  const i = objectives.findIndex((o) => o.id === objectiveId);
  return i < 0 ? null : i;
}

export function parsePortableExam(raw: unknown) {
  return portableExamSchema.safeParse(raw);
}
