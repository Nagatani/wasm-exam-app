import { sql, type Db } from './db.ts';
import type { Exam, ExamObjective, Task } from './dbTypes.ts';
import { HttpError, notFound } from './http.ts';
import { z } from './schema.ts';
import { pointsField } from './fields.ts';
import { insertTask } from './taskQueries.ts';

// 学習のねらい: what an exam / practice set is meant to teach, written before
// its tasks (exam_objectives). Each task may point at one objective of its
// own exam (tasks.objectiveId). Teacher-only content: never sent to students.

const MAX_OBJECTIVES = 30;
// Tasks one scaffold request may create (all objectives together).
const MAX_SCAFFOLD_TASKS = 50;

const unitField = z.string().trim().max(40, '単元は40文字以内で入力してください。').default('');
const descriptionField = z
  .string()
  .trim()
  .min(1, 'ねらいを入力してください。')
  .max(500, 'ねらいは500文字以内で入力してください。');

export const objectivesInputSchema = z.object({
  objectives: z
    .array(
      z.object({
        // Present = keep this row (and the tasks pointing at it); absent = new.
        id: z.string().optional(),
        unit: unitField,
        description: descriptionField,
      }),
    )
    .max(MAX_OBJECTIVES, `ねらいは${MAX_OBJECTIVES}件までです。`),
});

const comparisonModeSchema = z.enum([
  'EXACT',
  'TRIM_TRAILING_WS',
  'IGNORE_BLANK_LINES',
  'FLOAT',
  'IGNORE_CASE',
]);

export const scaffoldInputSchema = z
  .object({
    objectives: z
      .array(
        z.object({
          unit: unitField,
          description: descriptionField,
          tasks: z
            .array(
              z.object({
                title: z.string().trim().min(1, 'タイトルは必須です。').max(200),
                statementMarkdown: z.string().max(100_000).default(''),
                starterCode: z.string().max(100_000).nullable().default(null),
                points: pointsField.default(0),
                comparisonMode: comparisonModeSchema.default('EXACT'),
                floatTolerance: z.number().positive().default(1e-6),
                tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
              }),
            )
            .max(10, '1つのねらいに作れる問題枠は10問までです。'),
        }),
      )
      .min(1, 'ねらいを1件以上指定してください。')
      .max(MAX_OBJECTIVES, `ねらいは${MAX_OBJECTIVES}件までです。`),
  })
  .refine(
    (data) => data.objectives.reduce((n, o) => n + o.tasks.length, 0) <= MAX_SCAFFOLD_TASKS,
    { message: `一度に作れる問題枠は${MAX_SCAFFOLD_TASKS}問までです。`, path: ['objectives'] },
  );

export type ObjectivesInput = z.infer<typeof objectivesInputSchema>;
export type ScaffoldInput = z.infer<typeof scaffoldInputSchema>;

export function examObjectives(db: Db, examId: string): Promise<ExamObjective[]> {
  return db<ExamObjective[]>`
    SELECT * FROM exam_objectives WHERE "examId" = ${examId} ORDER BY "order", "createdAt", id`;
}

// Replaces an exam's objectives with `input` (in that order). Rows whose id
// is listed are updated in place, so tasks keep pointing at them; rows left
// out are deleted (their tasks lose the reference — ON DELETE SET NULL).
export async function replaceObjectives(examId: string, input: ObjectivesInput): Promise<ExamObjective[]> {
  return sql.begin(async (tx) => {
    // Serializes concurrent replaces of one exam's list.
    await tx`SELECT id FROM exams WHERE id = ${examId} FOR UPDATE`;
    const existing = await examObjectives(tx, examId);
    const existingIds = new Set(existing.map((o) => o.id));
    const keptIds = input.objectives.flatMap((o) => (o.id ? [o.id] : []));
    if (keptIds.some((id) => !existingIds.has(id))) {
      throw new HttpError(409, 'ほかの画面でねらいが変更されています。再読み込みしてください。');
    }
    if (new Set(keptIds).size !== keptIds.length) {
      throw new HttpError(400, '同じねらいが複数回指定されています。');
    }
    const removed = existing.filter((o) => !keptIds.includes(o.id)).map((o) => o.id);
    if (removed.length > 0) await tx`DELETE FROM exam_objectives WHERE id IN ${tx(removed)}`;
    for (const [order, o] of input.objectives.entries()) {
      if (o.id) {
        await tx`
          UPDATE exam_objectives SET unit = ${o.unit}, description = ${o.description}, "order" = ${order}
          WHERE id = ${o.id}`;
      } else {
        await tx`
          INSERT INTO exam_objectives ("examId", "order", unit, description)
          VALUES (${examId}, ${order}, ${o.unit}, ${o.description})`;
      }
    }
    return examObjectives(tx, examId);
  });
}

// ねらいから問題枠を作る: appends the objectives after the existing ones and
// their placeholder tasks after the existing tasks, in the exam's default
// language, in one transaction. The tasks have no test cases yet, so the
// publish check reports them until they are written.
export async function scaffoldObjectives(examId: string, input: ScaffoldInput) {
  return sql.begin(async (tx) => {
    const [exam] = await tx<Exam[]>`SELECT * FROM exams WHERE id = ${examId} FOR UPDATE`;
    if (!exam) throw notFound('試験が見つかりません。');
    const [{ objectiveCount, nextObjectiveOrder, nextTaskOrder }] = await tx<
      { objectiveCount: number; nextObjectiveOrder: number; nextTaskOrder: number }[]
    >`
      SELECT
        (SELECT count(*)::int FROM exam_objectives WHERE "examId" = ${examId}) AS "objectiveCount",
        (SELECT COALESCE(max("order") + 1, 0)::int FROM exam_objectives WHERE "examId" = ${examId}) AS "nextObjectiveOrder",
        (SELECT COALESCE(max("order") + 1, 0)::int FROM tasks WHERE "examId" = ${examId}) AS "nextTaskOrder"`;
    if (objectiveCount + input.objectives.length > MAX_OBJECTIVES) {
      throw new HttpError(400, `ねらいは1つの試験に${MAX_OBJECTIVES}件までです。`);
    }

    const created: { objective: ExamObjective; tasks: Task[] }[] = [];
    let taskOrder = nextTaskOrder;
    for (const [i, o] of input.objectives.entries()) {
      const [objective] = await tx<ExamObjective[]>`
        INSERT INTO exam_objectives ("examId", "order", unit, description)
        VALUES (${examId}, ${nextObjectiveOrder + i}, ${o.unit}, ${o.description})
        RETURNING *`;
      const tasks: Task[] = [];
      for (const t of o.tasks) {
        const { testCases: _tc, solutions: _s, wrongAnswers: _w, ...task } = await insertTask(tx, examId, {
          order: taskOrder++,
          title: t.title,
          statementMarkdown: t.statementMarkdown,
          language: exam.defaultLanguage,
          starterCode: t.starterCode,
          points: t.points,
          comparisonMode: t.comparisonMode,
          floatTolerance: t.floatTolerance,
          allowPartialCredit: false,
          isPublic: false,
          tags: t.tags,
          aiHintEnabled: false,
          aiHintMaxStage: 2,
          explanationMarkdown: '',
          solutionAfterSolved: false,
          objectiveId: objective!.id,
          testCases: [],
          solutions: [],
          wrongAnswers: [],
        });
        tasks.push(task);
      }
      created.push({ objective: objective!, tasks });
    }
    return created;
  });
}

// For PATCH /api/tasks/:taskId: an objective must belong to the task's exam.
export async function assertObjectiveInExam(objectiveId: string, examId: string): Promise<void> {
  const [row] = await sql<{ examId: string }[]>`SELECT "examId" FROM exam_objectives WHERE id = ${objectiveId}`;
  if (!row || row.examId !== examId) {
    throw new HttpError(400, '指定したねらいがこの試験にありません。');
  }
}

/** What the results show of them: the objective a task serves, in order. */
export function resultObjectives(examId: string) {
  return sql<{ id: string; unit: string; description: string }[]>`
    SELECT id, unit, description FROM exam_objectives WHERE "examId" = ${examId} ORDER BY "order", id`;
}
