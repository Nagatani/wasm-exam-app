import type { ExamMode, ExamSummary } from '../types/exam';

// The type and class filters of the exam lists (試験・演習, エクスポート).

export type ModeFilter = 'ALL' | ExamMode;
export const ALL_COURSES = 'ALL';
/** Exams without a class. */
export const UNSCOPED = '__unscoped__';
/** The exams of archived classes, shown only when asked for. */
export const ARCHIVED = '__archived__';

type Listed = Pick<ExamSummary, 'mode' | 'courseId' | 'courseName' | 'courseArchived'>;

export function matchesExamFilter(e: Listed, mode: ModeFilter, course: string): boolean {
  if (mode !== 'ALL' && e.mode !== mode) return false;
  if (e.courseArchived !== (course === ARCHIVED)) return false;
  if (course === ALL_COURSES || course === ARCHIVED) return true;
  return e.courseId === (course === UNSCOPED ? null : course);
}

/** What the class filter offers for these exams. */
export function courseFilterOptions(exams: readonly Listed[]): { value: string; label: string }[] {
  const listed = exams.filter((e) => !e.courseArchived);
  const named = new Map(listed.flatMap((e) => (e.courseId && e.courseName ? [[e.courseId, e.courseName] as const] : [])));
  return [
    { value: ALL_COURSES, label: 'すべてのクラス' },
    ...[...named].map(([value, label]) => ({ value, label })),
    ...(listed.some((e) => !e.courseId) ? [{ value: UNSCOPED, label: '共通（クラス未設定）' }] : []),
    ...(listed.length < exams.length ? [{ value: ARCHIVED, label: 'アーカイブしたクラス' }] : []),
  ];
}
