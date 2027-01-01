import { z } from './schema.ts';
import { languageSchema } from './language.ts';
import { maxAttemptsField, orderField, pointsField, startCodeField, timeLimitField } from './fields.ts';
import { MAX_WRONG_ANSWERS, wrongAnswerField } from './wrongAnswers.ts';
import { testCaseText } from './testCaseText.ts';
import { testCaseFiles } from './testCaseFiles.ts';
import { JAVA_MEMORY_LIMIT_MB, JAVA_TIME_LIMIT_MS } from '../../../judge/runner/shared/limits.js';
import type { TaskContent } from './taskQueries.ts';
import type { Exam } from './dbTypes.ts';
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
  // Only sorts them; a file written by hand can leave it out.
  order: orderField.optional(),
  timeLimitMs: importedJavaTimeLimitMs.default(JAVA_TIME_LIMIT_MS.default),
  memoryLimitMb: importedJavaMemoryLimitMb.default(JAVA_MEMORY_LIMIT_MB.default),
  // Java tasks' input and expected files; defaulted for a file from before
  // they existed.
  files: testCaseFiles.default([]),
  expectedFiles: testCaseFiles.default([]),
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
    // 問題バンクで公開. A task file ignores it (always private on arrival).
    isPublic: z.boolean().default(false),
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

// Exams and practice sets: everything a teacher can enter about them. Written
// by the exports, read by the imports (lib/examBundle.ts). Not in it: what
// belongs to accounts (creator, co-editors) and to students (attempts,
// accommodations, 受験中の連絡).
export const PORTABLE_EXAMS_FORMAT = 'wasm-exam/v2';
// The former format: one exam at the top level, without schedule, class and
// release settings. Still read.
const LEGACY_EXAM_FORMAT = 'wasm-exam/v1';

export const MAX_EXAMS_PER_FILE = 200;

const dateField = z.coerce.date().nullable().default(null);

const examSettingsShape = {
  title: z.string().min(1, 'タイトルは必須です。'),
  description: z.string().nullable().default(null),
  mode: z.enum(['EXAM', 'PRACTICE']).default('EXAM'),
  status: z.enum(['DRAFT', 'PUBLISHED']).default('DRAFT'),
  timeLimitMinutes: timeLimitField.nullable().default(null),
  maxAttempts: maxAttemptsField.nullable().default(1),
  defaultLanguage: languageSchema.default('C'),
  opensAt: dateField,
  closesAt: dateField,
  dueAt: dateField,
  startCode: startCodeField.nullable().default(null),
  editorCompletion: z.boolean().default(true),
  practiceDuringExam: z.boolean().default(false),
  shuffleTasks: z.boolean().default(false),
  isTrial: z.boolean().default(false),
  scoresHeld: z.boolean().default(false),
  resultsReleased: z.boolean().default(false),
  solutionsReleased: z.boolean().default(false),
};

const needsTimeLimit = (data: { mode: string; timeLimitMinutes: number | null }, ctx: { addIssue: (i: { message: string; path?: (string | number)[] }) => void }) => {
  if (data.mode !== 'PRACTICE' && data.timeLimitMinutes == null) {
    ctx.addIssue({ message: '制限時間は1分以上で入力してください。', path: ['timeLimitMinutes'] });
  }
};

/** The settings an import creates an exam with, as the teacher left them. */
export const importedSettingsSchema = z
  .object({ ...examSettingsShape, courseId: z.string().nullable().default(null) })
  .superRefine(needsTimeLimit);
export type ImportedSettings = z.infer<typeof importedSettingsSchema>;

const portableExamMetaSchema = z
  .object({
    ...examSettingsShape,
    // The class by name: ids mean nothing on another server.
    course: z.object({ name: z.string(), term: z.string().nullable().default(null) }).nullable().default(null),
  })
  .superRefine(needsTimeLimit);

const portableObjectiveSchema = z.object({
  unit: z.string().max(40).default(''),
  description: z.string().trim().min(1).max(500),
});

const portableExamSchema = z
  .object({
    exam: portableExamMetaSchema,
    // 学習のねらい; defaulted so a file exported before they existed validates.
    objectives: z.array(portableObjectiveSchema).max(30).default([]),
    tasks: z.array(portableTaskSchema).max(200),
  })
  .refine(
    (data) => data.tasks.every((t) => t.objectiveIndex == null || t.objectiveIndex < data.objectives.length),
    { message: '問題のねらいの指定が不正です。', path: ['tasks'] },
  );

export type PortableExam = z.infer<typeof portableExamSchema>;

const portableExamsFileSchema = z.object({
  format: z.literal(PORTABLE_EXAMS_FORMAT),
  exams: z.array(portableExamSchema).min(1).max(MAX_EXAMS_PER_FILE, `1つのファイルに入れられるのは${MAX_EXAMS_PER_FILE}件までです。`),
  images: portableImagesSchema,
});

export type PortableExamsFile = z.infer<typeof portableExamsFileSchema>;

/** Reads an exported file of either format. */
export function parsePortableExams(raw: unknown) {
  return portableExamsFileSchema.safeParse(upgraded(raw));
}

function upgraded(raw: unknown): unknown {
  if ((raw as { format?: unknown } | null)?.format !== LEGACY_EXAM_FORMAT) return raw;
  const { exam, objectives, tasks, images } = raw as Record<string, unknown>;
  return { format: PORTABLE_EXAMS_FORMAT, exams: [{ exam, objectives, tasks }], images };
}

export function isPortableExamsFormat(format: unknown): boolean {
  return format === PORTABLE_EXAMS_FORMAT || format === LEGACY_EXAM_FORMAT;
}

/** What a file says about a task (`objectiveIndex`: its place in the exam's list). */
export function toPortableTask(t: TaskContent, objective: number | null = null): PortableTask {
  return {
    title: t.title,
    statementMarkdown: t.statementMarkdown,
    language: t.language,
    starterCode: t.starterCode,
    points: t.points,
    comparisonMode: t.comparisonMode,
    floatTolerance: t.floatTolerance,
    allowPartialCredit: t.allowPartialCredit,
    tags: t.tags,
    isPublic: t.isPublic,
    aiHintEnabled: t.aiHintEnabled,
    aiHintMaxStage: t.aiHintMaxStage,
    explanationMarkdown: t.explanationMarkdown,
    solutionAfterSolved: t.solutionAfterSolved,
    objectiveIndex: objective,
    testCases: t.testCases.map((tc) => ({
      input: tc.input,
      expectedOutput: tc.expectedOutput,
      isSample: tc.isSample,
      order: tc.order,
      timeLimitMs: tc.timeLimitMs,
      memoryLimitMb: tc.memoryLimitMb,
      files: tc.files,
      expectedFiles: tc.expectedFiles,
    })),
    solutions: t.solutions.map(({ language, code }) => ({ language, code })),
    wrongAnswers: t.wrongAnswers.map(({ note, code }) => ({ note, code })),
  };
}

export type PortableExamSource = Pick<Exam, keyof typeof examSettingsShape> & {
  course: { name: string; term: string | null } | null;
  objectives: Array<{ id: string; unit: string; description: string }>;
  tasks: Array<TaskContent & { objectiveId: string | null }>;
};

export function toPortableExam(src: PortableExamSource): PortableExam {
  return {
    exam: {
      title: src.title,
      description: src.description,
      mode: src.mode,
      status: src.status,
      course: src.course,
      timeLimitMinutes: src.timeLimitMinutes,
      maxAttempts: src.maxAttempts,
      defaultLanguage: src.defaultLanguage,
      opensAt: src.opensAt,
      closesAt: src.closesAt,
      dueAt: src.dueAt,
      startCode: src.startCode,
      editorCompletion: src.editorCompletion,
      practiceDuringExam: src.practiceDuringExam,
      shuffleTasks: src.shuffleTasks,
      isTrial: src.isTrial,
      scoresHeld: src.scoresHeld,
      resultsReleased: src.resultsReleased,
      solutionsReleased: src.solutionsReleased,
    },
    objectives: src.objectives.map((o) => ({ unit: o.unit, description: o.description })),
    tasks: src.tasks.map((t) => toPortableTask(t, objectiveIndex(src.objectives, t.objectiveId))),
  };
}

// A task's objective as a position in the exam's list (exports, copies).
export function objectiveIndex(objectives: readonly { id: string }[], objectiveId: string | null): number | null {
  if (objectiveId == null) return null;
  const i = objectives.findIndex((o) => o.id === objectiveId);
  return i < 0 ? null : i;
}
