import { sql } from './db.ts';
import type { Exam } from './dbTypes.ts';
import { HttpError, notFound } from './http.ts';
import type { PortableExam, PortableTask } from './taskPortable.ts';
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

// Inserts an exam and its tasks in one transaction; returns its list row.
async function insertExam(
  values: Omit<Exam, 'id' | 'createdAt' | 'updatedAt' | 'opensAt' | 'closesAt'>,
  tasks: TaskContent[],
) {
  const exam = await sql.begin(async (tx) => {
    const [created] = await tx<Exam[]>`INSERT INTO exams ${tx(values)} RETURNING *`;
    for (const task of tasks) await insertTask(tx, created!.id, task);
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
      courseId: null,
      status: 'DRAFT',
      createdById: userId,
    },
    tasks.map((t, i) => portableTaskContent(t, i)),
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
  const tasks = await withChildren(sql, await examTasks(sql, examId));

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
      status: 'DRAFT',
      createdById: userId,
    },
    // Copies start private, like every new task.
    tasks.map((t) => ({ ...taskContent(t), isPublic: false })),
  );
}
