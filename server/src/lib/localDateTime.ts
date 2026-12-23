import { config } from '../config.ts';

/** `2026-12-24 10:30:00` in the configured time zone — a form Excel reads as a date. */
export function formatLocalDateTime(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: config.displayTimeZone(),
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)!.value;
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`;
}
