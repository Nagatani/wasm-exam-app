import { Fragment, useEffect, useState } from 'react';
import { Link } from '../../lib/router';
import { ApiError } from '../../api/client';
import {
  forceLogoutStudent,
  resetStudentPassword,
  searchAccounts,
  setAccountsDisabled,
  type Account,
} from '../../api/students';
import { useAuth } from '../../contexts/useAuth';
import { ConfirmDialog } from '../ConfirmDialog';
import { ErrorText } from '../ErrorText';
import { MoreIcon } from '../layout/icons';
import { MenuButton, type MenuItem } from '../MenuButton';
import { accountLabel } from './accountLabel';
import { RenameAccountDialog } from './RenameAccountDialog';

type Action = 'reset' | 'logout' | 'disable' | 'enable';

const CONFIRM: Record<Action, { title: string; confirmLabel: string; message: string }> = {
  reset: {
    title: 'パスワードを再発行',
    confirmLabel: '再発行する',
    message:
      'に新しい初期パスワードを発行します。今のパスワードは使えなくなり、ログイン中の端末もすべてログアウトされます（受験中の場合は再ログインが必要です）。よろしいですか？',
  },
  logout: {
    title: 'ログアウトさせる',
    confirmLabel: 'ログアウトさせる',
    message:
      'を、ログイン中のすべての端末からログアウトさせます。パスワードは変わらないので、本人は同じパスワードで再ログインできます（受験中の場合、未保存の編集は失われることがあります）。よろしいですか？',
  },
  disable: {
    title: 'アカウントを無効にする',
    confirmLabel: '無効にする',
    message:
      'を無効にします。すぐにログアウトされ、ログインできなくなります。受験や提出の記録は残り、あとで有効に戻せます。よろしいですか？',
  },
  enable: {
    title: 'アカウントを有効に戻す',
    confirmLabel: '有効に戻す',
    message: 'を有効に戻します。元のパスワードでログインできるようになります。よろしいですか？',
  },
};

/**
 * アカウントを探す: search by part of a number or name, and what a teacher
 * does to an account from its row. The confirmation always names the person.
 */
export function AccountSearch() {
  const { profile } = useAuth();
  const [query, setQuery] = useState('');
  const [disabledOnly, setDisabledOnly] = useState(false);
  const [reloads, setReloads] = useState(0);
  const [result, setResult] = useState<{ accounts: Account[]; truncated: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ account: Account; password: string } | null>(null);
  const [pending, setPending] = useState<{ account: Account; action: Action } | null>(null);
  const [renaming, setRenaming] = useState<Account | null>(null);
  const [busy, setBusy] = useState(false);
  const term = query.trim();
  const asked = term !== '' || disabledOnly;

  useEffect(() => {
    if (!asked) return;
    let current = true;
    const timer = setTimeout(() => {
      searchAccounts(term, disabledOnly)
        .then((r) => {
          if (!current) return;
          setResult(r);
          setError(null);
        })
        .catch((err) => {
          if (current) setError(err instanceof ApiError ? err.message : '検索できませんでした。');
        });
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [asked, term, disabledOnly, reloads]);

  async function run() {
    if (!pending) return;
    const { account, action } = pending;
    setPending(null);
    setBusy(true);
    setError(null);
    setNotice(null);
    setIssued(null);
    try {
      if (action === 'reset') {
        const { initialPassword } = await resetStudentPassword(account.studentNumber);
        setIssued({ account, password: initialPassword });
      } else if (action === 'logout') {
        const { revoked } = await forceLogoutStudent(account.studentNumber);
        setNotice(
          revoked > 0
            ? `${accountLabel(account)} をログアウトさせました（${revoked}件のログイン中の端末）。`
            : `${accountLabel(account)} はどの端末でもログインしていませんでした。`,
        );
      } else {
        await setAccountsDisabled([account.studentNumber], action === 'disable');
        setNotice(`${accountLabel(account)} を${action === 'disable' ? '無効にしました' : '有効に戻しました'}。`);
        setReloads((n) => n + 1);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '処理できませんでした。');
    } finally {
      setBusy(false);
    }
  }

  function actionsFor(account: Account): MenuItem[] {
    const student = account.role === 'STUDENT';
    const act = (action: Action) => () => setPending({ account, action });
    const items: MenuItem[] = [];
    if (student || profile?.isAdmin) items.push({ label: '氏名を修正', onSelect: () => setRenaming(account) });
    if (student && !account.disabledAt) {
      items.push({ label: 'パスワード再発行', onSelect: act('reset') });
      items.push({ label: 'ログアウトさせる', onSelect: act('logout') });
    }
    if (student || (profile?.isAdmin && !account.isAdmin)) {
      items.push(
        account.disabledAt
          ? { label: '有効に戻す', onSelect: act('enable') }
          : { label: '無効にする', danger: true, onSelect: act('disable') },
      );
    }
    return items;
  }

  const accounts = asked ? result?.accounts : undefined;
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label htmlFor="account-search" className="sr-only">
          学籍番号・氏名で探す
        </label>
        <input
          id="account-search"
          type="search"
          className="input w-64"
          placeholder="学籍番号・氏名の一部"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <label className="inline-flex items-center gap-2">
          <input type="checkbox" checked={disabledOnly} onChange={(e) => setDisabledOnly(e.target.checked)} />
          無効のアカウントだけ
        </label>
      </div>
      <ErrorText className="mt-2 text-sm">{error}</ErrorText>
      {notice && (
        <p role="status" className="mt-2 text-sm text-success">
          {notice}
        </p>
      )}
      {issued && (
        <div role="status" className="callout callout--success mt-3 p-3 text-sm">
          <p>{accountLabel(issued.account)} の新しい初期パスワード：</p>
          <p className="my-1 font-mono text-lg font-bold tracking-wider">{issued.password}</p>
          <p className="text-xs text-muted">
            本人に伝えてください。次回ログイン時にパスワードの変更を求められます。ログイン失敗によるロックも解除されました。
          </p>
        </div>
      )}
      {accounts &&
        (accounts.length === 0 ? (
          <p role="status" className="mt-3 text-sm text-muted">
            該当するアカウントはありません。
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto rounded-lg border border-default">
            <table className="w-full text-sm">
              <caption className="sr-only">見つかったアカウント</caption>
              <thead className="bg-surface text-muted">
                <tr>
                  <th scope="col" className="px-3 py-2 text-left">学籍番号</th>
                  <th scope="col" className="px-3 py-2 text-left">氏名</th>
                  <th scope="col" className="px-3 py-2 text-left">クラス</th>
                  <th scope="col" className="px-3 py-2 text-right">
                    <span className="sr-only">操作</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((account) => {
                  const items = actionsFor(account);
                  return (
                    <tr key={account.id} className="border-t border-default">
                      <td className="px-3 py-1.5 tabular-nums">{account.studentNumber}</td>
                      <td className="px-3 py-1.5">
                        {account.displayName}
                        {account.role === 'TEACHER' && (
                          <span className="badge badge--accent ml-2">{account.isAdmin ? '教員・管理者' : '教員'}</span>
                        )}
                        {account.disabledAt && <span className="badge badge--neutral ml-2">無効</span>}
                      </td>
                      <td className="px-3 py-1.5 text-muted">
                        {account.courses.length === 0
                          ? 'なし'
                          : account.courses.map((c, i) => (
                              <Fragment key={c.id}>
                                {i > 0 && '、'}
                                {account.role === 'STUDENT' ? (
                                  <Link
                                    to={`/teacher/courses/${c.id}/students/${account.id}`}
                                    className="link"
                                    aria-label={`${c.name}での ${account.displayName} の記録`}
                                  >
                                    {c.name}
                                  </Link>
                                ) : (
                                  c.name
                                )}
                              </Fragment>
                            ))}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        {items.length > 0 && (
                          <MenuButton
                            label={<MoreIcon />}
                            ariaLabel={`${accountLabel(account)} の操作`}
                            className="icon-btn icon-btn--boxed"
                            items={items.map((item) => ({ ...item, disabled: busy }))}
                          />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
      {asked && result?.truncated && (
        <p className="mt-1 text-xs text-muted">先頭の50件を表示しています。続きは条件を絞って探してください。</p>
      )}

      {renaming && (
        <RenameAccountDialog
          account={renaming}
          onRenamed={(displayName) => {
            setNotice(`${renaming.studentNumber} の氏名を「${displayName}」に直しました。`);
            setRenaming(null);
            setReloads((n) => n + 1);
          }}
          onCancel={() => setRenaming(null)}
        />
      )}
      <ConfirmDialog
        open={pending !== null}
        title={pending ? CONFIRM[pending.action].title : ''}
        message={pending ? `${accountLabel(pending.account)} ${CONFIRM[pending.action].message}` : ''}
        confirmLabel={pending ? CONFIRM[pending.action].confirmLabel : ''}
        tone={pending?.action === 'enable' ? 'primary' : 'danger'}
        onConfirm={() => void run()}
        onCancel={() => setPending(null)}
      />
    </>
  );
}
