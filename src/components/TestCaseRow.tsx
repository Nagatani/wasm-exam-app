import { useEffect, useId, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react';
import { NumberInput } from './NumberInput';
import { updateTestCase, deleteTestCase } from '../api/tasks';
import { ApiError } from '../api/client';
import { askEditConflict } from '../lib/editConflict';
import { changedFields } from '../lib/changedFields';
import { ConfirmDialog } from './ConfirmDialog';
import { MenuButton } from './MenuButton';
import { MoreIcon } from './layout/icons';
import type { TestCase } from '../types/exam';
import { FileListEditor } from './FileListEditor';
import { FILE_LANGUAGES_LABEL, sameFiles, type TaskFile } from '../../shared/taskFiles.js';
import { JAVA_MEMORY_LIMIT_MB, JAVA_TIME_LIMIT_MS } from '../../judge/runner/shared/limits.js';

export interface TestCaseRowHandle {
  // Persists this row if dirty and resolves with the updated TestCase, or
  // returns null if already clean. Rejects on API error so callers like
  // "すべて保存" (Promise.allSettled) can report partial failures.
  save: () => Promise<TestCase | null>;
}

export interface TestCaseDuplicatePayload {
  input: string;
  expectedOutput: string;
  isSample: boolean;
  timeLimitMs: number;
  memoryLimitMb: number;
  files: TaskFile[];
  expectedFiles: TaskFile[];
}

const fieldClass =
  'well w-full px-2 py-1 font-mono text-sm text-default';

// Java's per-test limit ranges, shared with the judge (which caps at the max).
const { min: TIME_LIMIT_MIN_MS, max: TIME_LIMIT_MAX_MS } = JAVA_TIME_LIMIT_MS;
const { min: MEMORY_LIMIT_MIN_MB, max: MEMORY_LIMIT_MAX_MB } = JAVA_MEMORY_LIMIT_MB;

function summarizeValue(value: string, maxLen = 40): string {
  const normalized = value.replace(/\r?\n/g, '↵');
  if (normalized === '') return '(空)';
  return normalized.length > maxLen ? `${normalized.slice(0, maxLen)}…` : normalized;
}

interface TestCaseRowProps {
  ref?: Ref<TestCaseRowHandle>;
  // What the server holds; for a new row (`onCreate`) an empty one.
  testCase: TestCase;
  // A row that exists only on this page: its first save creates it.
  onCreate?: (values: TestCaseDuplicatePayload) => Promise<TestCase>;
  // A new row's input to start with (境界値).
  initialInput?: string;
  onUpdated: (testCase: TestCase) => void;
  onDeleted: (id: string) => void;
  onDuplicate?: (payload: TestCaseDuplicatePayload) => Promise<void> | void;
  // Reports this row's own unsaved-changes state up to the parent, which
  // aggregates every independently-saved section (task form / each test case
  // row / solution editor) into one page-level "未保存の変更" summary — see
  // TaskEditorPage's dirtyTestCases.
  onDirtyChange?: (dirty: boolean) => void;
  // Only Java actually honours per-test time/memory limits on the judge —
  // C/JS/TS/Python use fixed limits equal to the browser's.
  showLimits: boolean;
  // Input / expected files: Java tasks. A row that has some always shows them.
  allowFiles: boolean;
  // "テストケース 3" — the row's heading.
  label: string;
  // The drag handle, drawn before the label, and the ▲▼ buttons, drawn
  // before the row's … menu.
  leading?: ReactNode;
  reorder?: ReactNode;
  // Start folded to a one-line summary (a task with many cases).
  defaultCollapsed?: boolean;
  // Just added on this page: move the focus to its input.
  focusOnMount?: boolean;
}

export function TestCaseRow({
  ref,
  testCase,
  onCreate,
  initialInput,
  onUpdated,
  onDeleted,
  onDuplicate,
  onDirtyChange,
  showLimits,
  allowFiles,
  label,
  leading,
  reorder,
  defaultCollapsed = false,
  focusOnMount = false,
}: TestCaseRowProps) {
  const idPrefix = useId();
  const [input, setInput] = useState(initialInput ?? testCase.input);
  const [expectedOutput, setExpectedOutput] = useState(testCase.expectedOutput);
  const [isSample, setIsSample] = useState(testCase.isSample);
  const [timeLimitMs, setTimeLimitMs] = useState(testCase.timeLimitMs);
  const [memoryLimitMb, setMemoryLimitMb] = useState(testCase.memoryLimitMb);
  const [files, setFiles] = useState(testCase.files);
  const [expectedFiles, setExpectedFiles] = useState(testCase.expectedFiles);
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [saving, setSaving] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // The saved row changed under this one (実際の出力を期待値にする, a change of
  // several at once, this row's own save): take over every field that isn't
  // being edited.
  const [base, setBase] = useState(testCase);
  if (base !== testCase) {
    setBase(testCase);
    if (input === base.input) setInput(testCase.input);
    if (expectedOutput === base.expectedOutput) setExpectedOutput(testCase.expectedOutput);
    if (isSample === base.isSample) setIsSample(testCase.isSample);
    if (timeLimitMs === base.timeLimitMs) setTimeLimitMs(testCase.timeLimitMs);
    if (memoryLimitMb === base.memoryLimitMb) setMemoryLimitMb(testCase.memoryLimitMb);
    if (sameFiles(files, base.files)) setFiles(testCase.files);
    if (sameFiles(expectedFiles, base.expectedFiles)) setExpectedFiles(testCase.expectedFiles);
  }

  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (focusOnMount) inputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const dirty =
    input !== testCase.input ||
    expectedOutput !== testCase.expectedOutput ||
    isSample !== testCase.isSample ||
    timeLimitMs !== testCase.timeLimitMs ||
    memoryLimitMb !== testCase.memoryLimitMb ||
    !sameFiles(files, testCase.files) ||
    !sameFiles(expectedFiles, testCase.expectedFiles);

  useEffect(() => {
    onDirtyChange?.(dirty);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty, testCase.id]);
  // Clear this row's dirty flag from the parent's aggregate when the row goes
  // away (e.g. deleted), not just when it becomes clean.
  useEffect(() => {
    return () => onDirtyChange?.(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // `saved`: what the server is taken to hold; `values`: what to save.
  async function saveRow(
    saved = testCase,
    values = { input, expectedOutput, isSample, timeLimitMs, memoryLimitMb, files, expectedFiles },
  ): Promise<TestCase | null> {
    if (saved === testCase && !dirty) return null;
    setSaving(true);
    setSaveError(null);
    try {
      if (onCreate) return await onCreate(values);
      const { testCase: updated } = await updateTestCase(
        testCase.id,
        changedFields(saved, values),
      );
      onUpdated(updated);
      return updated;
    } catch (err) {
      const answer = await askEditConflict(err, values);
      if (answer) {
        const kept = answer.choice === 'theirs' ? { ...values, ...(answer.current as Partial<typeof values>) } : values;
        setInput(kept.input);
        setExpectedOutput(kept.expectedOutput);
        setIsSample(kept.isSample);
        setTimeLimitMs(kept.timeLimitMs);
        setMemoryLimitMb(kept.memoryLimitMb);
        setFiles(kept.files);
        setExpectedFiles(kept.expectedFiles);
        return await saveRow({ ...saved, ...(answer.current as Partial<TestCase>) }, kept);
      }
      setSaveError(err instanceof ApiError ? err.message : '保存に失敗しました。');
      throw err;
    } finally {
      setSaving(false);
    }
  }

  useImperativeHandle(ref, () => ({
    save: () => saveRow(),
  }));

  function handleSave() {
    void saveRow().catch(() => {});
  }

  async function handleDuplicate() {
    if (!onDuplicate || duplicating) return;
    setDuplicating(true);
    setSaveError(null);
    try {
      await onDuplicate({
        input,
        expectedOutput,
        isSample,
        timeLimitMs,
        memoryLimitMb,
        files,
        expectedFiles,
      });
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : '複製に失敗しました。');
    } finally {
      setDuplicating(false);
    }
  }

  async function handleConfirmDelete() {
    setDeleteConfirmOpen(false);
    if (onCreate) {
      onDeleted(testCase.id);
      return;
    }
    try {
      await deleteTestCase(testCase.id);
      onDeleted(testCase.id);
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : '削除に失敗しました。');
    }
  }

  return (
    <div className="tc-row">
      <div className="tc-row__header">
        {leading}
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          aria-expanded={!collapsed}
          className="tc-row__toggle"
        >
          <span aria-hidden="true" className="tc-row__chevron">
            {collapsed ? '▶' : '▼'}
          </span>
          <span className="font-bold">{label}</span>
          <span className="sr-only">{collapsed ? '（展開する）' : '（折りたたむ）'}</span>
        </button>
        <span className={`badge ${isSample ? 'badge--accent' : 'badge--neutral'}`}>
          {isSample ? 'サンプル' : '非公開'}
        </span>
        {dirty ? (
          <span className="text-xs font-bold text-warning">● 未保存</span>
        ) : (
          onCreate && <span className="text-xs text-muted">入力すると保存できます</span>
        )}
        {collapsed ? (
          <span className="tc-row__summary">
            入力: {summarizeValue(input)} ／ 期待: {summarizeValue(expectedOutput)}
            {files.length + expectedFiles.length > 0 && ` ／ ファイル: ${[...files, ...expectedFiles].map((f) => f.name).join('、')}`}
          </span>
        ) : (
          <span className="flex-1" />
        )}
        {reorder}
        <MenuButton
          label={<MoreIcon />}
          ariaLabel={`${label}のその他の操作`}
          className="icon-btn icon-btn--boxed"
          items={[
            ...(onDuplicate
              ? [
                  {
                    label: duplicating ? '複製中...' : '複製',
                    disabled: duplicating,
                    onSelect: () => void handleDuplicate(),
                  },
                ]
              : []),
            {
              label: '削除',
              danger: true,
              disabled: saving,
              // Nothing saved is lost with an empty new row.
              onSelect: () => (onCreate && !dirty ? onDeleted(testCase.id) : setDeleteConfirmOpen(true)),
            },
          ]}
        />
      </div>

      {!collapsed && (
        <>
          <div className="mb-2 mt-2 grid grid-cols-1 gap-3 md:grid-cols-2">
            <div>
              <label htmlFor={`${idPrefix}-input`} className="field-label field-label--sm">
                入力（stdin）
              </label>
              <textarea
                id={`${idPrefix}-input`}
                ref={inputRef}
                rows={3}
                className={fieldClass}
                value={input}
                onChange={(e) => setInput(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor={`${idPrefix}-expected`} className="field-label field-label--sm">
                期待される出力（stdout）
              </label>
              <textarea
                id={`${idPrefix}-expected`}
                rows={3}
                className={fieldClass}
                value={expectedOutput}
                onChange={(e) => setExpectedOutput(e.target.value)}
              />
            </div>
          </div>
          {(allowFiles || files.length + expectedFiles.length > 0) && (
            <div className="mb-3 grid grid-cols-1 gap-3 md:grid-cols-2">
              <FileListEditor label="入力ファイル" files={files} onChange={setFiles} addLabel="+ 入力ファイルを追加" />
              <FileListEditor
                label="期待するファイル"
                files={expectedFiles}
                onChange={setExpectedFiles}
                addLabel="+ 期待するファイルを追加"
              />
              {!allowFiles && (
                <p className="text-xs text-danger md:col-span-2">
                  ファイルを使えるのは {FILE_LANGUAGES_LABEL} の問題だけです。この言語では採点できないため、削除してください。
                </p>
              )}
            </div>
          )}
          {showLimits && (
            <div className="mb-2 flex flex-wrap items-end gap-4">
              <div>
                <label htmlFor={`${idPrefix}-time`} className="field-label field-label--sm">
                  時間制限（ms、{TIME_LIMIT_MIN_MS}〜{TIME_LIMIT_MAX_MS}・Java のみ）
                </label>
                <NumberInput
                  id={`${idPrefix}-time`}
                  integer
                  min={TIME_LIMIT_MIN_MS}
                  max={TIME_LIMIT_MAX_MS}
                  className={`w-28 ${fieldClass}`}
                  value={timeLimitMs}
                  onValueChange={setTimeLimitMs}
                />
              </div>
              <div>
                <label htmlFor={`${idPrefix}-memory`} className="field-label field-label--sm">
                  メモリ制限（MB、{MEMORY_LIMIT_MIN_MB}〜{MEMORY_LIMIT_MAX_MB}・Java のみ）
                </label>
                <NumberInput
                  id={`${idPrefix}-memory`}
                  integer
                  min={MEMORY_LIMIT_MIN_MB}
                  max={MEMORY_LIMIT_MAX_MB}
                  className={`w-28 ${fieldClass}`}
                  value={memoryLimitMb}
                  onValueChange={setMemoryLimitMb}
                />
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-sm text-muted">
              <input
                type="checkbox"
                checked={isSample}
                onChange={(e) => setIsSample(e.target.checked)}
              />
              サンプルとして生徒に表示する
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSave}
                disabled={saving || !dirty}
                className="btn btn--quiet btn--sm text-sm font-normal"
              >
                {saving ? '保存中...' : 'このテストケースを保存'}
              </button>
            </div>
          </div>
        </>
      )}

      {saveError && (
        <p role="alert" className="mt-2 text-xs text-danger">
          {saveError}
        </p>
      )}

      <ConfirmDialog
        open={deleteConfirmOpen}
        title="テストケースを削除"
        message="このテストケースを削除します。この操作は取り消せません。よろしいですか？"
        confirmLabel="削除する"
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteConfirmOpen(false)}
      />
    </div>
  );
}
