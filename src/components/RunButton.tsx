import type { useCodeRun } from '../hooks/useCodeRun';

/** 実行, which turns into 停止 while the program runs. */
export function RunButton({
  label,
  run,
  onRun,
  disabled,
}: {
  label: string;
  run: Pick<ReturnType<typeof useCodeRun>, 'running' | 'canStop' | 'stop'>;
  onRun: () => void;
  disabled: boolean;
}) {
  if (run.canStop) {
    return (
      <button type="button" onClick={run.stop} className="btn btn--danger btn--outline btn--lg flex-1 text-sm px-3">
        ■ 停止
      </button>
    );
  }
  return (
    <button type="button" onClick={onRun} disabled={disabled} className="btn btn--primary btn--lg flex-1 text-sm px-3">
      {run.running ? '実行中...' : label}
    </button>
  );
}
