import { afterEach, describe, it } from 'node:test';
import { startOfLocalDay } from '../src/lib/localDateTime.ts';
import { expect } from './expect.ts';

const saved = process.env.DISPLAY_TIME_ZONE;
afterEach(() => {
  if (saved === undefined) delete process.env.DISPLAY_TIME_ZONE;
  else process.env.DISPLAY_TIME_ZONE = saved;
});
const start = (zone: string, day: string) => {
  process.env.DISPLAY_TIME_ZONE = zone;
  return startOfLocalDay(day)?.toISOString() ?? null;
};

describe('startOfLocalDay', () => {
  it('is 0:00 in the configured time zone, whatever the server runs in', () => {
    expect(start('Asia/Tokyo', '2026-04-01')).toBe('2026-03-31T15:00:00.000Z');
    expect(start('UTC', '2026-04-01')).toBe('2026-04-01T00:00:00.000Z');
    // The day the clocks change, before and after.
    expect(start('America/New_York', '2026-03-08')).toBe('2026-03-08T05:00:00.000Z');
    expect(start('America/New_York', '2026-03-09')).toBe('2026-03-09T04:00:00.000Z');
  });

  it('refuses what is no date', () => {
    for (const day of ['', '2026-4-1', '2026-02-30', '2026-13-01', 'yesterday']) expect(start('Asia/Tokyo', day)).toBe(null);
  });
});
