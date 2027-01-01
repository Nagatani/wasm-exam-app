// Loading tasks together with their test cases / solutions — what several
// modules need at once. Related rows come from a second query and are joined
// here (not with json_agg: a timestamp inside JSON loses its time zone).
import type { Db } from './db.ts';
import type { Solution, Task, TestCase, WrongAnswer } from './dbTypes.ts';

export type TaskWithTestCases = Task & { testCases: TestCase[] };
export type TaskWithChildren = TaskWithTestCases & { solutions: Solution[]; wrongAnswers: WrongAnswer[] };

// Rows grouped by a key, keeping their order.
export function groupBy<T, K>(rows: readonly T[], key: (row: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const row of rows) {
    const k = key(row);
    const list = groups.get(k);
    if (list) list.push(row);
    else groups.set(k, [row]);
  }
  return groups;
}

// `tasks` with their test cases, each list in "order".
export async function withTestCases(db: Db, tasks: Task[]): Promise<TaskWithTestCases[]> {
  if (tasks.length === 0) return [];
  const testCases = await db<TestCase[]>`
    SELECT * FROM test_cases WHERE "taskId" IN ${db(tasks.map((t) => t.id))} ORDER BY "order", id`;
  const byTask = groupBy(testCases, (tc) => tc.taskId);
  return tasks.map((t) => ({ ...t, testCases: byTask.get(t.id) ?? [] }));
}

// …and their solutions and 誤答例 too.
export async function withChildren(db: Db, tasks: Task[]): Promise<TaskWithChildren[]> {
  if (tasks.length === 0) return [];
  const withCases = await withTestCases(db, tasks);
  const solutions = await db<Solution[]>`
    SELECT * FROM solutions WHERE "taskId" IN ${db(tasks.map((t) => t.id))} ORDER BY language`;
  const wrongAnswers = await db<WrongAnswer[]>`
    SELECT * FROM wrong_answers WHERE "taskId" IN ${db(tasks.map((t) => t.id))} ORDER BY "order", id`;
  const byTask = groupBy(solutions, (s) => s.taskId);
  const wrongByTask = groupBy(wrongAnswers, (w) => w.taskId);
  return withCases.map((t) => ({ ...t, solutions: byTask.get(t.id) ?? [], wrongAnswers: wrongByTask.get(t.id) ?? [] }));
}

// An exam's tasks in "order".
export function examTasks(db: Db, examId: string): Promise<Task[]> {
  return db<Task[]>`SELECT * FROM tasks WHERE "examId" = ${examId} ORDER BY "order", id`;
}

export async function examTasksWithTestCases(db: Db, examId: string): Promise<TaskWithTestCases[]> {
  return withTestCases(db, await examTasks(db, examId));
}

export async function taskWithTestCases(db: Db, taskId: string): Promise<TaskWithTestCases | null> {
  const [task] = await db<Task[]>`SELECT * FROM tasks WHERE id = ${taskId}`;
  return task ? (await withTestCases(db, [task]))[0] : null;
}

// Where an appended row goes: after the last one. Not the row count — after a
// deletion that number may already be taken.
export async function nextTaskOrder(db: Db, examId: string): Promise<number> {
  const [row] = await db<{ next: number }[]>`
    SELECT COALESCE(max("order") + 1, 0)::int AS next FROM tasks WHERE "examId" = ${examId}`;
  return row!.next;
}

export async function nextTestCaseOrder(db: Db, taskId: string): Promise<number> {
  const [row] = await db<{ next: number }[]>`
    SELECT COALESCE(max("order") + 1, 0)::int AS next FROM test_cases WHERE "taskId" = ${taskId}`;
  return row!.next;
}

// Renumbers the rows left after a deletion 0, 1, 2, … ("order" + 1 is the
// number shown to teachers and students).
export async function closeTaskOrderGaps(db: Db, examId: string): Promise<void> {
  await db`
    UPDATE tasks t SET "order" = n.position
    FROM (SELECT id, (row_number() OVER (ORDER BY "order", id) - 1)::int AS position
          FROM tasks WHERE "examId" = ${examId}) n
    WHERE t.id = n.id AND t."order" <> n.position`;
}

export async function closeTestCaseOrderGaps(db: Db, taskId: string): Promise<void> {
  await db`
    UPDATE test_cases t SET "order" = n.position
    FROM (SELECT id, (row_number() OVER (ORDER BY "order", id) - 1)::int AS position
          FROM test_cases WHERE "taskId" = ${taskId}) n
    WHERE t.id = n.id AND t."order" <> n.position`;
}

// A task's content as it is copied (duplicate, import, samples): everything
// but the ids and the exam. `objectiveId` names a row of the *target* exam:
// `taskContent()` never carries it over, a copier that keeps the 学習のねらい
// maps it explicitly (same exam, or a whole-exam copy).
export type TaskContent = Omit<
  Task,
  'id' | 'examId' | 'createdAt' | 'objectiveId' | 'gradingChangedAt' | 'updatedById' | 'originId'
> & {
  objectiveId?: string | null;
  originId?: string | null;
  testCases: Omit<TestCase, 'id' | 'taskId' | 'updatedById'>[];
  solutions: Pick<Solution, 'language' | 'code'>[];
  wrongAnswers: Pick<WrongAnswer, 'note' | 'code'>[];
};

// The copyable content of a loaded task.
export function taskContent(task: TaskWithChildren): TaskContent {
  return {
    originId: task.originId ?? task.id,
    order: task.order,
    title: task.title,
    statementMarkdown: task.statementMarkdown,
    language: task.language,
    starterCode: task.starterCode,
    points: task.points,
    comparisonMode: task.comparisonMode,
    floatTolerance: task.floatTolerance,
    allowPartialCredit: task.allowPartialCredit,
    isPublic: task.isPublic,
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
      files: tc.files,
      expectedFiles: tc.expectedFiles,
    })),
    solutions: task.solutions.map((s) => ({ language: s.language, code: s.code })),
    wrongAnswers: task.wrongAnswers.map(({ note, code }) => ({ note, code })),
  };
}

// Inserts a task with its test cases and solutions into `examId`. Run it in
// a transaction (`db` = the transaction) so a failure leaves nothing behind.
export async function insertTask(db: Db, examId: string, content: TaskContent): Promise<TaskWithChildren> {
  const { testCases, solutions, wrongAnswers, objectiveId, originId, ...fields } = content;
  const [task] = await db<Task[]>`
    INSERT INTO tasks ${db({ ...fields, objectiveId: objectiveId ?? null, originId: originId ?? null, examId })} RETURNING *`;
  const taskId = task!.id;
  const insertedCases = testCases.length
    ? await db<TestCase[]>`INSERT INTO test_cases ${db(testCases.map((tc) => ({ ...tc, taskId })))} RETURNING *`
    : [];
  const insertedSolutions = solutions.length
    ? await db<Solution[]>`INSERT INTO solutions ${db(solutions.map((s) => ({ ...s, taskId })))} RETURNING *`
    : [];
  const insertedWrong = wrongAnswers.length
    ? await db<WrongAnswer[]>`
        INSERT INTO wrong_answers ${db(wrongAnswers.map((w, order) => ({ ...w, order, taskId })))} RETURNING *`
    : [];
  return {
    ...task!,
    testCases: [...insertedCases].sort((a, b) => a.order - b.order),
    solutions: [...insertedSolutions],
    wrongAnswers: [...insertedWrong],
  };
}

export async function taskWithChildren(db: Db, taskId: string): Promise<TaskWithChildren | null> {
  const [task] = await db<Task[]>`SELECT * FROM tasks WHERE id = ${taskId}`;
  return task ? (await withChildren(db, [task]))[0]! : null;
}
