import { NO_VALUE } from '../../lib/noValue';
export { formatDateTime, formatDateTimeSeconds } from '../../lib/datetime';

// Formatting shared by ExamResultsPage and its rows.

export function formatDuration(seconds: number | null): string {
  if (seconds === null) return NO_VALUE;
  const hours = Math.floor(seconds / 3600);
  const minutes = String(Math.floor((seconds % 3600) / 60)).padStart(2, '0');
  const secs = String(seconds % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${minutes}:${secs}` : `${minutes}:${secs}`;
}
