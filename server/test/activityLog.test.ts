import { describe, it } from 'node:test';
import { expect } from './expect.ts';
import {
  activityBatchSchema,
  appendEvents,
  countEvent,
  countPastesAfterLeave,
  toStoredEvent,
} from '../src/lib/activityLog.ts';
import type { ActivityEvent } from '../src/lib/dbTypes.ts';

const zero = () => ({
  copyCount: 0,
  cutCount: 0,
  pageCopyCount: 0,
  internalPasteCount: 0,
  externalPasteCount: 0,
  externalPastedChars: 0,
  leaveCount: 0,
  leaveSeconds: 0,
  runCount: 0,
  failedRunCount: 0,
});

describe('activityBatchSchema', () => {
  it('accepts a batch of known events', () => {
    const r = activityBatchSchema.safeParse({
      events: [
        { type: 'PASTE_EXTERNAL', ago: 100, chars: 20 },
        { type: 'LEAVE', ago: 0, seconds: 30 },
      ],
    });
    expect(r.success).toBe(true);
  });

  it('refuses unknown types, negative times and oversized batches', () => {
    expect(activityBatchSchema.safeParse({ events: [{ type: 'PRINT', ago: 0 }] }).success).toBe(false);
    expect(activityBatchSchema.safeParse({ events: [{ type: 'COPY', ago: -1 }] }).success).toBe(false);
    const many = Array.from({ length: 101 }, () => ({ type: 'COPY', ago: 0 }));
    expect(activityBatchSchema.safeParse({ events: many }).success).toBe(false);
  });
});

describe('countEvent', () => {
  it('counts every kind, with pasted characters and seconds away', () => {
    const c = zero();
    countEvent(c, { type: 'COPY', ago: 0, chars: 3 });
    countEvent(c, { type: 'CUT', ago: 0 });
    countEvent(c, { type: 'PAGE_COPY', ago: 0 });
    countEvent(c, { type: 'PASTE_INTERNAL', ago: 0, chars: 5 });
    countEvent(c, { type: 'PASTE_EXTERNAL', ago: 0, chars: 40 });
    countEvent(c, { type: 'PASTE_EXTERNAL', ago: 0, chars: 2 });
    countEvent(c, { type: 'LEAVE', ago: 0, seconds: 12 });
    countEvent(c, { type: 'RUN', ago: 0, status: 'AC' });
    countEvent(c, { type: 'RUN', ago: 0, status: 'CE' });
    expect(c).toEqual({
      copyCount: 1,
      cutCount: 1,
      pageCopyCount: 1,
      internalPasteCount: 1,
      externalPasteCount: 2,
      externalPastedChars: 42,
      leaveCount: 1,
      leaveSeconds: 12,
      runCount: 2,
      failedRunCount: 1,
    });
  });
});

describe('countPastesAfterLeave', () => {
  const at = (seconds: number) => new Date(Date.UTC(2026, 11, 19, 10) + seconds * 1000).toISOString();
  const leave: ActivityEvent = { at: at(0), type: 'LEAVE', seconds: 40 };
  const paste = (seconds: number, chars = 100): ActivityEvent => ({ at: at(seconds), type: 'PASTE_EXTERNAL', chars });

  it('counts a paste of some length soon after coming back, in the same report or a later one', () => {
    expect(countPastesAfterLeave([leave], [paste(45)])).toBe(1);
    expect(countPastesAfterLeave([], [leave, paste(45), paste(50)])).toBe(2);
  });

  it('not a short one, a late one, one before coming back, or one copied in the page', () => {
    expect(countPastesAfterLeave([leave], [paste(45, 29), paste(101), paste(20)])).toBe(0);
    expect(countPastesAfterLeave([leave], [{ ...paste(45), type: 'PASTE_INTERNAL' }])).toBe(0);
    expect(countPastesAfterLeave([], [paste(45)])).toBe(0);
  });
});

describe('toStoredEvent', () => {
  it('dates the event on the server clock', () => {
    const now = new Date('2026-12-19T10:00:10.000Z');
    expect(toStoredEvent({ type: 'PASTE_EXTERNAL', ago: 10_000, chars: 8 }, now)).toEqual({
      at: '2026-12-19T10:00:00.000Z',
      type: 'PASTE_EXTERNAL',
      chars: 8,
    });
    expect(toStoredEvent({ type: 'LEAVE', ago: 0 }, now)).toEqual({
      at: '2026-12-19T10:00:10.000Z',
      type: 'LEAVE',
      seconds: 0,
    });
  });
});

describe('appendEvents', () => {
  const at = (s: number): ActivityEvent => ({ at: `2026-12-19T10:00:${String(s).padStart(2, '0')}.000Z`, type: 'COPY' });

  it('keeps the latest events in time order and counts the dropped ones', () => {
    const { events, dropped } = appendEvents([at(1), at(3)], [at(2), at(4)], 3);
    expect(events.map((e) => e.at.slice(17, 19))).toEqual(['02', '03', '04']);
    expect(dropped).toBe(1);
  });

  it('drops nothing under the cap', () => {
    expect(appendEvents([], [at(1)], 3).dropped).toBe(0);
  });
});
