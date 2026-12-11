import { C_MEMORY_LIMIT_BYTES, RUN_TIME_LIMIT_MS } from '../../judge/runner/shared/limits.js';
import { LANGUAGE_LABEL } from '../lib/language';
import type { Language } from '../types/exam';

// One line above the statement: answer language, points, and the run-time
// limit per test case — the same fixed limits the browser preview and the
// judge both apply (judge/runner/shared/limits.js), so a student can tell
// what "TLE" is measured against. Java's limits are set per test case by
// the teacher and aren't sent to students, so none is shown for Java.
export function TaskLimits({ language, points }: { language: Language; points: number }) {
  const timeLimitMs = language === 'JAVA' ? null : RUN_TIME_LIMIT_MS[language];
  const items = [
    `言語: ${LANGUAGE_LABEL[language]}`,
    `配点: ${points}点`,
    ...(timeLimitMs !== null ? [`実行時間の上限: 1ケース ${timeLimitMs / 1000} 秒`] : []),
    ...(language === 'C' ? [`メモリの上限: ${C_MEMORY_LIMIT_BYTES / (1024 * 1024)} MB`] : []),
  ];
  return (
    <ul className="mb-3 flex flex-wrap gap-1.5 text-[11px]" aria-label="問題の条件">
      {items.map((item) => (
        <li key={item} className="rounded border border-mp-border bg-mp-bg px-1.5 py-0.5 text-mp-muted">
          {item}
        </li>
      ))}
    </ul>
  );
}
