import { formatCountdown, timeLevel } from '../lib/countdown';

/** The attempt's remaining time in a header: plain, then framed under 5 minutes, then filled under 1. */
export function RemainingTime({ remainingMs }: { remainingMs: number }) {
  const level = timeLevel(remainingMs);
  return (
    <span
      className={`whitespace-nowrap rounded border px-2 py-1 text-base font-bold tabular-nums ${
        level === 'normal'
          ? 'border-transparent text-default'
          : level === 'low'
            ? 'border-danger text-danger'
            : 'border-danger bg-danger text-on-accent'
      }`}
    >
      {level !== 'normal' && <span aria-hidden="true">⚠ </span>}
      残り時間: {level === 'up' ? '00:00（時間切れ）' : formatCountdown(remainingMs)}
    </span>
  );
}
