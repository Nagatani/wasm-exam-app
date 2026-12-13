import { useEffect, useImperativeHandle, useState, type Ref } from 'react';
import { upsertSolution } from '../../api/tasks';
import { ApiError } from '../../api/client';
import type { Language } from '../../types/exam';
import { LANGUAGE_LABEL, MONACO_LANGUAGE } from '../../lib/language';
import { CodeEditor } from '../CodeEditor';
import { ConfirmDialog } from '../ConfirmDialog';

// The reference-solution section of TaskEditorPage (saved on its own).
export interface SolutionEditorHandle {
  save: () => Promise<void>;
  getCode: () => string;
}

// The teacher-only reference solution for this task's language, with its own
// "解答例を保存" button — saved separately from the task metadata form. Also
// drives "解答例でテストケースを検証" (results are rendered by the parent).
export function SolutionEditor({
  ref,
  taskId,
  language,
  languageChangePending,
  starterCode,
  initialCode,
  initialSavedCode,
  canCheck,
  checking,
  dirtyTestCaseCount,
  onRunCheck,
  onDirtyChange,
  onSaved,
  onCmdS,
}: {
  ref?: Ref<SolutionEditorHandle>;
  taskId: string;
  // The task's saved language (the solution is saved under it).
  language: Language;
  // The basic-info form has an unsaved language change.
  languageChangePending?: boolean;
  starterCode: string;
  initialCode: string;
  // The actual last-persisted solution, when it differs from `initialCode`
  // (e.g. an AiAssistPanel apply seeds `initialCode` with a not-yet-saved
  // draft) — used only to seed `savedCode` below, so `dirty` starts `true`
  // instead of comparing the draft against itself. Defaults to `initialCode`
  // for the normal case (nothing to apply, both are the same saved value).
  initialSavedCode?: string;
  canCheck: boolean;
  checking: boolean;
  dirtyTestCaseCount: number;
  onRunCheck: (code: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onSaved?: (language: Language, code: string) => void;
  onCmdS?: () => void;
}) {
  const [code, setCode] = useState(initialCode);
  // Tracked separately from `initialCode` (a prop that only changes on a full
  // task reload) so dirty correctly clears right after a successful save,
  // not just after the page is reloaded.
  const [savedCode, setSavedCode] = useState(initialSavedCode ?? initialCode);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copyConfirmOpen, setCopyConfirmOpen] = useState(false);

  const dirty = code !== savedCode;

  useEffect(() => {
    onDirtyChange?.(dirty);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty]);
  useEffect(() => {
    return () => onDirtyChange?.(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function saveSolution() {
    if (!dirty) return;
    setSaving(true);
    setSaveError(null);
    try {
      await upsertSolution(taskId, language, code);
      setSavedCode(code);
      onSaved?.(language, code);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : '解答例の保存に失敗しました。');
      throw err;
    } finally {
      setSaving(false);
    }
  }

  useImperativeHandle(ref, () => ({
    save: saveSolution,
    getCode: () => code,
  }));

  function handleSave() {
    void saveSolution().catch(() => {});
  }

  function handleRequestCopyStarter() {
    if (starterCode.trim() === '') return;
    if (code.trim() !== '') {
      setCopyConfirmOpen(true);
    } else {
      setCode(starterCode);
    }
  }

  const trimmed = code.trim();

  return (
    <div className="mb-4 rounded-lg border border-mp-border bg-mp-surface p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-mp-muted">
          解答例コード（{LANGUAGE_LABEL[language]}） — 生徒には非公開
        </h3>
        <button
          type="button"
          onClick={handleRequestCopyStarter}
          disabled={starterCode.trim() === ''}
          title={
            starterCode.trim() === ''
              ? '初期テンプレートコードが空です'
              : '基本情報の初期テンプレートコードを解答例エディタへコピーします'
          }
          className="rounded border border-mp-border bg-mp-bg px-2.5 py-1 text-xs font-semibold hover:bg-mp-surface-hover disabled:opacity-50"
        >
          初期テンプレートをコピー
        </button>
      </div>
      {languageChangePending && (
        <p className="mb-2 rounded border border-mp-orange bg-mp-orange/10 px-2 py-1 text-xs text-mp-orange">
          言語の変更はまだ保存されていません。この解答例は保存済みの言語（{LANGUAGE_LABEL[language]}）のものです。基本情報を保存すると、新しい言語の解答例に切り替わります（その前に、この解答例の未保存の編集は保存してください）。
        </p>
      )}
      <ConfirmDialog
        open={copyConfirmOpen}
        title="初期テンプレートをコピー"
        message="現在の解答例コードを上書きして、初期テンプレートコードをコピーします。よろしいですか？"
        confirmLabel="上書きしてコピー"
        onConfirm={() => {
          setCopyConfirmOpen(false);
          setCode(starterCode);
        }}
        onCancel={() => setCopyConfirmOpen(false)}
      />
      <div className="mb-2">
        <CodeEditor
          value={code}
          onChange={setCode}
          language={MONACO_LANGUAGE[language]}
          height={220}
          onCmdS={onCmdS}
        />
      </div>
      {saveError && <p className="mb-2 text-xs text-mp-red">{saveError}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {dirty && <span className="text-xs font-bold text-mp-orange">● 未保存</span>}
        <button
          onClick={handleSave}
          disabled={saving || !dirty}
          className="rounded border border-mp-border bg-mp-surface-hover px-3 py-1.5 text-sm hover:opacity-90 disabled:opacity-50"
        >
          {saving ? '保存中...' : saved ? '保存しました' : '解答例を保存'}
        </button>
        <button
          onClick={() => onRunCheck(code)}
          disabled={checking || !canCheck || trimmed === ''}
          title={
            !canCheck
              ? 'テストケースを追加してください'
              : trimmed === ''
                ? '解答例コードを入力してください'
                : undefined
          }
          className="rounded bg-mp-cyan px-3 py-1.5 text-sm font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
        >
          {checking ? '検証中...' : '解答例でテストケースを検証'}
        </button>
        {dirtyTestCaseCount > 0 && (
          <span className="text-xs text-mp-orange">
            ※ 未保存のテストケース（{dirtyTestCaseCount}件）は検証時に自動保存されます
          </span>
        )}
      </div>
    </div>
  );
}
