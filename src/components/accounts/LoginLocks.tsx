import { useEffect, useState } from 'react';
import { clearAccountLockout, clearIpLockout, listLoginLocks, type LoginLock } from '../../api/admin';
import { ApiError } from '../../api/client';
import { formatDayTime } from '../../lib/datetime';
import { ErrorText } from '../ErrorText';

const REFRESH_MS = 30_000;

/** Who and which addresses failed logins lock out right now, each with 解除. */
export function LoginLocks() {
  const [locks, setLocks] = useState<LoginLock[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function load(): Promise<void> {
    return listLoginLocks()
      .then(({ locks }) => {
        setLocks(locks);
        setError(null);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : 'ロックの一覧を取得できませんでした。'));
  }

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(id);
  }, []);

  async function clear(lock: LoginLock) {
    setBusy(true);
    setNotice(null);
    try {
      if (lock.studentNumber) await clearAccountLockout(lock.studentNumber);
      else await clearIpLockout(lock.ip);
      setNotice(`${lock.studentNumber ?? lock.ip} のロックを解除しました。すぐにログインし直せます。`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'ロックを解除できませんでした。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="text-sm">
      {locks?.length === 0 && <p className="text-muted">今ロックされているアカウントや IP アドレスはありません。</p>}
      {locks && locks.length > 0 && (
        <ul className="well divide-y">
          {locks.map((lock) => (
            <li
              key={`${lock.studentNumber ?? ''}|${lock.ip}`}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
            >
              <span>
                {lock.studentNumber ? (
                  <>
                    <strong>{lock.studentNumber}</strong>（{lock.ip} から）
                  </>
                ) : (
                  <>
                    <strong>IP アドレス {lock.ip}</strong>（ここからの全員）
                  </>
                )}
                <span className="ml-2 text-xs text-muted">{formatDayTime(lock.until)} に自動で解除</span>
              </span>
              <button
                type="button"
                className="btn btn--sm"
                disabled={busy}
                aria-label={`${lock.studentNumber ?? lock.ip} のロックを解除`}
                onClick={() => void clear(lock)}
              >
                解除
              </button>
            </li>
          ))}
        </ul>
      )}
      <ErrorText className="mt-2 text-sm">{error}</ErrorText>
      {notice && (
        <p role="status" className="mt-2 text-success">
          {notice}
        </p>
      )}
    </div>
  );
}
