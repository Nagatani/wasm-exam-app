import type { User } from '@prisma/client';
import { prisma } from './prisma.ts';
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
  const exam = await prisma.exam.findUnique({
    where: { id: examId },
    select: { createdById: true, editors: { select: { userId: true } } },
  });
  return exam ? accessFor(user, exam) : null;
}

// The ids of every exam `user` may edit, for list views. `null` = all.
export async function editableExamIds(user: ExamAccessUser): Promise<Set<string> | null> {
  if (user.isAdmin) return null;
  const rows = await prisma.exam.findMany({
    where: { OR: [{ createdById: user.id }, { editors: { some: { userId: user.id } } }] },
    select: { id: true },
  });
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
  const task = await prisma.task.findUnique({ where: { id: taskId }, select: { examId: true } });
  if (!task) throw notFound('問題が見つかりません。');
  await assertCanEditExam(user, task.examId);
  return task.examId;
}

export async function assertCanEditTestCase(user: ExamAccessUser, testCaseId: string): Promise<void> {
  const testCase = await prisma.testCase.findUnique({
    where: { id: testCaseId },
    select: { task: { select: { examId: true } } },
  });
  if (!testCase) throw notFound('テストケースが見つかりません。');
  await assertCanEditExam(user, testCase.task.examId);
}
