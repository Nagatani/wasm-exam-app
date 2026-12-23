import { prewarmClientRunner, type RunnerReadiness } from '../../runner/clientRunner';
import type { HeavyRuntime } from '../../lib/runtimeNeeds';
import type { Readiness } from '../../hooks/useStudentOverview';
import { loadMonaco } from '../../runner/monacoLoader';

const READINESS_LABEL: Record<RunnerReadiness, string> = {
  idle: '未取得',
  loading: '準備中...',
  ready: '準備完了',
  error: '取得に失敗',
};

const RUNTIME_ROW_LABEL: Record<HeavyRuntime, string> = {
  C: 'C（コンパイラ ~106MB）',
  PYTHON: 'Python（~10MB）',
};

// Shows (and offers to fetch) only the runtimes this student's exams and
// practice sets actually use; nothing at all when none are needed or once
// every needed one is ready (each exam row's start button already reflects
// readiness, so a "準備完了" card would only take space).
export function RuntimeReadinessCard({ ready, needed }: { ready: Readiness; needed: HeavyRuntime[] }) {
  const stateOf = (l: HeavyRuntime) => (l === 'C' ? ready.c : ready.python);
  const editorFailed = ready.editor === 'error';
  if (needed.every((l) => stateOf(l) === 'ready') && !editorFailed) return null;
  const row = (label: string, state: RunnerReadiness) => (
    <span className="flex items-center gap-1">
      <span
        aria-hidden="true"
        className={
          state === 'ready'
            ? 'text-success'
            : state === 'error'
              ? 'text-danger'
              : state === 'loading'
                ? 'text-accent'
                : 'text-muted'
        }
      >
        {state === 'ready' ? '✓' : state === 'loading' ? '…' : state === 'error' ? '✗' : '·'}
      </span>
      {label}: {READINESS_LABEL[state]}
    </span>
  );

  return (
    <section className="card card--compact mb-6 text-sm">
      <div className="mb-1 flex flex-wrap items-center gap-x-4 gap-y-1">
        <h2 className="font-bold text-muted">実行環境の準備状況</h2>
        <div role="status" aria-live="polite" className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {needed.map((l) => (
            <span key={l}>{row(RUNTIME_ROW_LABEL[l], stateOf(l))}</span>
          ))}
          {editorFailed && row('コードのエディタ', 'error')}
        </div>
        <button
          type="button"
          onClick={() => {
            needed.forEach((l) => prewarmClientRunner(l));
            if (editorFailed) loadMonaco().catch(() => {});
          }}
          className="btn btn--sunken btn--xs text-xs"
        >
          今すぐ準備する
        </button>
      </div>
      {editorFailed && (
        <p className="text-xs text-caution">
          エディタを取得できませんでした。このまま受験しても、簡易入力欄で入力・実行・提出できます。
        </p>
      )}
      {needed.length > 0 && <p className="text-xs text-muted">
        C / Python の問題は初回にランタイムのダウンロードが必要です（以降はブラウザにキャッシュ）。
        準備が終わるとこの表示は消えます。受験前に済ませておくと、最初の「実行」で待たされません。
      </p>}
    </section>
  );
}
