import { NO_VALUE } from './noValue.ts';

// Date/time helpers for the UI, in the viewer's local time zone.

const WEEKDAYS = '日月火水木金土';

// "2026/12/22 09:05": an ISO timestamp in lists and tooltips; `empty` when
// there is none.
export function formatDateTime(iso: string | null | undefined, empty = NO_VALUE): string {
  if (!iso) return empty;
  const d = new Date(iso);
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// "9:05": a moment of today.
export function formatTime(iso: string): string {
  const d = new Date(iso);
  return `${d.getHours()}:${pad(d.getMinutes())}`;
}

// …with the seconds, where the order of two submissions may matter (titles).
export function formatDateTimeSeconds(iso: string): string {
  return `${formatDateTime(iso)}:${pad(new Date(iso).getSeconds())}`;
}

// "12/22（火）9:05": a time to remember (an opening, a deadline), with the
// weekday, and the year only when it isn't this one.
export function formatDayTime(date: string | Date, now: number = Date.now()): string {
  const d = new Date(date);
  const year = d.getFullYear() === new Date(now).getFullYear() ? '' : `${d.getFullYear()}/`;
  return `${year}${d.getMonth() + 1}/${d.getDate()}（${WEEKDAYS[d.getDay()]}）${d.getHours()}:${pad(d.getMinutes())}`;
}

// <input type="datetime-local"> works in local time with the format
// `YYYY-MM-DDTHH:mm`.

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

// ISO string (or null) -> value for a datetime-local input (local time).
export function toDatetimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(
    d.getMinutes(),
  )}`;
}

// datetime-local input value -> ISO string, or null when empty.
export function datetimeLocalToIso(value: string): string | null {
  if (!value) return null;
  const d = new Date(value); // parsed as local time
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
