import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatDayTime } from './datetime.ts';
import {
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
