import { sql } from './db.ts';
import type { Course, ExamMode, User } from './dbTypes.ts';
import { recordAudit } from './auditLog.ts';
import { getExamResults } from './examResults.ts';
import { HttpError, notFound } from './http.ts';
import { getPracticeStats } from './practiceStats.ts';
import type * as Api from '../../../shared/apiTypes.js';

// TA: a student account a teacher puts on a course (course_assistants) to help
// in class. It sees who is taking an exam and who has solved what in a
// practice set — never scores, codes, solutions, test cases, passwords or
// 操作の記録 — and changes nothing. Whatever a TA reads is picked field by
// field here; no teacher route is opened to them.

// The courses `userId` assists now. Someone enrolled in the course is a
// student of it first and sees nothing of their classmates.
const assistedCourses = (userId: string) => sql`
  SELECT c.id FROM course_assistants a JOIN courses c ON c.id = a."courseId" JOIN users u ON u.id = a."userId"
  WHERE a."userId" = ${userId} AND c."archivedAt" IS NULL AND u.role = 'STUDENT'
    AND NOT EXISTS (SELECT 1 FROM enrollments e WHERE e."courseId" = c.id AND e."userId" = a."userId")`;

export async function isAssistant(userId: string): Promise<boolean> {
  return (await assistedCourses(userId)).length > 0;
}

export async function listAssistedCourses(userId: string): Promise<Api.AssistedCourse<Date>[]> {
  const courses = await sql<{ id: string; name: string; term: string | null }[]>`
    SELECT id, name, term FROM courses WHERE id IN (${assistedCourses(userId)}) ORDER BY "createdAt" DESC, id`;
  if (courses.length === 0) return [];
  const exams = await sql<(Api.AssistedCourse<Date>['exams'][number] & { courseId: string })[]>`
    SELECT id, "courseId", title, mode, "opensAt", "closesAt", "dueAt" FROM exams
    WHERE "courseId" IN ${sql(courses.map((c) => c.id))} AND status = 'PUBLISHED'
    ORDER BY COALESCE("opensAt", "createdAt") DESC, id`;
  return courses.map((c) => ({
    ...c,
    exams: exams.filter((e) => e.courseId === c.id).map(({ courseId: _courseId, ...e }) => e),
  }));
}

/** 404 whatever the reason: a student learns nothing about other exams. */
async function assistedExam(examId: string, userId: string): Promise<ExamMode> {
  const [exam] = await sql<{ mode: ExamMode }[]>`
    SELECT mode FROM exams
    WHERE id = ${examId} AND status = 'PUBLISHED' AND "courseId" IN (${assistedCourses(userId)})`;
  if (!exam) throw notFound('試験・演習が見つかりません。');
  return exam.mode;
}

export async function assistantView(examId: string, userId: string): Promise<Api.AssistantView<Date>> {
  if ((await assistedExam(examId, userId)) === 'EXAM') {
    const results = await getExamResults(examId);
    if (!results) throw notFound('試験・演習が見つかりません。');
    return {
      mode: 'EXAM',
      title: results.exam.title,
      taskCount: results.tasks.length,
      students: results.students
        .filter((s) => s.enrolled)
        .map(({ studentNumber, displayName, state, inProgress, lastSubmittedAt }) => ({
          studentNumber,
          displayName,
          state,
          startedAt: inProgress?.startedAt ?? null,
          deadline: inProgress?.deadline ?? null,
          submittedAt: lastSubmittedAt,
        })),
    };
  }
  const result = await getPracticeStats(examId);
  if (!result.ok) throw notFound('試験・演習が見つかりません。');
  const { exam, tasks, students } = result.stats;
  return {
    mode: 'PRACTICE',
    title: exam.title,
    tasks: tasks.map((t) => ({ id: t.id, title: t.title, order: t.order })),
    students: students
      .filter((s) => s.enrolled)
      .map((s) => ({
        studentNumber: s.studentNumber,
        displayName: s.displayName,
        lastSubmittedAt: s.lastSubmittedAt,
        tasks: s.tasks.map((c) => ({ taskId: c.taskId, solved: c.solved, submissionCount: c.submissionCount })),
      })),
  };
}

export function courseAssistants(courseId: string) {
  return sql<Pick<User, 'id' | 'studentNumber' | 'displayName'>[]>`
    SELECT u.id, u."studentNumber", u."displayName" FROM course_assistants a JOIN users u ON u.id = a."userId"
    WHERE a."courseId" = ${courseId} ORDER BY u."studentNumber"`;
}

export async function addAssistant(teacher: User, courseId: string, user: User): Promise<void> {
  if (user.role !== 'STUDENT') throw new HttpError(400, '教員のアカウントは、TA にしなくてもすべてのクラスを見られます。');
  if (user.disabledAt) throw new HttpError(400, 'このアカウントは無効になっています。');
  await sql.begin(async (tx) => {
    const [course] = await tx<Course[]>`SELECT * FROM courses WHERE id = ${courseId} FOR SHARE`;
    if (!course) throw notFound('クラスが見つかりません。');
    const [enrolled] = await tx`
      SELECT 1 FROM enrollments WHERE "courseId" = ${courseId} AND "userId" = ${user.id}`;
    if (enrolled) throw new HttpError(409, 'このクラスの受講者は、同じクラスの TA になれません。');
    const added = await tx`
      INSERT INTO course_assistants ("courseId", "userId") VALUES (${courseId}, ${user.id}) ON CONFLICT DO NOTHING`;
    if (added.count > 0) {
      await recordAudit(tx, teacher, { action: 'COURSE_ASSISTANT', userId: user.id, detail: `「${course.name}」に追加` });
    }
  });
}

export async function removeAssistant(teacher: User, courseId: string, userId: string): Promise<void> {
  await sql.begin(async (tx) => {
    const removed = await tx`
      DELETE FROM course_assistants WHERE "courseId" = ${courseId} AND "userId" = ${userId}`;
    if (removed.count === 0) return;
    const [course] = await tx<Course[]>`SELECT * FROM courses WHERE id = ${courseId}`;
    await recordAudit(tx, teacher, { action: 'COURSE_ASSISTANT', userId, detail: `「${course?.name ?? ''}」から外す` });
  });
}
