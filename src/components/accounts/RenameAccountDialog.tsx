import { useState } from 'react';
import { ApiError } from '../../api/client';
import { updateDisplayNames } from '../../api/students';
import { ConfirmDialog } from '../ConfirmDialog';
import { ErrorText } from '../ErrorText';

/** Correct one account's 氏名. Mount it only while open (it starts from the current name). */
export function RenameAccountDialog({
  account,
  onRenamed,
  onCancel,
}: {
  account: { studentNumber: string; displayName: string };
  onRenamed: (displayName: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(account.displayName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = name.trim();
  const ready = trimmed !== '' && trimmed !== account.displayName && !busy;

  async function save() {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await updateDisplayNames([{ studentNumber: account.studentNumber, displayName: trimmed }]);
      onRenamed(trimmed);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '氏名を変更できませんでした。');
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      open
      title="氏名を修正"
      message={`${account.studentNumber} の氏名を直します。成績の一覧や CSV にも、直した氏名が出ます。`}
      confirmLabel={busy ? '保存中...' : '保存する'}
      confirmDisabled={!ready}
      tone="primary"
      onConfirm={() => void save()}
      onCancel={onCancel}
    >
      <label htmlFor="rename-account" className="field-label">
        氏名
      </label>
      <input
        id="rename-account"
        className="input mb-3 w-full"
        maxLength={100}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) void save();
        }}
      />
      <ErrorText className="mb-3 text-sm">{error}</ErrorText>
    </ConfirmDialog>
  );
}
