import type { ExamSettings } from '../types/exam';
import type { CourseSummary } from '../types/course';
import type { FileExam } from '../api/exams';

// The import page's decisions: what each exam of a file starts with, what a
// change to all of them does, and what to warn about.

type Course = Pick<CourseSummary, 'id' | 'name' | 'term' | 'archivedAt'>;

const DATE_FIELDS = ['opensAt', 'closesAt', 'dueAt'] as const;

/** The class of that name here; one of the same term first, none when it's unclear. */
export function matchCourse(course: FileExam['course'], courses: readonly Course[]): string | null {
  if (!course) return null;
  const named = courses.filter((c) => !c.archivedAt && c.name === course.name);
  const sameTerm = named.filter((c) => (c.term ?? '') === (course.term ?? ''));
  const found = sameTerm.length > 0 ? sameTerm : named;
  return found.length === 1 ? found[0]!.id : null;
}

/**
 * The file's settings, except that nothing reaches a student by itself:
 * private, and no results or solutions released.
 */
export function initialSettings(exam: FileExam, courses: readonly Course[]): ExamSettings {
  return {
    ...exam.settings,
    courseId: matchCourse(exam.course, courses),
    status: 'DRAFT',
    resultsReleased: false,
    solutionsReleased: false,
  };
}

/** The dates that mean something for its mode (a former mode's may be left over). */
function datesOf(s: ExamSettings): string[] {
  return [s.opensAt, s.mode === 'EXAM' ? s.closesAt : s.dueAt].filter((d) => d !== null);
}

/** The earliest date of all; null when there is none. */
export function firstDate(all: readonly ExamSettings[]): string | null {
  const times = all.flatMap(datesOf).map((d) => Date.parse(d));
  return times.length > 0 ? new Date(Math.min(...times)).toISOString() : null;
}

/** Whole days from `from`'s day to `day` (`YYYY-MM-DD`), in local time; null for no such day. */
export function daysUntil(from: string, day: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return null;
  const start = new Date(from);
  // In UTC, where every day has 24 hours.
  const days = (Date.UTC(+match[1]!, +match[2]! - 1, +match[3]!) - Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())) / 86_400_000;
  return Number.isInteger(days) ? days : null;
}

/** Every date `days` later, at the same time of day. */
export function shiftDates(settings: ExamSettings, days: number): ExamSettings {
  const next = { ...settings };
  for (const field of DATE_FIELDS) {
    const iso = settings[field];
    if (!iso) continue;
    const date = new Date(iso);
    date.setDate(date.getDate() + days);
    next[field] = date.toISOString();
  }
  return next;
}

export function clearDates(settings: ExamSettings): ExamSettings {
  return { ...settings, opensAt: null, closesAt: null, dueAt: null };
}

/** What the teacher may not intend; none of it stops the import. */
export function settingsWarnings(s: ExamSettings, fileCourse: FileExam['course'], now: number): string[] {
  const warnings: string[] = [];
  const published = s.status === 'PUBLISHED';
  if (!s.courseId) {
    if (published) warnings.push('クラスの指定がないまま公開になっています。すべての生徒に公開されます。');
    else if (fileCourse) warnings.push(`ファイルのクラス「${fileCourse.name}」が見つからないため、クラスなしにしています。`);
  }
  const end = s.mode === 'EXAM' ? s.closesAt : s.dueAt;
  const endLabel = s.mode === 'EXAM' ? '受付終了日時' : '目安の期限';
  if (end && Date.parse(end) <= now) warnings.push(`${endLabel}が過ぎています。`);
  if (s.opensAt && end && Date.parse(s.opensAt) >= Date.parse(end)) warnings.push(`公開開始日時が${endLabel}より後になっています。`);
  return warnings;
}

/** As the server takes them: an empty text is none. */
export function settingsToSend(s: ExamSettings): ExamSettings {
  return { ...s, title: s.title.trim(), startCode: s.startCode?.trim() || null };
}
