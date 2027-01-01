import { saveTextFile } from '../lib/saveTextFile';
import { useEffect, useRef, useState } from 'react';
import { TopBar } from '../components/layout/TopBar';
import { PageHeader } from '../components/layout/PageHeader';
import { CodeEditor } from '../components/CodeEditor';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { CustomRunOutput } from '../components/CustomRunOutput';
import { FileListEditor } from '../components/FileListEditor';
import { FileLoadButton } from '../components/FileLoadButton';
import { SegmentedControl } from '../components/SegmentedControl';
import { useAuth } from '../contexts/useAuth';
import { LANGUAGE_FILENAME, LANGUAGE_LABEL, LANGUAGE_TEMPLATE, MONACO_LANGUAGE } from '../lib/language';
import { FILE_LANGUAGES, MAX_TASK_FILES, taskFilesProblem, type TaskFile } from '../../shared/taskFiles.js';
import {
  PLAYGROUND_LANGUAGES,
  addFile,
  playgroundGeneration,
  readPlayground,
  writePlayground,
  type PlaygroundState,
} from '../lib/playground';
import {
  RunStoppedError,
  prewarmClientRunner,
  runClientCustomInput,
  type ClientProgress,
  type CustomRunResult,
} from '../runner/clientRunner';
import type { Language } from '../types/exam';
import { useScreenWakeLock } from '../hooks/useScreenWakeLock';
import { useLatestRef } from '../hooks/useLatestRef';
import { ErrorText } from '../components/ErrorText';
import { ApiError } from '../api/client';
import { checkPlayground } from '../api/student';
import { LoadErrorNotice } from '../components/LoadErrorNotice';

// 自由に試す: write any program in a browser-run language and run it with your
// own input — no task, no grading, nothing sent to the server. The work stays
// in this browser (lib/playground.ts) until logout.

const LANGUAGE_OPTIONS = PLAYGROUND_LANGUAGES.map((l) => [l, LANGUAGE_LABEL[l]] as const);
const DEFAULT_STATE: PlaygroundState = { language: 'PYTHON', codes: {}, input: '', files: [] };

const OPEN_EXAMPLE: Partial<Record<Language, string>> = {
  C: 'fopen("data.txt", "r")',
  JAVA: 'Path.of("data.txt")',
  PYTHON: 'open("data.txt")',
};

const CHECK_MS = 30_000;

// Closed while the student takes an exam (unless it allows this page), also
// when it was opened before the start. The work written so far stays stored.
export function PlaygroundPage() {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [checks, setChecks] = useState(0);

  useEffect(() => {
    let current = true;
    checkPlayground().then(
      () => {
        if (!current) return;
        setOpen(true);
        setMessage(null);
      },
      (err) => {
        if (!current) return;
        // Without an answer an open page stays as it is.
        if (err instanceof ApiError && err.status === 403) setOpen(false);
        setMessage(err instanceof ApiError ? err.message : '開けるかどうかを確認できませんでした。');
      },
    );
    return () => {
      current = false;
    };
  }, [checks]);
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === 'visible') setChecks((n) => n + 1);
    };
    const timer = window.setInterval(check, CHECK_MS);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  if (open) return <Playground />;
  return (
    <div className="page">
      <TopBar breadcrumbs={[{ label: 'ダッシュボード', to: '/' }, { label: '自由に試す' }]} />
      <main id="main-content" tabIndex={-1} className="outline-none">
        <PageHeader title="自由に試す" />
        {message ? (
          <LoadErrorNotice message={message} onRetry={() => setChecks((n) => n + 1)} />
        ) : (
          <p className="text-sm text-muted">読み込み中...</p>
        )}
      </main>
    </div>
  );
}

function Playground() {
  // A coding page: keep the screen from dimming while the student (or
  // teacher) is away from the keyboard — see src/lib/screenWakeLock.ts.
  useScreenWakeLock();
  const { profile } = useAuth();
  const userId = profile?.id ?? null;
  const [state, setState] = useState<PlaygroundState>(DEFAULT_STATE);
  // The account whose stored work `state` was loaded from; nothing is written
  // before that, or the default would overwrite it.
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  if (userId && loadedFor !== userId) {
    setLoadedFor(userId);
    setState(readPlayground(userId) ?? DEFAULT_STATE);
  }
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ClientProgress | null>(null);
  const [result, setResult] = useState<{ language: Language; result: CustomRunResult } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Code waiting for the OK to replace what the student wrote.
  const [replacement, setReplacement] = useState<{ code: string; from: 'file' | 'template' } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  const language = state.language;
  const withFiles = FILE_LANGUAGES.includes(language);
  const code = state.codes[language] ?? LANGUAGE_TEMPLATE[language];

  // Debounced, so typing doesn't write on every key; a write still waiting
  // is flushed when the page goes away (reload, close, navigation).
  const pendingRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!userId || loadedFor !== userId) return;
    const scheduledIn = playgroundGeneration();
    const write = () => {
      pendingRef.current = null;
      // Logged out since: the work was wiped on purpose.
      if (playgroundGeneration() !== scheduledIn) return;
      writePlayground(userId, state);
    };
    pendingRef.current = write;
    const timer = window.setTimeout(write, 500);
    return () => window.clearTimeout(timer);
  }, [userId, loadedFor, state]);
  useEffect(() => {
    const flush = () => pendingRef.current?.();
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  useEffect(() => {
    prewarmClientRunner(language);
  }, [language]);

  async function handleRun() {
    if (running) return;
    const files = withFiles ? state.files : [];
    const problem = taskFilesProblem(files);
    if (problem) {
      setResult(null);
      setError(`入力ファイル：${problem}`);
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setResult(null);
    setError(null);
    try {
      const result = await runClientCustomInput(language, code, state.input, setProgress, controller.signal, files);
      setResult({ language, result });
    } catch (err) {
      if (!(err instanceof RunStoppedError)) {
        setError(err instanceof Error ? err.message : '実行に失敗しました。');
      }
    } finally {
      setRunning(false);
      setProgress(null);
    }
  }
  const runRef = useLatestRef(() => void handleRun());

  function setFiles(files: TaskFile[]) {
    setState((s) => ({ ...s, files }));
  }

  function setCode(next: string) {
    setState((s) => ({ ...s, codes: { ...s.codes, [s.language]: next } }));
  }

  // Replaces the editor's code, asking first when that would lose something
  // the student wrote.
  function replaceCode(next: string, from: 'file' | 'template') {
    if (code.trim() === '' || code === LANGUAGE_TEMPLATE[language] || code === next) setCode(next);
    else setReplacement({ code: next, from });
  }

  return (
    <div className="page">
      <TopBar breadcrumbs={[{ label: 'ダッシュボード', to: '/' }, { label: '自由に試す' }]} />
      <main id="main-content" tabIndex={-1} className="outline-none">
        <PageHeader
          title="自由に試す"
          description="問題とは関係なく、好きなプログラムを書いて実行できます。採点・記録はされず、サーバーにも送られません。"
        />
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <SegmentedControl
            label="言語"
            options={LANGUAGE_OPTIONS}
            value={language}
            onChange={(l) => {
              setState((s) => ({ ...s, language: l }));
              setResult(null);
            }}
          />
          <span className="ml-auto flex flex-wrap items-center gap-2">
            <FileLoadButton
              label="ファイルを開く"
              accept=".py,.js,.ts,.c,.h,.java,.txt,text/plain"
              maxBytes={200_000}
              onLoaded={(text) => replaceCode(text, 'file')}
            />
            <button type="button" className="btn btn--sm" onClick={() => saveTextFile(LANGUAGE_FILENAME[language], code)}>
              ファイルに保存
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => replaceCode(LANGUAGE_TEMPLATE[language], 'template')}
              disabled={code === LANGUAGE_TEMPLATE[language]}
            >
              ひな形に戻す
            </button>
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <CodeEditor
              key={language}
              value={code}
              onChange={setCode}
              language={MONACO_LANGUAGE[language]}
              height={420}
              onCmdEnter={() => runRef.current()}
            />
            <p className="mt-1 text-xs text-muted">
              書いたコードはこのブラウザに残ります（ログアウトすると消えます。残したいときは「ファイルに保存」）。Java はブラウザ上の簡易実行です（試験・演習の採点は JDK 25 で行います）。
            </p>
          </div>
          <div className="space-y-3">
            <div>
              <label htmlFor="playground-input" className="field-label">
                標準入力
              </label>
              <textarea
                id="playground-input"
                rows={5}
                spellCheck={false}
                className="input w-full resize-y p-2 font-mono text-xs"
                placeholder={'例:\n3 5'}
                value={state.input}
                onChange={(e) => setState((s) => ({ ...s, input: e.target.value }))}
              />
            </div>
            {withFiles && (
              <div className="space-y-2">
                <FileListEditor label="入力ファイル" files={state.files} onChange={setFiles} addLabel="+ 入力ファイルを追加" />
                {state.files.length < MAX_TASK_FILES && (
                  <FileLoadButton
                    label="手元のファイルを入力ファイルにする"
                    accept=".txt,.csv,.tsv,.json,.xml,.md,.log,text/*"
                    maxBytes={64_000}
                    onLoaded={(text, name) => setFiles(addFile(state.files, name, text))}
                  />
                )}
                <p className="text-xs text-muted">
                  プログラムから <code>{OPEN_EXAMPLE[language]}</code> のように名前だけで読めます。実行するたびに、ここの内容から始まります。
                </p>
              </div>
            )}
            <button type="button" className="btn btn--primary btn--block" onClick={() => void handleRun()} disabled={running}>
              {running ? (progress?.phase === 'compiling' ? '準備・コンパイル中...' : '実行中...') : '▶ 実行（Ctrl / ⌘ + Enter）'}
            </button>
            {running && (
              <button
                type="button"
                className="btn btn--danger btn--outline btn--block"
                onClick={() => abortRef.current?.abort()}
              >
                ■ 停止
              </button>
            )}
            <div role="status" aria-live="polite" aria-label="実行結果" className="space-y-2">
              <ErrorText className="text-sm">{error}</ErrorText>
              {result && <CustomRunOutput language={result.language} result={result.result} />}
            </div>
          </div>
        </div>
      </main>
      <ConfirmDialog
        open={replacement !== null}
        title={replacement?.from === 'file' ? 'ファイルの内容に置き換える' : 'ひな形に戻す'}
        message="いまエディタにあるコードは消えます。残したいときは、先に「ファイルに保存」してください。"
        confirmLabel="置き換える"
        onConfirm={() => {
          if (replacement) setCode(replacement.code);
          setReplacement(null);
        }}
        onCancel={() => setReplacement(null)}
      />
    </div>
  );
}
