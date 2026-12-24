import { test } from 'node:test';
import type { TeacherScheduledExam } from './examSchedule.ts';
import assert from 'node:assert/strict';
import { formatDayTime } from './datetime.ts';
import { dueLabel, inPeriod, opensSoon, periodLabel, sortPracticeByDue, teacherState,
  formatRemaining,
  nextRefreshDelay,
  scheduleLabel,
  sortExamsBySchedule,
  sortExamsForTrend,
  type ScheduledExam,
} from './examSchedule.ts';

const NOW = Date.parse('2026-12-18T00:00:00Z');
const at = (hours: number) => new Date(NOW + hours * 3_600_000).toISOString();
const exam = (over: Partial<ScheduledExam> & { id?: string } = {}) => ({
  opensAt: null,
  closesAt: null,
  notYetOpen: false,
  closed: false,
  hasInProgress: false,
  canStart: true,
  ...over,
});

test('formatRemaining rounds down to days, hours or minutes', () => {
  assert.equal(formatRemaining(3 * 86_400_000 + 5), '3日');
  assert.equal(formatRemaining(86_399_999), '23時間');
  assert.equal(formatRemaining(90_000), '1分');
  assert.equal(formatRemaining(30_000), '1分未満');
});

test('scheduleLabel counts down to the opening or the deadline', () => {
  assert.deepEqual(scheduleLabel(exam({ notYetOpen: true, canStart: false, opensAt: at(50) }), NOW), {
    text: `開始 ${formatDayTime(at(50), NOW)}（あと2日）`,
    tone: 'muted',
  });
  assert.deepEqual(scheduleLabel(exam({ closesAt: at(72) }), NOW), { text: `締切 ${formatDayTime(at(72), NOW)}（あと3日）`, tone: 'warning' });
  assert.deepEqual(scheduleLabel(exam({ closesAt: at(5) }), NOW), { text: `締切 ${formatDayTime(at(5), NOW)}（あと5時間）`, tone: 'danger' });
  assert.deepEqual(scheduleLabel(exam({ closesAt: at(5), canStart: false, hasInProgress: true }), NOW), {
    text: `締切 ${formatDayTime(at(5), NOW)}（あと5時間）`,
    tone: 'danger',
  });
});

test('scheduleLabel shows nothing when nothing is ahead', () => {
  assert.equal(scheduleLabel(exam(), NOW), null);
  assert.equal(scheduleLabel(exam({ closed: true, canStart: false, closesAt: at(-1) }), NOW), null);
  // Out of attempts: the deadline no longer matters to this student.
  assert.equal(scheduleLabel(exam({ canStart: false, closesAt: at(5) }), NOW), null);
});

test('sortExamsBySchedule: answering, then nearest deadline, then upcoming, then the rest', () => {
  const list = [
    { ...exam({ canStart: false }), id: 'done' },
    { ...exam({ notYetOpen: true, canStart: false, opensAt: at(48) }), id: 'opens-later' },
    { ...exam({ notYetOpen: true, canStart: false, opensAt: at(2) }), id: 'opens-soon' },
    { ...exam(), id: 'no-deadline' },
    { ...exam({ closesAt: at(72) }), id: 'due-3d' },
    { ...exam({ closesAt: at(5) }), id: 'due-5h' },
    { ...exam({ hasInProgress: true, canStart: false }), id: 'answering' },
  ];
  assert.deepEqual(
    sortExamsBySchedule(list).map((e) => e.id),
    ['answering', 'due-5h', 'due-3d', 'no-deadline', 'opens-soon', 'opens-later', 'done'],
  );
});

test('sortExamsForTrend: by submission, then the unscored ones by creation', () => {
  const list = [
    { id: 'unscored-new', latestSubmittedAt: null, createdAt: at(-1) },
    { id: 'taken-late', latestSubmittedAt: at(-2), createdAt: at(-100) },
    { id: 'unscored-old', latestSubmittedAt: null, createdAt: at(-50) },
    { id: 'taken-early', latestSubmittedAt: at(-20), createdAt: at(-10) },
  ];
  assert.deepEqual(
    sortExamsForTrend(list).map((e) => e.id),
    ['taken-early', 'taken-late', 'unscored-old', 'unscored-new'],
  );
});

test('nextRefreshDelay waits for the next opening or closing on the server clock', () => {
  const upcoming = exam({ opensAt: at(2), notYetOpen: true });
  const open = exam({ closesAt: at(1) });
  assert.equal(nextRefreshDelay([upcoming, open], NOW, 0), 3_600_000);
  // The device clock is 10 minutes ahead of the server's.
  assert.equal(nextRefreshDelay([open], NOW + 600_000, 600_000), 3_600_000);
  // Already past (the answer is a moment old): at once.
  assert.equal(nextRefreshDelay([open], NOW + 2 * 3_600_000, 0), 0);
  // Far away: checked again within hours; a setTimeout can't wait for weeks.
  assert.equal(nextRefreshDelay([exam({ closesAt: at(24 * 60) })], NOW, 0), 6 * 3_600_000);
  assert.equal(nextRefreshDelay([exam({ closesAt: at(-1), closed: true }), exam()], NOW, 0), null);
});

const taught = (over: Partial<TeacherScheduledExam> = {}): TeacherScheduledExam => ({
  mode: 'EXAM', status: 'PUBLISHED', opensAt: null, closesAt: null, dueAt: null, ...over,
});

test('teacherState tells an exam that has not opened from one that is over', () => {
  assert.equal(teacherState(taught({ status: 'DRAFT', opensAt: at(1) }), NOW), '非公開');
  assert.equal(teacherState(taught({ opensAt: at(1) }), NOW), '開始前');
  assert.equal(teacherState(taught({ opensAt: at(-1), closesAt: at(1) }), NOW), '受付中');
  assert.equal(teacherState(taught({ closesAt: at(-1) }), NOW), '受付終了');
  assert.equal(teacherState(taught(), NOW), '公開中');
  // A practice set never closes.
  assert.equal(teacherState(taught({ mode: 'PRACTICE', dueAt: at(-1) }), NOW), '公開中');
  assert.equal(teacherState(taught({ mode: 'PRACTICE', opensAt: at(1) }), NOW), '開始前');
});

test('inPeriod: what opens, runs or ends today / this week', () => {
  // Local midday of a Wednesday, so the days don't depend on the time zone.
  const now = new Date(2026, 11, 23, 12).getTime();
  const day = (n: number) => new Date(2026, 11, 23 + n, 12).toISOString();
  const ids = (period: 'today' | 'week') =>
    Object.entries({
      none: taught(),
      today: taught({ opensAt: day(0) }),
      running: taught({ opensAt: day(-20), closesAt: day(20) }),
      monday: taught({ closesAt: day(-2) }),
      sunday: taught({ mode: 'PRACTICE', dueAt: day(4) }),
      next: taught({ opensAt: day(5) }),
      lastSunday: taught({ closesAt: day(-3) }),
    }).filter(([, e]) => inPeriod(e, period, now)).map(([id]) => id);
  assert.deepEqual(ids('today'), ['today', 'running']);
  assert.deepEqual(ids('week'), ['today', 'running', 'monday', 'sunday']);
});

test('opensSoon: exams within a day, not ones already open', () => {
  assert.equal(opensSoon(taught({ opensAt: at(23) }), NOW), true);
  assert.equal(opensSoon(taught({ opensAt: at(25) }), NOW), false);
  assert.equal(opensSoon(taught({ opensAt: at(-1) }), NOW), false);
  assert.equal(opensSoon(taught(), NOW), false);
});

test('periodLabel names the end day only when it differs', () => {
  const [from, to] = [new Date(2026, 11, 22, 9).toISOString(), new Date(2026, 11, 22, 10, 30).toISOString()];
  const now = new Date(2026, 11, 1).getTime();
  assert.equal(periodLabel(taught({ opensAt: from, closesAt: to }), now), '12/22（火）9:00 〜 10:30');
  assert.equal(periodLabel(taught({ closesAt: to }), now), '〜 12/22（火）10:30');
  assert.equal(periodLabel(taught({ opensAt: from }), now), '12/22（火）9:00 〜');
  assert.equal(periodLabel(taught({ mode: 'PRACTICE', dueAt: to }), now), '目安の期限 12/22（火）10:30');
  assert.equal(periodLabel(taught(), now), null);
});

test('目安の期限: the nearest unfinished set first; past it, submits stay open', () => {
  const sets = [
    { id: 'none', dueAt: null, done: false },
    { id: 'late', dueAt: at(-5), done: false },
    { id: 'far', dueAt: at(90), done: false },
    { id: 'done', dueAt: at(1), done: true },
    { id: 'near', dueAt: at(5), done: false },
  ];
  assert.deepEqual(sortPracticeByDue(sets, (s) => s.done, NOW).map((s) => s.id), ['near', 'far', 'none', 'late', 'done']);
  assert.equal(dueLabel(null, false, NOW), null);
  assert.equal(dueLabel(at(5), false, NOW)?.tone, 'danger');
  assert.equal(dueLabel(at(72), false, NOW)?.tone, 'warning');
  assert.match(dueLabel(at(-5), false, NOW)!.text, /提出できます/);
  assert.equal(dueLabel(at(-5), true, NOW)?.tone, 'muted');
});
