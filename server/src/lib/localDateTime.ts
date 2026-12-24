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

/** 0:00 of `YYYY-MM-DD` in the configured time zone; null for no such date. */
export function startOfLocalDay(day: string): Date | null {
  const utc = /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T00:00:00Z`) : null;
  if (!utc || Number.isNaN(utc.getTime()) || utc.toISOString().slice(0, 10) !== day) return null;
  // The zone's offset at that time, twice: the first guess may be on the other
  // side of a daylight-saving change.
  let at = utc.getTime();
  for (let i = 0; i < 2; i++) at = utc.getTime() - (Date.parse(`${formatLocalDateTime(new Date(at)).replace(' ', 'T')}Z`) - at);
  return new Date(at);
}
