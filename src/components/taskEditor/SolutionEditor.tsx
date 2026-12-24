import { useEffect, useImperativeHandle, useState, type Ref } from 'react';
import { upsertSolution } from '../../api/tasks';
import { ApiError } from '../../api/client';
import type { Language } from '../../types/exam';
import { LANGUAGE_LABEL, MONACO_LANGUAGE } from '../../lib/language';
import { CodeEditor } from '../CodeEditor';
import { ConfirmDialog } from '../ConfirmDialog';
import { RestoreBackupBanner } from '../RestoreBackupBanner';
import { askEditConflict } from '../../lib/editConflict';
import { useCodeBackup } from '../../hooks/useCodeBackup';
import { ErrorText } from '../ErrorText';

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
  backupKey,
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
  // Where unsaved edits are kept in this browser; null = not at all (a viewer).
  backupKey: string | null;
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
  const backup = useCodeBackup(backupKey, code, dirty);

  useEffect(() => {
    onDirtyChange?.(dirty);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty]);
  useEffect(() => {
    return () => onDirtyChange?.(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function saveSolution(expected = savedCode) {
    if (code === expected) return;
    setSaving(true);
    setSaveError(null);
    try {
      await upsertSolution(taskId, language, code, expected);
      setSavedCode(code);
      onSaved?.(language, code);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      const answer = await askEditConflict(err, { code });
      if (answer) {
        const theirs = String(answer.current.code ?? '');
        setSavedCode(theirs);
        if (answer.choice === 'mine') return await saveSolution(theirs);
        setCode(theirs);
        onSaved?.(language, theirs);
        return;
      }
      setSaveError(err instanceof ApiError ? err.message : '解答例の保存に失敗しました。');
      throw err;
    } finally {
      setSaving(false);
    }
  }

  useImperativeHandle(ref, () => ({
    save: () => saveSolution(),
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
    <section aria-labelledby="solution-heading" className="card page-section">
      <div className="card__header">
        <h2 id="solution-heading" className="section-header__title flex items-center">
          解答例コード（{LANGUAGE_LABEL[language]}）
          <span className="badge badge--neutral ml-2">生徒には非公開</span>
        </h2>
        <button
          type="button"
          onClick={handleRequestCopyStarter}
          disabled={starterCode.trim() === ''}
          title={
            starterCode.trim() === ''
              ? '初期テンプレートコードが空です'
              : '基本情報の初期テンプレートコードを解答例エディタへコピーします'
          }
          className="btn btn--sunken btn--sm px-2.5"
        >
          初期テンプレートをコピー
        </button>
      </div>
      {backup.pending && (
        <div className="mb-2">
          <RestoreBackupBanner
            backup={backup.pending}
            savedLabel="保存済みの解答例"
            onRestore={() => {
              const restored = backup.restore();
              if (restored !== null) setCode(restored);
            }}
            onDiscard={backup.discard}
          />
        </div>
      )}
      {languageChangePending && (
        <p className="callout callout--warning mb-2 px-2 py-1 text-xs text-warning">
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
      <ErrorText className="mb-2 text-xs">{saveError}</ErrorText>
      <div className="flex flex-wrap items-center gap-2">
        {dirty && <span className="text-xs font-bold text-warning">● 未保存</span>}
        <button
          onClick={handleSave}
          disabled={saving || !dirty}
          className="btn btn--quiet font-normal"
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
          className="btn btn--primary"
        >
          {checking ? '検証中...' : '解答例でテストケースを検証'}
        </button>
        {dirtyTestCaseCount > 0 && (
          <span className="text-xs text-warning">
            ※ 未保存のテストケース（{dirtyTestCaseCount}件）は検証時に自動保存されます
          </span>
        )}
      </div>
    </section>
  );
}
