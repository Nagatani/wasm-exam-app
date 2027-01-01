import { withFiles } from '../../../shared/taskFiles.js';
import { useEffect, useRef, useState } from 'react';
import type { TestCase } from '../../types/exam';
import { FileLoadButton } from '../FileLoadButton';
import { SegmentedControl } from '../SegmentedControl';
import {
  exportCasesToCsv,
  exportCasesToJson,
  formatOfFile,
  guessFormat,
  parseBulkCases,
  parseCsvTsvCases,
  parseJsonCases,
  type BulkFormat,
  type BulkTestCase,
} from '../../lib/bulkTestCases';
import { CaseModeChoice, type CaseMode } from './CaseModeChoice';
import { codeClass } from './styles';
import { saveBlob } from '../../api/client';

// TaskEditorPage's 一括追加: paste / load test cases (standard, CSV/TSV, JSON),
// preview, add; export the current ones.
const FORMAT_LABEL: Record<BulkFormat, string> = { standard: '標準書式', csv: 'CSV・TSV', json: 'JSON' };

function downloadTextFile(filename: string, content: string, mimeType: string) {
  saveBlob(new Blob([content], { type: mimeType }), filename);
}

export function BulkTestCasePanel({
  busy,
  error,
  existingCases,
  taskTitle,
  withLimits,
  insertSnippet,
  onImport,
}: {
  busy: boolean;
  error: string | null;
  existingCases: TestCase[];
  taskTitle: string;
  // A Java task: its time / memory limits are exported and read back.
  withLimits: boolean;
  insertSnippet?: { seq: number; text: string } | null;
  onImport: (cases: BulkTestCase[], mode: CaseMode) => void;
}) {
  const [format, setFormat] = useState<BulkFormat>('standard');
  const [text, setText] = useState('');
  const [mode, setMode] = useState<CaseMode>('append');
  const lastSnippetSeqRef = useRef(0);

  useEffect(() => {
    if (!insertSnippet || insertSnippet.seq === lastSnippetSeqRef.current) return;
    lastSnippetSeqRef.current = insertSnippet.seq;
    setFormat('standard');
    setText((prev) =>
      prev.trim() === '' ? insertSnippet.text : `${prev.trimEnd()}\n===\n${insertSnippet.text}`,
    );
  }, [insertSnippet]);

  const placeholderByFormat: Record<BulkFormat, string> = {
    standard: `3\n---\n6\n===\n@sample\n10\n---\n20`,
    csv: `input,expectedOutput,isSample\n1 2,3,true\n10 20,30,false`,
    json: `[\n  { "input": "1 2", "expectedOutput": "3", "isSample": true },\n  { "input": "10 20", "expectedOutput": "30", "isSample": false }\n]`,
  };
  const inputOnlyExample = `@sample\n3\n===\n10\n===\n0`;

  let parsedCases: BulkTestCase[] = [];
  let parseError: string | null = null;
  if (text.trim() !== '') {
    try {
      if (format === 'standard') parsedCases = parseBulkCases(text);
      else if (format === 'csv') parsedCases = parseCsvTsvCases(text);
      else parsedCases = parseJsonCases(text);
    } catch (err) {
      parseError = err instanceof Error ? err.message : '書式を解析できませんでした。';
    }
  }
  // The standard format reads anything as test cases, also a pasted JSON.
  const guessed = format === 'standard' ? guessFormat(text) : 'standard';
  const sampleCount = parsedCases.filter((c) => c.isSample).length;
  const someFiles = existingCases.some((c) => c.files.length + c.expectedFiles.length > 0);
  const previewRows = parsedCases.slice(0, 5);
  const safeBaseName = (taskTitle.trim() || 'test-cases').replace(/[\\/:*?"<>|]/g, '_');

  function handleExportJson() {
    const content = exportCasesToJson(existingCases, withLimits);
    downloadTextFile(`${safeBaseName}-testcases.json`, content, 'application/json;charset=utf-8');
  }

  function handleExportCsv() {
    // Prepend UTF-8 BOM so Excel opens Japanese text without mojibake.
    const content = `\uFEFF${exportCasesToCsv(existingCases, withLimits)}`;
    downloadTextFile(`${safeBaseName}-testcases.csv`, content, 'text/csv;charset=utf-8');
  }

  return (
    <div className="card card--compact mb-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl
          label="一括追加の入力形式"
          options={[
            ['standard', FORMAT_LABEL.standard],
            ['csv', FORMAT_LABEL.csv],
            ['json', FORMAT_LABEL.json],
          ]}
          value={format}
          onChange={setFormat}
        />

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportJson}
            disabled={existingCases.length === 0}
            className="btn btn--sunken btn--sm px-2.5"
          >
            テストケースをエクスポート（JSON）
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={existingCases.length === 0}
            className="btn btn--sunken btn--sm px-2.5"
          >
            テストケースをエクスポート（CSV）
          </button>
        </div>
      </div>

      {someFiles && (
        <p className="mb-2 text-xs text-warning">
          CSV には、テストケースの入力ファイルと期待するファイルが入りません。JSON を使ってください。
        </p>
      )}

      {format === 'standard' ? (
        <>
          <p className="mb-1 text-xs text-muted">
            複数のテストケースをまとめて追加します。ケースの区切りは <code>===</code> だけの行、
            入力と期待される出力の区切りは <code>---</code> だけの行。ケースの1行目を{' '}
            <code>@sample</code> にするとサンプル扱いになります。
          </p>
          <p className="mb-2 text-xs text-muted">
            ヒント：<code>---</code> と期待される出力を省略して<strong>入力のみ</strong>を追加し、下の「解答例でテストケースを検証」→「期待値が空のケースのみ反映」で期待値を自動生成できます。
          </p>
        </>
      ) : format === 'csv' ? (
        <p className="mb-2 text-xs text-muted">
          スプレッドシートからの貼り付け（TSV）または CSV を読み込めます。列順は{' '}
          <code>input, expectedOutput, isSample</code>（ヘッダー行は任意）。複数行の値はダブルクォートで囲めます。
          {withLimits && 'ヘッダー行に timeLimitMs・memoryLimitMb の列があれば、時間・メモリの制限も読み込みます。'}
        </p>
      ) : (
        <p className="mb-2 text-xs text-muted">
          <code>{`[{ "input": "...", "expectedOutput": "...", "isSample": true }]`}</code> 形式の JSON
          配列（または <code>testCases</code> 配列を含むオブジェクト）を読み込めます。
          {withLimits &&
            'timeLimitMs・memoryLimitMb（時間・メモリの制限）と files・expectedFiles（入力ファイル・期待するファイル）があれば、それも読み込みます。'}
        </p>
      )}

      <div className="mb-2 flex flex-wrap items-center gap-2">
        <FileLoadButton
          accept=".txt,.csv,.tsv,.json,text/plain,text/csv,application/json"
          onLoaded={(loaded, fileName) => {
            setText(loaded);
            setFormat(formatOfFile(fileName, loaded));
          }}
        />
        {format === 'standard' && (
          <button
            type="button"
            onClick={() => setText(inputOnlyExample)}
            className="btn btn--sunken btn--sm font-normal px-2.5"
          >
            入力のみの書式例を挿入
          </button>
        )}
      </div>
      <textarea
        rows={8}
        aria-label="一括追加するテストケースの内容"
        className={codeClass}
        placeholder={placeholderByFormat[format]}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />

      {guessed !== 'standard' && (
        <p role="status" className="callout callout--warning mt-1 flex flex-wrap items-center gap-2 px-2 py-1 text-xs">
          <span>内容は {FORMAT_LABEL[guessed]} のようです。標準書式のままだと、全体が入力として読み取られます。</span>
          <button type="button" className="btn btn--sm" onClick={() => setFormat(guessed)}>
            {FORMAT_LABEL[guessed]} として読み込む
          </button>
        </p>
      )}
      {parseError && (
        <p role="alert" className="mt-1 text-xs text-danger">
          {parseError}
        </p>
      )}

      {!parseError && text.trim() !== '' && (
        <div className="well mt-2 p-2.5 text-xs">
          <p className="mb-1.5 font-semibold text-default" role="status" aria-live="polite">
            {parsedCases.length}件を認識（うちサンプル {sampleCount}件）
          </p>
          {previewRows.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left font-mono text-xs">
                <caption className="sr-only">一括追加のプレビュー（先頭5件）</caption>
                <thead>
                  <tr className="border-b border-default text-muted">
                    <th scope="col" className="py-1 pr-2">#</th>
                    <th scope="col" className="py-1 pr-2">種別</th>
                    <th scope="col" className="py-1 pr-2">入力</th>
                    <th scope="col" className="py-1">期待される出力</th>
                  </tr>
                </thead>
                <tbody>
                  {previewRows.map((c, idx) => (
                    <tr key={idx} className="border-b border-faint align-top">
                      <td className="py-1 pr-2 text-muted">{idx + 1}</td>
                      <td className="py-1 pr-2 font-sans">
                        {c.isSample ? (
                          <span className="rounded bg-accent-tint px-1.5 py-0.5 text-accent">
                            サンプル
                          </span>
                        ) : (
                          <span className="rounded bg-surface px-1.5 py-0.5 text-muted">
                            非公開
                          </span>
                        )}
                      </td>
                      <td className="max-w-xs py-1 pr-2">
                        <pre className="whitespace-pre-wrap break-words">{withFiles(c.input, c.files) || '(空)'}</pre>
                      </td>
                      <td className="max-w-xs py-1">
                        <pre className="whitespace-pre-wrap break-words">
                          {withFiles(c.expectedOutput, c.expectedFiles) || '(空)'}
                        </pre>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {parsedCases.length > previewRows.length && (
                <p className="mt-1 text-muted">
                  …他 {parsedCases.length - previewRows.length}件
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="mt-1 text-sm text-danger">
          {error}
        </p>
      )}
      {existingCases.length > 0 && (
        <div className="mt-3">
          <CaseModeChoice existing={existingCases.length} value={mode} onChange={setMode} />
        </div>
      )}
      <button
        type="button"
        onClick={() => onImport(parsedCases, existingCases.length > 0 ? mode : 'append')}
        disabled={busy || Boolean(parseError) || parsedCases.length === 0}
        className="btn btn--primary mt-2"
      >
        {busy ? '追加中...' : `この内容${existingCases.length > 0 && mode === 'replace' ? 'に置き換え' : 'で追加'}（${parsedCases.length}件）`}
      </button>
    </div>
  );
}
