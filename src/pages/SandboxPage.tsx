import { useState } from 'react';
import { Link } from '../lib/router';
import { CodeEditor } from '../components/CodeEditor';
import { UserDrawer } from '../components/UserDrawer';
import { compileAndRunC, type RunCResult } from '../runner/cRunner';

const DEFAULT_SOURCE = `#include <stdio.h>

int main() {
    int a, b;
    if (scanf("%d %d", &a, &b) == 2) {
        printf("%d\\n", a + b);
    }
    return 0;
}
`;

export function SandboxPage() {
  const [source, setSource] = useState(DEFAULT_SOURCE);
  const [stdin, setStdin] = useState('5 10\n');
  const [status, setStatus] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [statusMessage, setStatusMessage] = useState('');
  const [result, setResult] = useState<RunCResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleRun() {
    setStatus('loading');
    setStatusMessage('Wasmer SDKを初期化し、clangパッケージを取得しています（初回は100MB程度のダウンロードが発生し、数十秒〜数分かかることがあります）...');
    setResult(null);
    setError(null);
    try {
      const runResult = await compileAndRunC(source, stdin);
      setResult(runResult);
      setStatus('done');
    } catch (err) {
      setError(err instanceof Error ? err.message : '実行に失敗しました。');
      setStatus('error');
    }
  }

  return (
    <div className="page">
      <div className="mb-4 flex items-center justify-between">
        <Link to="/teacher" className="link inline-block text-sm font-semibold">
          ← 教員ダッシュボードに戻る
        </Link>
        <UserDrawer />
      </div>

      <h1 className="page-title mb-2">
        C言語 コンパイル・実行サンドボックス（動作確認用）
      </h1>
      <p className="mb-4 text-sm text-muted">
        Monaco Editor + Wasmer SDK（clang/clang, WASIX）でブラウザ内のみでC言語をコンパイル・実行します。サーバーには一切送信されません。
      </p>

      <div className="mb-4 grid grid-cols-1 gap-4 md:grid-cols-2">
        <div>
          <p className="field-label">C言語ソースコード</p>
          <CodeEditor value={source} onChange={setSource} language="c" height={320} />
        </div>
        <div>
          <label htmlFor="sandbox-stdin" className="field-label">
            標準入力（stdin）
          </label>
          <textarea
            id="sandbox-stdin"
            className="input h-[320px] w-full font-mono text-sm"
            value={stdin}
            onChange={(e) => setStdin(e.target.value)}
          />
        </div>
      </div>

      <button
        onClick={handleRun}
        disabled={status === 'loading'}
        className="btn btn--primary btn--lg mb-4"
      >
        {status === 'loading' ? '実行中...' : '▶ コンパイル＆実行'}
      </button>

      {status === 'loading' && <p className="mb-4 text-sm text-muted">{statusMessage}</p>}
      {status === 'error' && <p className="mb-4 text-sm text-danger">{error}</p>}

      {result && (
        <div className="card">
          <p className="mb-2 font-bold">
            結果:{' '}
            {result.stage === 'success' ? (
              <span className="text-success">実行成功</span>
            ) : result.stage === 'compile_error' ? (
              <span className="text-danger">コンパイルエラー</span>
            ) : (
              <span className="text-danger">実行時エラー{result.exitCode === null ? '' : `（終了コード: ${result.exitCode}）`}</span>
            )}
          </p>

          {result.stage === 'compile_error' ? (
            <>
              <p className="mb-1 text-sm text-muted">コンパイラ出力:</p>
              <pre className="whitespace-pre-wrap rounded bg-base p-3 text-sm text-danger">
                {result.compileStderr}
              </pre>
            </>
          ) : (
            <>
              <p className="mb-1 text-sm text-muted">標準出力:</p>
              <pre className="mb-3 whitespace-pre-wrap rounded bg-base p-3 text-sm text-success">
                {result.stdout || '(なし)'}
              </pre>
              {result.stderr && (
                <>
                  <p className="mb-1 text-sm text-muted">標準エラー出力:</p>
                  <pre className="whitespace-pre-wrap rounded bg-base p-3 text-sm text-danger">
                    {result.stderr}
                  </pre>
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
