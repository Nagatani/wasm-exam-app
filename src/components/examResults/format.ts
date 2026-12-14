import type { SubmissionOverallStatus } from '../../types/exam';

// Formatting shared by ExamResultsPage and its rows.

export const STATUS_COLOR: Record<SubmissionOverallStatus, string> = {
  AC: 'text-success',
  WA: 'text-danger',
  CE: 'text-caution',
  TLE: 'text-warning',
  MLE: 'text-warning',
};

// Per-test-case status includes RE (not a SubmissionStatus value).
export function statusColor(status: string): string {
  return status === 'RE' ? 'text-caution' : (STATUS_COLOR as Record<string, string>)[status] ?? 'text-danger';
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return '-';
  return new Date(iso).toLocaleString('ja-JP');
}

export function formatDuration(seconds: number | null): string {
  if (seconds === null) return '-';
  const hours = Math.floor(seconds / 3600);
  const minutes = String(Math.floor((seconds % 3600) / 60)).padStart(2, '0');
  const secs = String(seconds % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${minutes}:${secs}` : `${minutes}:${secs}`;
}
