// The exam countdown shown while answering and on the review page.

export type TimeLevel = 'normal' | 'low' | 'critical' | 'up';

export function timeLevel(remainingMs: number): TimeLevel {
  if (remainingMs <= 0) return 'up';
  if (remainingMs < 60_000) return 'critical';
  if (remainingMs < 5 * 60_000) return 'low';
  return 'normal';
}

/** `mm:ss`, or `h:mm:ss` from an hour on. */
export function formatCountdown(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, '0');
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${minutes}:${seconds}` : `${minutes}:${seconds}`;
}
