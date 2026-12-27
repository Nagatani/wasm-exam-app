import { sql, type Db } from './db.ts';
import type { Exam, ExamObjective } from './dbTypes.ts';
import { HttpError, notFound } from './http.ts';
import { objectiveIndex, type ImportedSettings, type PortableExam, type PortableTask } from './taskPortable.ts';
import { examObjectives } from './examObjectives.ts';
import { examTasks, insertTask, taskContent, withChildren, type TaskContent } from './taskQueries.ts';

// Creating exams from other content: portable documents (lib/taskPortable.ts:
// JSON import, 作問サポート samples) or an existing exam (duplicate).

// The teacher's exam-list row (GET /api/exams and the create-like responses).
export function examSummary(exam: Exam & { taskCount: number; courseName: string | null; courseArchived?: boolean; toReturn?: number }) {
  return {
    id: exam.id,
    title: exam.title,
    description: exam.description,
    timeLimitMinutes: exam.timeLimitMinutes,
    mode: exam.mode,
    status: exam.status,
    isTrial: exam.isTrial,
    createdAt: exam.createdAt,
    updatedAt: exam.updatedAt,
    taskCount: exam.taskCount,
    courseId: exam.courseId,
    courseName: exam.courseName,
    courseArchived: exam.courseArchived ?? false,
    opensAt: exam.opensAt,
    closesAt: exam.closesAt,
    dueAt: exam.dueAt,
    // Students whose scores wait for the 返却 (exams.scoresHeld).
    toReturn: exam.toReturn ?? 0,
  };
}

// A portable task as new task content: private unless the caller says otherwise.
export function portableTaskContent(t: PortableTask, order: number): TaskContent {
  return {
    order,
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
    explanationMarkdown: t.explanationMarkdown,
    solutionAfterSolved: t.solutionAfterSolved,
    testCases: t.testCases
      .toSorted((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .map((tc, i) => ({ ...tc, order: i })),
    solutions: t.solutions,
    wrongAnswers: t.wrongAnswers,
  };
}

// A copied task: its 学習のねらい as a position in the copied list.
type CopiedTask = TaskContent & { objectiveIndex: number | null };

type OptionalColumn =
  | 'createdAt' | 'opensAt' | 'closesAt' | 'dueAt' | 'startCode' | 'scoresHeld' | 'resultsReleased' | 'solutionsReleased';

// Inserts an exam, its objectives and its tasks (`tx`: in one transaction).
async function insertExamRows(
  tx: Db,
  // What a copy leaves out takes its DB default (no schedule, nothing released).
  values: Omit<Exam, OptionalColumn | 'id' | 'updatedAt' | 'publishedAt' | 'returnedAt' | 'updatedById'> &
    Partial<Pick<Exam, OptionalColumn>>,
  objectives: readonly Pick<ExamObjective, 'unit' | 'description'>[],
  tasks: CopiedTask[],
) {
  const [created] = await tx<Exam[]>`INSERT INTO exams ${tx(values)} RETURNING *`;
  // One row at a time (≤ 30): the position in the list is what tasks refer to.
  const objectiveIds: string[] = [];
  for (const [order, o] of objectives.entries()) {
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO exam_objectives ("examId", "order", unit, description)
      VALUES (${created!.id}, ${order}, ${o.unit}, ${o.description})
      RETURNING id`;
    objectiveIds.push(row!.id);
  }
  for (const { objectiveIndex: index, ...task } of tasks) {
    await insertTask(tx, created!.id, {
      ...task,
      objectiveId: index == null ? null : (objectiveIds[index] ?? null),
    });
  }
  return created!;
}

type ExamContent = Parameters<typeof insertExamRows> extends [Db, ...infer Rest] ? Rest : never;

// The same in a transaction of its own; returns the exam's list row.
async function insertExam(...content: ExamContent) {
  const exam = await sql.begin((tx) => insertExamRows(tx, ...content));
  return createdSummary(exam, content[2].length);
}

// An exam's list row, once its transaction is through.
async function createdSummary(exam: Exam, taskCount: number) {
  const [course] = exam.courseId
    ? await sql<{ name: string }[]>`SELECT name FROM courses WHERE id = ${exam.courseId}`
    : [];
  return examSummary({ ...exam, taskCount, courseName: course?.name ?? null });
}

export interface ExamToCreate {
  settings: ImportedSettings;
  content: Pick<PortableExam, 'objectives' | 'tasks'>;
}

/**
 * Creates exams from portable content — the JSON import and the 作問サポート
 * samples. All or nothing; `after` runs in the same transaction.
 */
export async function createExams(
  list: readonly ExamToCreate[],
  userId: string,
  { publicTasks = false, after }: { publicTasks?: boolean; after?: (tx: Db, exams: Exam[]) => Promise<void> } = {},
) {
  const created = await sql.begin(async (tx) => {
    const exams: Exam[] = [];
    // A millisecond apart: the lists are ordered by it (see copyExamsToCourse).
    const now = Date.now();
    for (const [i, { settings, content }] of list.entries()) {
      exams.push(
        await insertExamRows(
          tx,
          { ...settingsOfMode(settings), createdById: userId, createdAt: new Date(now + i) },
          content.objectives,
          content.tasks.map((t, order) => ({
            ...portableTaskContent(t, order),
            isPublic: publicTasks && t.isPublic,
            objectiveIndex: t.objectiveIndex,
          })),
        ),
      );
    }
    await after?.(tx, exams);
    return exams;
  });
  return Promise.all(created.map((exam, i) => createdSummary(exam, list[i]!.content.tasks.length)));
}

// Without what the mode has no use for, as the 設定 tab saves it.
function settingsOfMode(s: ImportedSettings): ImportedSettings {
  if (s.mode === 'EXAM') {
    return { ...s, dueAt: null, solutionsReleased: s.resultsReleased && s.solutionsReleased };
  }
  return {
    ...s,
    timeLimitMinutes: null,
    maxAttempts: null,
    closesAt: null,
    startCode: null,
    isTrial: false,
    practiceDuringExam: false,
    shuffleTasks: false,
    scoresHeld: false,
    resultsReleased: false,
    solutionsReleased: false,
  };
}

// Duplicate an entire exam: metadata + every task (statement, test cases,
// reference solutions, tags — the fields POST /api/tasks/:taskId/duplicate
// copies). Always DRAFT (never silently publish a copy) with no
// opensAt/closesAt (a copy needs its own schedule); courseId and maxAttempts
// are kept, as neither has any visibility effect on a DRAFT exam.
// `asPractice`: copy a timed exam as an untimed practice set (演習として複製),
// e.g. to reopen a past exam for review. Only EXAM → PRACTICE: the other
// direction would need a time limit chosen.
export async function duplicateExam(examId: string, userId: string, asPractice: boolean) {
  const [src] = await sql<Exam[]>`SELECT * FROM exams WHERE id = ${examId}`;
  if (!src) throw notFound('試験が見つかりません。');
  if (asPractice && src.mode !== 'EXAM') {
    throw new HttpError(400, '演習として複製できるのは試験モードの試験だけです。');
  }
  const title = asPractice ? `${src.title}（演習）` : `${src.title}（コピー）`;
  // Not into an archived course, where the copy would be out of sight.
  const [course] = src.courseId
    ? await sql`SELECT id FROM courses WHERE id = ${src.courseId} AND "archivedAt" IS NULL`
    : [];
  return insertExam(...(await copyOf(sql, src, userId, { title, courseId: course?.id ?? null, asPractice })));
}

/**
 * Copies a course's exams (`examIds`) into another one, e.g. for the new year:
 * under their own titles, otherwise like duplicateExam. All or nothing.
 */
export async function copyExamsToCourse(courseId: string, targetCourseId: string, examIds: string[], userId: string) {
  return sql.begin(async (tx) => {
    const exams = await tx<Exam[]>`
      SELECT * FROM exams WHERE "courseId" = ${courseId} AND id IN ${tx(examIds)} ORDER BY "createdAt", id`;
    if (exams.length !== new Set(examIds).size) {
      throw new HttpError(409, '選んだ試験の一部がこのクラスにありません。ページを開き直してください。');
    }
    // A millisecond apart: the lists are ordered by it, and within one
    // transaction the database's own default is the same for every row.
    const now = Date.now();
    for (const [i, src] of exams.entries()) {
      const [values, ...rest] = await copyOf(tx, src, userId, { title: src.title, courseId: targetCourseId, asPractice: false });
      await insertExamRows(tx, { ...values, createdAt: new Date(now + i) }, ...rest);
    }
    return exams.length;
  });
}

async function copyOf(
  db: Db,
  src: Exam,
  userId: string,
  { title, courseId, asPractice }: { title: string; courseId: string | null; asPractice: boolean },
): Promise<ExamContent> {
  const tasks = await withChildren(db, await examTasks(db, src.id));
  const objectives = await examObjectives(db, src.id);
  return [
    {
      title,
      description: src.description,
      // Practice has no time limit or attempt cap.
      timeLimitMinutes: asPractice ? null : src.timeLimitMinutes,
      mode: asPractice ? 'PRACTICE' : src.mode,
      maxAttempts: asPractice ? null : src.maxAttempts,
      courseId,
      defaultLanguage: src.defaultLanguage,
      editorCompletion: src.editorCompletion,
      practiceDuringExam: src.practiceDuringExam,
      shuffleTasks: !asPractice && src.shuffleTasks,
      isTrial: !asPractice && src.isTrial,
      // Still held: the copy is meant to be checked first, too.
      scoresHeld: !asPractice && src.scoresHeld,
      status: 'DRAFT',
      createdById: userId,
    },
    objectives,
    // Copies start private, like every new task.
    tasks.map((t) => ({
      ...taskContent(t),
      isPublic: false,
      objectiveIndex: objectiveIndex(objectives, t.objectiveId),
    })),
  ];
}
