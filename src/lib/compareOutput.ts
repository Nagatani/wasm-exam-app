import type { ComparisonMode } from '../../shared/judging.js';

// The output comparison itself is shared with the server (shared/judging.js):
// the teacher's "解答例でテストケースを検証" panels call the same function the
// server's judgeSubmission() does, so their 一致/不一致 can't disagree with
// grading. The server remains the sole authority for actual submissions.
export { compareOutput } from '../../shared/judging.js';
export type { ComparisonMode };

export const COMPARISON_MODE_LABEL: Record<ComparisonMode, string> = {
  EXACT: '完全一致（前後の空白のみ無視）',
  TRIM_TRAILING_WS: '行末の空白と末尾の空行を無視',
  IGNORE_BLANK_LINES: '空行をすべて無視（行末空白も無視）',
  FLOAT: '数値を許容誤差付きで比較（空白区切り）',
  IGNORE_CASE: '大文字・小文字を無視（行末空白も無視）',
};

// For lists.
export const COMPARISON_MODE_SHORT: Record<ComparisonMode, string> = {
  EXACT: '完全一致',
  TRIM_TRAILING_WS: '行末の空白を無視',
  IGNORE_BLANK_LINES: '空行を無視',
  FLOAT: '数値の誤差を許容',
  IGNORE_CASE: '大文字・小文字を無視',
};
