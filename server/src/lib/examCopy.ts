import { sql } from './db.ts';
import type { Exam, ExamObjective } from './dbTypes.ts';
import { HttpError, notFound } from './http.ts';
import { objectiveIndex, type PortableExam, type PortableTask } from './taskPortable.ts';
import { examObjectives } from './examObjectives.ts';
import { examTasks, insertTask, taskContent, withChildren, type TaskContent } from './taskQueries.ts';

// Creating exams from other content: a portable `wasm-exam/v1` document
// (JSON import, 作問サポート samples) or an existing exam (duplicate).

// The teacher's exam-list row (GET /api/exams and the create-like responses).
export function examSummary(exam: Exam & { taskCount: number; courseName: string | null }) {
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
  };
}

// A portable task as new task content: always private.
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
    testCases: t.testCases,
    solutions: t.solutions,
  };
}

// A copied task: its 学習のねらい as a position in the copied list.
type CopiedTask = TaskContent & { objectiveIndex: number | null };

// Inserts an exam, its objectives and its tasks in one transaction; returns
// its list row.
async function insertExam(
  // A copy never carries the release flags (their DB default: off).
  values: Omit<Exam, 'id' | 'createdAt' | 'updatedAt' | 'opensAt' | 'closesAt' | 'resultsReleased' | 'solutionsReleased' | 'publishedAt' | 'isTrial'>,
  objectives: readonly Pick<ExamObjective, 'unit' | 'description'>[],
  tasks: CopiedTask[],
) {
  const exam = await sql.begin(async (tx) => {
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
  });
  const [course] = exam.courseId
    ? await sql<{ name: string }[]>`SELECT name FROM courses WHERE id = ${exam.courseId}`
    : [];
  return examSummary({ ...exam, taskCount: tasks.length, courseName: course?.name ?? null });
}

// Creates an exam from a validated `wasm-exam/v1` document — shared by the
// JSON import and the 作問サポート sample sets. Always DRAFT, with private
// tasks, no schedule and no course.
export async function createExamFromPortable(data: PortableExam, userId: string) {
  const { exam: meta, tasks } = data;
  return insertExam(
    {
      title: meta.title,
      description: meta.description,
      mode: meta.mode,
      timeLimitMinutes: meta.mode === 'PRACTICE' ? null : meta.timeLimitMinutes,
      maxAttempts: meta.mode === 'PRACTICE' ? null : meta.maxAttempts,
      defaultLanguage: meta.defaultLanguage,
      editorCompletion: meta.editorCompletion,
      courseId: null,
      status: 'DRAFT',
      createdById: userId,
    },
    data.objectives,
    tasks.map((t, i) => ({ ...portableTaskContent(t, i), objectiveIndex: t.objectiveIndex })),
  );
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
  const [tasks, objectives] = await Promise.all([
    withChildren(sql, await examTasks(sql, examId)),
    examObjectives(sql, examId),
  ]);

  return insertExam(
    {
      title: asPractice ? `${src.title}（演習）` : `${src.title}（コピー）`,
      description: src.description,
      // Practice has no time limit or attempt cap.
      timeLimitMinutes: asPractice ? null : src.timeLimitMinutes,
      mode: asPractice ? 'PRACTICE' : src.mode,
      maxAttempts: asPractice ? null : src.maxAttempts,
      courseId: src.courseId,
      defaultLanguage: src.defaultLanguage,
      editorCompletion: src.editorCompletion,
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
  );
}
