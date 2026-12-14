import type { User } from './dbTypes.ts';
import { sql } from './db.ts';
import { HttpError, notFound } from './http.ts';

// Who may change an exam (and its tasks, test cases, solutions and students'
// accommodations): its creator, the co-editors the creator adds
// (`exam_editors`), and administrators (`users.isAdmin`). Every other teacher
// can view it — read routes stay open to all teachers — but not change it.
// Creating something new (a new exam, an import, a duplicate into one's own
// exam) needs no access to an existing exam.

export type ExamAccessUser = Pick<User, 'id' | 'isAdmin'>;

export const READ_ONLY_MESSAGE =
  'この試験は閲覧のみです。編集できるのは、作成者・共同担当者・管理者です。';

const EXAM_NOT_FOUND = '試験が見つかりません。';

export interface ExamAccess {
  canEdit: boolean;
  // Adding / removing co-editors: the creator and administrators.
  canManageEditors: boolean;
}

export function accessFor(
  user: ExamAccessUser,
  exam: { createdById: string; editors: Array<{ userId: string }> },
): ExamAccess {
  const isCreator = exam.createdById === user.id;
  return {
    canEdit: user.isAdmin || isCreator || exam.editors.some((e) => e.userId === user.id),
    canManageEditors: user.isAdmin || isCreator,
  };
}

export async function examAccess(user: ExamAccessUser, examId: string): Promise<ExamAccess | null> {
  const [exam] = await sql<{ createdById: string }[]>`SELECT "createdById" FROM exams WHERE id = ${examId}`;
  if (!exam) return null;
  const editors = await sql<{ userId: string }[]>`SELECT "userId" FROM exam_editors WHERE "examId" = ${examId}`;
  return accessFor(user, { createdById: exam.createdById, editors });
}

// The ids of every exam `user` may edit, for list views. `null` = all.
export async function editableExamIds(user: ExamAccessUser): Promise<Set<string> | null> {
  if (user.isAdmin) return null;
  const rows = await sql<{ id: string }[]>`
    SELECT id FROM exams WHERE "createdById" = ${user.id}
    UNION SELECT "examId" FROM exam_editors WHERE "userId" = ${user.id}`;
  return new Set(rows.map((r) => r.id));
}

// 404 for a missing exam, 403 for a teacher who may only view it.
export async function assertCanEditExam(user: ExamAccessUser, examId: string): Promise<void> {
  const access = await examAccess(user, examId);
  if (!access) throw notFound(EXAM_NOT_FOUND);
  if (!access.canEdit) throw new HttpError(403, READ_ONLY_MESSAGE);
}

export async function assertCanManageEditors(user: ExamAccessUser, examId: string): Promise<void> {
  const access = await examAccess(user, examId);
  if (!access) throw notFound(EXAM_NOT_FOUND);
  if (!access.canManageEditors) {
    throw new HttpError(403, '共同担当者を変更できるのは、試験の作成者と管理者です。');
  }
}

// For task-level routes: the task's exam must be editable. Returns the
// exam id; 404 when the task doesn't exist.
export async function assertCanEditTask(user: ExamAccessUser, taskId: string): Promise<string> {
  const [task] = await sql<{ examId: string }[]>`SELECT "examId" FROM tasks WHERE id = ${taskId}`;
  if (!task) throw notFound('問題が見つかりません。');
  await assertCanEditExam(user, task.examId);
  return task.examId;
}

export async function assertCanEditTestCase(user: ExamAccessUser, testCaseId: string): Promise<void> {
  const [testCase] = await sql<{ examId: string }[]>`
    SELECT t."examId" FROM test_cases c JOIN tasks t ON t.id = c."taskId" WHERE c.id = ${testCaseId}`;
  if (!testCase) throw notFound('テストケースが見つかりません。');
  await assertCanEditExam(user, testCase.examId);
}
