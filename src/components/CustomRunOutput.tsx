import type { CustomRunResult } from '../runner/clientRunner';
import type { Language } from '../types/exam';
import { ErrorHints } from './ErrorHints';
import { WrittenFileList } from './WrittenFileList';

// The result of one free-input run (runClientCustomInput): a compile error,
// or how the program ended, its time, stdout and stderr — with the beginner
// hints for an error. Shared by 自由入力で実行 and the 自由に試す page.

const STAGE_LABEL: Record<NonNullable<CustomRunResult['outcome']>['stage'], string> = {
  success: '正常終了',
  runtime_error: '実行時エラー',
  tle: '実行時間の上限を超えました',
  mle: 'メモリの上限を超えました',
};

const STAGE_COLOR: Record<NonNullable<CustomRunResult['outcome']>['stage'], string> = {
  success: 'text-success',
  runtime_error: 'text-caution',
  tle: 'text-warning',
  mle: 'text-warning',
};

export function CustomRunOutput({ language, result }: { language: Language; result: CustomRunResult }) {
  const outcome = result.outcome;
  return (
    <>
      {result.compileFailed && (
        <div>
          <p className="text-xs font-bold text-caution">⚠ コンパイルエラー</p>
          <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-surface p-2 text-xs text-danger">
            {result.compileStderr}
          </pre>
          <div className="mt-2">
            <ErrorHints language={language} message={result.compileStderr} />
          </div>
        </div>
      )}
      {outcome && (
        <div className="space-y-2">
          <p className="text-xs">
            <span className={`font-bold ${STAGE_COLOR[outcome.stage]}`}>{STAGE_LABEL[outcome.stage]}</span>
            {outcome.timeMs !== undefined && (
              <span className="ml-2 text-muted" title="実行時間（この端末での目安）">
                {outcome.timeMs}ms
              </span>
            )}
          </p>
          <div>
            <p className="text-xs font-semibold text-muted">標準出力</p>
            <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded bg-surface p-2 font-mono text-xs">
              {outcome.stdout === '' ? <span className="text-muted">(出力なし)</span> : outcome.stdout}
            </pre>
          </div>
          {outcome.stderr !== '' && (
            <div>
              <p className="text-xs font-semibold text-muted">エラー出力</p>
              <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-surface p-2 font-mono text-xs text-danger">
                {outcome.stderr}
              </pre>
              <div className="mt-2">
                <ErrorHints language={language} message={outcome.stderr} />
              </div>
            </div>
          )}
          {outcome.written && <WrittenFileList written={outcome.written} />}
        </div>
      )}
    </>
  );
}
