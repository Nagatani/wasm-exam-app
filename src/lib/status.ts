import type { OverallStatus } from '../../shared/judging.js';

// A non-color cue for each judge status, so verdicts aren't communicated by
// color alone (AC green / WA red would be indistinguishable to some viewers).
// Pair the glyph with the existing text label + color class at each call site.
const STATUS_GLYPH: Record<string, string> = {
  AC: '✓',
  WA: '✗',
  CE: '⚠\uFE0E',
  RE: '⚠\uFE0E',
  TLE: '⏱\uFE0E',
  MLE: '⚠\uFE0E',
};

export function statusGlyph(status: string | null | undefined): string {
  return status ? (STATUS_GLYPH[status] ?? '') : '';
}

// Text color of a judge status — overall or per test case (RE included);
// an unknown status reads as a failure, no status as nothing.
const STATUS_TEXT_COLOR: Record<string, string> = {
  AC: 'text-success',
  WA: 'text-danger',
  CE: 'text-caution',
  RE: 'text-caution',
  TLE: 'text-warning',
  MLE: 'text-warning',
};

export function statusTextColor(status: string | null | undefined): string {
  return status ? (STATUS_TEXT_COLOR[status] ?? 'text-danger') : '';
}

// What each code means, for students (the codes alone say nothing to a
// beginner; teachers' dense tables keep them).
const STATUS_NAME: Record<string, string> = {
  AC: '正解',
  WA: '不正解',
  CE: 'コンパイルエラー',
  RE: '実行時エラー',
  TLE: '実行時間超過',
  MLE: 'メモリ超過',
};

/** "不正解（WA）" */
export function statusName(status: string): string {
  return STATUS_NAME[status] ? `${STATUS_NAME[status]}（${status}）` : status;
}

/** "✗ 不正解（WA）": a status on the student pages. */
export function statusLabel(status: string): string {
  return `${statusGlyph(status)} ${statusName(status)}`.trim();
}

/** A whole run's verdict (RunStatus, the released result). */
export function verdictLabel(status: OverallStatus): string {
  return status === 'AC' ? '✓ 全テストケース正解（AC）' : statusLabel(status);
}

// The verdict banner after a 実行 / 提出 (RunStatus).
export const VERDICT_BANNER_COLOR: Record<OverallStatus, string> = {
  AC: 'bg-success text-on-accent',
  WA: 'bg-danger text-on-accent',
  CE: 'bg-caution text-on-accent',
  TLE: 'bg-warning text-on-accent',
  MLE: 'bg-warning text-on-accent',
};
