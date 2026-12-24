// The student dashboard's exam schedule: a countdown next to each exam
// ("締切 12/22（火）9:00（あと5時間）") and the list's order (what needs
// doing soonest first). Pure, so it's unit-tested with a fixed `now`.

import { formatDayTime, formatTime } from './datetime.ts';

export interface ScheduledExam {
  opensAt: string | null;
  closesAt: string | null;
  notYetOpen: boolean;
  closed: boolean;
  hasInProgress: boolean;
  canStart: boolean;
}

export type ScheduleTone = 'muted' | 'warning' | 'danger';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// Within this, a deadline is shown as urgent.
const URGENT_MS = DAY;

// "3日" / "5時間" / "12分" (rounded down; under a minute = "1分未満").
export function formatRemaining(ms: number): string {
  if (ms >= DAY) return `${Math.floor(ms / DAY)}日`;
  if (ms >= HOUR) return `${Math.floor(ms / HOUR)}時間`;
  if (ms >= MINUTE) return `${Math.floor(ms / MINUTE)}分`;
  return '1分未満';
}

// The countdown for one exam, or null when there is nothing ahead of it
// (closed, no window, or nothing left to start).
export function scheduleLabel(exam: ScheduledExam, now: number): { text: string; tone: ScheduleTone } | null {
  if (exam.closed) return null;
  if (exam.notYetOpen && exam.opensAt) {
    return { text: `開始 ${formatDayTime(exam.opensAt, now)}（あと${formatRemaining(new Date(exam.opensAt).getTime() - now)}）`, tone: 'muted' };
  }
  // A deadline matters while the student can still start or is answering.
  if (exam.closesAt && (exam.canStart || exam.hasInProgress)) {
    const left = new Date(exam.closesAt).getTime() - now;
    if (left <= 0) return null;
    return { text: `締切 ${formatDayTime(exam.closesAt, now)}（あと${formatRemaining(left)}）`, tone: left <= URGENT_MS ? 'danger' : 'warning' };
  }
  return null;
}

// 0 = answering now, 1 = can start, 2 = opens later, 3 = nothing to do
// (closed or out of attempts).
function group(exam: ScheduledExam): number {
  if (exam.hasInProgress) return 0;
  if (exam.canStart) return 1;
  if (exam.notYetOpen) return 2;
  return 3;
}

function time(iso: string | null): number {
  return iso ? new Date(iso).getTime() : Number.POSITIVE_INFINITY;
}

// Answering now, then startable ones by nearest deadline (no deadline last),
// then upcoming ones by opening time, then the rest — each group otherwise
// in the server's order (Array.prototype.sort is stable).
export function sortExamsBySchedule<T extends ScheduledExam>(exams: readonly T[]): T[] {
  return [...exams].sort((a, b) => {
    const g = group(a) - group(b);
    if (g !== 0) return g;
    if (group(a) === 1) return time(a.closesAt) - time(b.closesAt);
    if (group(a) === 2) return time(a.opensAt) - time(b.opensAt);
    return 0;
  });
}

// When the exam list should be loaded again: the next time an exam opens or
// closes, as a delay from now (null = nothing ahead). `clockOffset` is device
// clock − server clock, so a device clock that is off doesn't matter. Capped,
// since setTimeout can't wait longer than about 24 days.
const MAX_REFRESH_DELAY_MS = 6 * HOUR;
export function nextRefreshDelay(
  exams: readonly Pick<ScheduledExam, 'opensAt' | 'closesAt' | 'notYetOpen' | 'closed'>[],
  now: number,
  clockOffset: number,
): number | null {
  const times = exams.flatMap((e) => [
    ...(e.notYetOpen && e.opensAt ? [time(e.opensAt)] : []),
    ...(!e.closed && e.closesAt ? [time(e.closesAt)] : []),
  ]);
  if (times.length === 0) return null;
  return Math.min(MAX_REFRESH_DELAY_MS, Math.max(0, Math.min(...times) + clockOffset - now));
}

// The score trend's order: exams with a score by when it was submitted, then
// the rest by creation (oldest first).
export function sortExamsForTrend<T extends { latestSubmittedAt: string | null; createdAt: string }>(
  exams: readonly T[],
): T[] {
  const key = (e: T) => [e.latestSubmittedAt === null ? 1 : 0, new Date(e.latestSubmittedAt ?? e.createdAt).getTime()];
  return [...exams].sort((a, b) => {
    const [ga, ta] = key(a);
    const [gb, tb] = key(b);
    return ga - gb || ta - tb;
  });
}

/** An exam or practice set as the teacher's list has it. */
export interface TeacherScheduledExam {
  mode: 'EXAM' | 'PRACTICE';
  status: 'DRAFT' | 'PUBLISHED';
  opensAt: string | null;
  closesAt: string | null;
  dueAt: string | null;
}

/** 開始前 / 受付中 / 受付終了; 公開中 for a published one without dates that say more. */
export function teacherState(exam: TeacherScheduledExam, now: number): '非公開' | '開始前' | '受付中' | '受付終了' | '公開中' {
  if (exam.status === 'DRAFT') return '非公開';
  if (exam.opensAt && time(exam.opensAt) > now) return '開始前';
  if (exam.mode === 'PRACTICE') return '公開中';
  if (exam.closesAt) return time(exam.closesAt) <= now ? '受付終了' : '受付中';
  return exam.opensAt ? '受付中' : '公開中';
}

/** "12/22（火）9:00 〜 10:30" (the end's day only when it differs); null without dates. */
export function periodLabel(exam: TeacherScheduledExam, now: number): string | null {
  const end = exam.mode === 'PRACTICE' ? exam.dueAt : exam.closesAt;
  const from = exam.opensAt && formatDayTime(exam.opensAt, now);
  if (exam.mode === 'PRACTICE') {
    return [from && `${from}から`, end && `目安の期限 ${formatDayTime(end, now)}`].filter(Boolean).join(' ・ ') || null;
  }
  if (!end) return from && `${from} 〜`;
  const sameDay = exam.opensAt && new Date(exam.opensAt).toDateString() === new Date(end).toDateString();
  return `${from ?? ''} 〜 ${sameDay ? formatTime(end) : formatDayTime(end, now)}`.trim();
}

export type SchedulePeriod = 'all' | 'today' | 'week';

/** Whether it opens, runs or ends today / this week (Monday to Sunday). One without dates never does. */
export function inPeriod(exam: TeacherScheduledExam, period: SchedulePeriod, now: number): boolean {
  if (period === 'all') return true;
  const end = exam.mode === 'PRACTICE' ? exam.dueAt : exam.closesAt;
  if (!exam.opensAt && !end) return false;
  const today = new Date(now);
  const day = (offset: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset).getTime();
  const monday = -((today.getDay() + 6) % 7);
  const [from, to] = period === 'today' ? [day(0), day(1)] : [day(monday), day(monday + 7)];
  return time(exam.opensAt ?? end) < to && time(end ?? exam.opensAt) >= from;
}

/** An exam that opens within 24 hours. */
export function opensSoon(exam: TeacherScheduledExam, now: number): boolean {
  const left = time(exam.opensAt) - now;
  return exam.mode === 'EXAM' && left > 0 && left <= DAY;
}

/** 目安の期限 of a practice set, for the student; null without one. */
export function dueLabel(dueAt: string | null, done: boolean, now: number): { text: string; tone: ScheduleTone } | null {
  if (!dueAt) return null;
  const left = time(dueAt) - now;
  const text = `目安の期限 ${formatDayTime(dueAt, now)}`;
  if (done) return { text, tone: 'muted' };
  if (left <= 0) return { text: `${text}（過ぎていますが、提出できます）`, tone: 'warning' };
  return { text: `${text}（あと${formatRemaining(left)}）`, tone: left <= URGENT_MS ? 'danger' : 'warning' };
}

/** Unfinished sets with a coming 目安の期限 first, the nearest on top; the rest in the server's order. */
export function sortPracticeByDue<T extends { dueAt: string | null }>(sets: readonly T[], isDone: (s: T) => boolean, now: number): T[] {
  const key = (s: T) => (s.dueAt && !isDone(s) && time(s.dueAt) > now ? time(s.dueAt) : Number.MAX_SAFE_INTEGER);
  return [...sets].sort((a, b) => key(a) - key(b));
}
