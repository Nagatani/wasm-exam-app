import { useMemo, useState } from 'react';
import { ApiError } from '../../api/client';
import { setAccountsDisabled } from '../../api/students';
import { readRoster } from '../../lib/roster';
import { ConfirmDialog } from '../ConfirmDialog';
import { ErrorText } from '../ErrorText';
import { RosterField } from './RosterField';

/** まとめて無効にする: the accounts of a list of 学籍番号 (graduates, a mistaken import). */
export function DisableAccounts() {
  const [text, setText] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const roster = useMemo(() => readRoster(text, { names: false }), [text]);
  const count = roster.rows.length;

  async function run() {
    setConfirming(false);
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const { changed, notFound } = await setAccountsDisabled(
        roster.rows.map((r) => r.studentNumber),
        true,
      );
      setNotice(
        `${changed}名のアカウントを無効にしました。${notFound.length > 0 ? `見つからない学籍番号: ${notFound.join(', ')}` : ''}`,
      );
      setText('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '無効にできませんでした。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <RosterField
        label="学籍番号（1行に1人・CSV可）"
        help="CSV は各行の先頭列を学籍番号として読みます。"
        value={text}
        onChange={setText}
        roster={roster}
      />
      <button
        type="button"
        className="btn btn--danger mt-2"
        disabled={busy || count === 0}
        onClick={() => setConfirming(true)}
      >
        {busy ? '処理中...' : count > 0 ? `${count}名を無効にする` : '無効にする'}
      </button>
      <ErrorText className="mt-2 text-sm">{error}</ErrorText>
      {notice && (
        <p role="status" className="mt-2 text-sm text-success">
          {notice}
        </p>
      )}
      <ConfirmDialog
        open={confirming}
        title="アカウントをまとめて無効にする"
        message={`${count}名のアカウントを無効にします。すぐにログアウトされ、ログインできなくなります。受験や提出の記録は残り、「アカウントを探す」から1人ずつ有効に戻せます。よろしいですか？`}
        confirmLabel="無効にする"
        onConfirm={() => void run()}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}
