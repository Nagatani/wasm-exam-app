import { describe, it } from 'node:test';
import { expect } from './expect.ts';
import {
  activityBatchSchema,
  appendEvents,
  countEvent,
  sumActivity,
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
    expect(c).toEqual({
      copyCount: 1,
      cutCount: 1,
      pageCopyCount: 1,
      internalPasteCount: 1,
      externalPasteCount: 2,
      externalPastedChars: 42,
      leaveCount: 1,
      leaveSeconds: 12,
    });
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

describe('sumActivity', () => {
  it('adds the tasks of an attempt', () => {
    const a = { ...zero(), leaveCount: 1, leaveSeconds: 5, droppedEvents: 0 };
    const b = { ...zero(), leaveCount: 2, leaveSeconds: 7, externalPasteCount: 1, droppedEvents: 3 };
    const s = sumActivity([a, b]);
    expect(s.leaveCount).toBe(3);
    expect(s.leaveSeconds).toBe(12);
    expect(s.externalPasteCount).toBe(1);
    expect(s.droppedEvents).toBe(3);
  });
});
