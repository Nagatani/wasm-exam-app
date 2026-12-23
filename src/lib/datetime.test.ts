import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { datetimeLocalToIso, formatDateTime, formatDateTimeSeconds, formatDayTime, toDatetimeLocalValue } from './datetime.ts';

describe('datetime-local helpers', () => {
  it('round-trips through the local time zone', () => {
    const iso = new Date(2026, 8, 25, 9, 5).toISOString();
    const local = toDatetimeLocalValue(iso);
    assert.equal(local, '2026-09-25T09:05');
    assert.equal(datetimeLocalToIso(local), iso);
  });

  it('empty / invalid values map to "" / null', () => {
    assert.equal(toDatetimeLocalValue(null), '');
    assert.equal(toDatetimeLocalValue(undefined), '');
    assert.equal(toDatetimeLocalValue('not a date'), '');
    assert.equal(datetimeLocalToIso(''), null);
    assert.equal(datetimeLocalToIso('garbage'), null);
  });
});

describe('displayed dates', () => {
  const iso = new Date(2026, 11, 22, 9, 5, 7).toISOString();

  it('lists have no seconds, titles do', () => {
    assert.equal(formatDateTime(iso), '2026/12/22 09:05');
    assert.equal(formatDateTimeSeconds(iso), '2026/12/22 09:05:07');
    assert.equal(formatDateTime(null), '—');
    assert.equal(formatDateTime(null, ''), '');
  });

  it('a deadline has its weekday, and the year only when it differs', () => {
    assert.equal(formatDayTime(iso, new Date(2026, 0, 1).getTime()), '12/22（火）9:05');
    assert.equal(formatDayTime(iso, new Date(2027, 0, 1).getTime()), '2026/12/22（火）9:05');
  });
});
