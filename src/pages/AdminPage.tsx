import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from '../lib/router';
import { BackHeader } from '../components/BackHeader';
import { ConfirmDialog } from '../components/ConfirmDialog';
import {
  clearIpLockout,
  getServiceHealth,
  listTeachers,
  promoteToTeacher,
  runSelfTest,
  setAdmin,
  type SelfTestReport,
  type ServiceHealth,
  type TeacherAccount,
} from '../api/admin';
import { useAuth } from '../contexts/useAuth';
import { LANGUAGE_LABEL } from '../lib/language';
import {
  approvePasswordResetRequest,
  forceLogoutStudent,
  listPasswordResetRequests,
  rejectPasswordResetRequest,
  resetStudentPassword,
  type PendingResetRequest,
} from '../api/students';
import { ApiError } from '../api/client';

type Message = { ok: boolean; text: string } | null;

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="mb-4 rounded-lg border border-mp-border bg-mp-surface p-4">
      <h2 className="text-sm font-bold">{title}</h2>
      {description && <p className="mt-1 text-xs text-mp-muted">{description}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function MessageLine({ id, message }: { id?: string; message: Message }) {
  if (!message) return null;
  return (
    <p
      id={id}
      role={message.ok ? 'status' : 'alert'}
      aria-live={message.ok ? 'polite' : undefined}
      className={`mt-2 text-sm ${message.ok ? 'text-mp-green' : 'text-mp-red'}`}
    >
      {message.text}
    </p>
  );
}

function ServiceStatus() {
  const [health, setHealth] = useState<ServiceHealth | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const tick = () =>
      getServiceHealth()
        .then((h) => {
          setHealth(h);
          setFailed(false);
        })
        .catch(() => setFailed(true));
    tick();
    const id = setInterval(tick, 30_000);
    return () => clearInterval(id);
  }, []);

  const dot = (state: string) =>
    state === 'ok' ? 'text-mp-green' : state === 'disabled' ? 'text-mp-muted' : 'text-mp-red';
  const word: Record<string, string> = { ok: '正常', error: '接続不可', disabled: '無効' };

  if (failed)
    return (
      <p role="alert" className="text-sm text-mp-red">
        ● サーバーに接続できません
      </p>
    );
  if (!health) return <p className="text-sm text-mp-muted">確認中...</p>;
  const metrics = health.metrics;
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap gap-x-6 gap-y-1">
        <span className={dot(health.db)}>
          <span aria-hidden="true">●</span> DB: {word[health.db] ?? health.db}
        </span>
        <span className={dot(health.judge)}>
          <span aria-hidden="true">●</span> judge（採点・Java 実行）:{' '}
          {word[health.judge] ?? health.judge}
        </span>
      </div>

      {metrics && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded border border-mp-border bg-mp-bg p-3">
            <h3 className="text-xs font-bold text-mp-muted">実行キュー（judge スロット）</h3>
            <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
              <dt className="text-mp-muted">実行中 / 上限</dt>
              <dd className="text-right font-mono font-bold">
                {metrics.execution.active} / {metrics.execution.concurrency}
              </dd>
              <dt className="text-mp-muted">プレビュー待ち</dt>
              <dd className="text-right font-mono">{metrics.execution.interactiveWaiting}</dd>
              <dt className="text-mp-muted">採点・再採点待ち</dt>
              <dd className="text-right font-mono">{metrics.execution.backgroundWaiting}</dd>
            </dl>
          </div>

          <div className="rounded border border-mp-border bg-mp-bg p-3">
            <h3 className="text-xs font-bold text-mp-muted">本採点キュー</h3>
            <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
              <dt className="text-mp-muted">採点中 / 上限</dt>
              <dd className="text-right font-mono font-bold">
                {metrics.grading.running} / {metrics.grading.concurrency}
              </dd>
              <dt className="text-mp-muted">待機中</dt>
              <dd className="text-right font-mono">{metrics.grading.queued}</dd>
              <dt className="text-mp-muted">リトライ待ち</dt>
              <dd
                className={`text-right font-mono ${metrics.grading.retrying > 0 ? 'font-bold text-mp-yellow' : ''}`}
              >
                {metrics.grading.retrying}
              </dd>
            </dl>
          </div>
        </div>
      )}

    </div>
  );
}

// 採点環境の自己診断: proves the whole grading path (judge + verdict) works in
// every language — 授業・試験の前の確認用.
function SelfTest() {
  const [report, setReport] = useState<SelfTestReport | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setRunning(true);
    setError(null);
    try {
      setReport(await runSelfTest());
    } catch (err) {
      setReport(null);
      setError(err instanceof ApiError ? err.message : '自己診断に失敗しました。');
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="space-y-3 text-sm">
      <button
        type="button"
        onClick={() => void run()}
        disabled={running}
        className="rounded bg-mp-cyan px-3 py-1.5 text-sm font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
      >
        {running ? '診断中...' : '自己診断を実行'}
      </button>
      {error && (
        <p role="alert" className="text-mp-red">
          {error}
        </p>
      )}
      {report && (
        <div role="status" aria-live="polite" className="space-y-2">
          <p className={`font-bold ${report.ok ? 'text-mp-green' : 'text-mp-red'}`}>
            {report.ok
              ? '✓ すべての言語で正常に採点できました'
              : report.judge !== 'ok'
                ? `✗ judge に接続できません（${report.judge === 'disabled' ? 'JUDGE_URL が未設定' : '応答なし'}）`
                : report.db !== 'ok'
                  ? '✗ DB に接続できません'
                  : '✗ 採点できない言語があります'}
          </p>
          {report.languages.length > 0 && (
            <ul className="space-y-1 text-xs">
              {report.languages.map((l) => (
                <li key={l.language} className="flex flex-wrap items-center gap-x-3">
                  <span aria-hidden="true" className={l.ok ? 'text-mp-green' : 'text-mp-red'}>
                    ●
                  </span>
                  <span className="w-24 font-bold">{LANGUAGE_LABEL[l.language]}</span>
                  <span className="font-mono">{l.status}</span>
                  <span className="text-mp-muted">{(l.ms / 1000).toFixed(1)}秒</span>
                  {l.error && <span className="w-full break-all font-mono text-mp-red">{l.error}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function StudentNumberForm({
  id,
  submitLabel,
  submitting,
  invalid,
  errorId,
  onSubmit,
}: {
  id: string;
  submitLabel: string;
  submitting: boolean;
  invalid?: boolean;
  errorId?: string;
  onSubmit: (studentNumber: string) => void;
}) {
  const [studentNumber, setStudentNumber] = useState('');
  const trimmed = studentNumber.trim();

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (trimmed) onSubmit(trimmed);
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-2">
      <div>
        <label className="mb-1 block text-xs text-mp-muted" htmlFor={id}>
          学籍番号
        </label>
        <input
          id={id}
          className="rounded border border-mp-border bg-mp-bg px-3 py-1.5 text-sm text-mp-fg"
          value={studentNumber}
          onChange={(e) => setStudentNumber(e.target.value)}
          aria-invalid={invalid}
          aria-describedby={invalid && errorId ? errorId : undefined}
          required
        />
      </div>
      <button
        type="submit"
        disabled={submitting || trimmed === ''}
        className="rounded bg-mp-cyan px-3 py-1.5 text-sm font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
      >
        {submitting ? '処理中...' : submitLabel}
      </button>
    </form>
  );
}

function PromoteTeacher() {
  const [pending, setPending] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  async function confirm() {
    if (!pending) return;
    const studentNumber = pending;
    setPending(null);
    setSubmitting(true);
    setMessage(null);
    try {
      const { user } = await promoteToTeacher(studentNumber);
      setMessage({ ok: true, text: `${user.displayName}（${user.studentNumber}）を教員にしました。` });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof ApiError ? err.message : '昇格に失敗しました。' });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <StudentNumberForm
        id="promote-sn"
        submitLabel="教員に昇格"
        submitting={submitting}
        invalid={Boolean(message && !message.ok)}
        errorId="promote-sn-message"
        onSubmit={setPending}
      />
      <MessageLine id="promote-sn-message" message={message} />
      <ConfirmDialog
        open={pending !== null}
        title="教員に昇格"
        message={`${pending ?? ''} を教員にします。教員は試験を作成でき、すべての試験と成績を閲覧できるようになります（ほかの教員の試験を編集するには、その試験の共同担当者に追加されるか、管理者である必要があります）。よろしいですか？`}
        confirmLabel="昇格する"
        onConfirm={confirm}
        onCancel={() => setPending(null)}
      />
    </>
  );
}

// Administrators edit every exam, not only their own or co-edited ones.
// Everyone sees the list; only an administrator changes it.
function Administrators() {
  const { profile, refresh } = useAuth();
  const [teachers, setTeachers] = useState<TeacherAccount[] | null>(null);
  const [pending, setPending] = useState<{ teacher: TeacherAccount; isAdmin: boolean } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  async function load() {
    try {
      setTeachers((await listTeachers()).teachers);
    } catch (err) {
      setMessage({ ok: false, text: err instanceof ApiError ? err.message : '教員の一覧を取得できませんでした。' });
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function confirm() {
    if (!pending) return;
    const { teacher, isAdmin } = pending;
    setPending(null);
    setSubmitting(true);
    setMessage(null);
    try {
      await setAdmin(teacher.studentNumber, isAdmin);
      setMessage({
        ok: true,
        text: `${teacher.displayName}（${teacher.studentNumber}）を${isAdmin ? '管理者にしました' : '管理者から外しました'}。`,
      });
      await load();
      if (teacher.id === profile?.id) await refresh();
    } catch (err) {
      setMessage({ ok: false, text: err instanceof ApiError ? err.message : '変更に失敗しました。' });
    } finally {
      setSubmitting(false);
    }
  }

  const canChange = Boolean(profile?.isAdmin);
  return (
    <>
      {teachers && (
        <ul className="space-y-1 text-sm">
          {teachers.map((teacher) => (
            <li key={teacher.id} className="flex flex-wrap items-center gap-2">
              <span>
                {teacher.displayName}（{teacher.studentNumber}）
              </span>
              {teacher.isAdmin && (
                <span className="rounded bg-mp-cyan/15 px-1.5 py-0.5 text-xs font-semibold text-mp-cyan">管理者</span>
              )}
              {canChange && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setPending({ teacher, isAdmin: !teacher.isAdmin })}
                  className="rounded border border-mp-border px-2 py-0.5 text-xs hover:bg-mp-surface-hover disabled:opacity-50"
                >
                  {teacher.isAdmin ? '管理者から外す' : '管理者にする'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!canChange && <p className="mt-2 text-xs text-mp-muted">変更できるのは管理者だけです。</p>}
      <MessageLine message={message} />
      <ConfirmDialog
        open={pending !== null}
        title={pending?.isAdmin ? '管理者にする' : '管理者から外す'}
        message={
          pending
            ? pending.isAdmin
              ? `${pending.teacher.displayName}（${pending.teacher.studentNumber}）を管理者にします。管理者はすべての試験を編集でき、管理者を変更できます。よろしいですか？`
              : `${pending.teacher.displayName}（${pending.teacher.studentNumber}）を管理者から外します。自分が作成・共同担当していない試験は編集できなくなります。よろしいですか？`
            : ''
        }
        confirmLabel={pending?.isAdmin ? '管理者にする' : '外す'}
        onConfirm={confirm}
        onCancel={() => setPending(null)}
      />
    </>
  );
}

function ForceLogout() {
  const [pending, setPending] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  async function confirm() {
    if (!pending) return;
    const studentNumber = pending;
    setPending(null);
    setSubmitting(true);
    setMessage(null);
    try {
      const { displayName, revoked } = await forceLogoutStudent(studentNumber);
      setMessage({
        ok: true,
        text:
          revoked > 0
            ? `${studentNumber} ${displayName} をログアウトさせました（${revoked}件のログイン中の端末）。`
            : `${studentNumber} ${displayName} はどの端末でもログインしていませんでした。`,
      });
    } catch (err) {
      setMessage({
        ok: false,
        text: err instanceof ApiError ? err.message : 'ログアウトさせられませんでした。',
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <StudentNumberForm
        id="logout-sn"
        submitLabel="ログアウトさせる"
        submitting={submitting}
        invalid={Boolean(message && !message.ok)}
        errorId="logout-sn-message"
        onSubmit={setPending}
      />
      <MessageLine id="logout-sn-message" message={message} />
      <ConfirmDialog
        open={pending !== null}
        title="ログアウトさせる"
        message={`${pending ?? ''} を、ログイン中のすべての端末からログアウトさせます。パスワードは変わらないので、本人は同じパスワードで再ログインできます（受験中の場合、未保存の編集は失われることがあります）。よろしいですか？`}
        confirmLabel="ログアウトさせる"
        onConfirm={confirm}
        onCancel={() => setPending(null)}
      />
    </>
  );
}

function ResetPassword() {
  const [pending, setPending] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const [issued, setIssued] = useState<{
    studentNumber: string;
    displayName: string;
    initialPassword: string;
  } | null>(null);

  async function confirm() {
    if (!pending) return;
    const studentNumber = pending;
    setPending(null);
    setSubmitting(true);
    setMessage(null);
    setIssued(null);
    try {
      setIssued(await resetStudentPassword(studentNumber));
    } catch (err) {
      setMessage({
        ok: false,
        text: err instanceof ApiError ? err.message : 'パスワードの再発行に失敗しました。',
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <StudentNumberForm
        id="reset-sn"
        submitLabel="パスワードを再発行"
        submitting={submitting}
        invalid={Boolean(message && !message.ok)}
        errorId="reset-sn-message"
        onSubmit={setPending}
      />
      <MessageLine id="reset-sn-message" message={message} />
      {issued && (
        <div className="mt-3 rounded border border-mp-green/50 bg-mp-green/10 p-3 text-sm">
          <p>
            {issued.studentNumber} {issued.displayName} の新しい初期パスワード:
          </p>
          <p className="my-1 font-mono text-lg font-bold tracking-wider">{issued.initialPassword}</p>
          <p className="text-xs text-mp-muted">
            本人に伝えてください。生徒は次回ログイン時にパスワードの変更を求められます。クラスに所属している生徒なら、クラス管理の受講者一覧からも確認・印刷できます。
          </p>
        </div>
      )}
      <ConfirmDialog
        open={pending !== null}
        title="パスワードを再発行"
        message={`${pending ?? ''} のパスワードを再発行します。今のパスワードは使えなくなり、ログイン中の端末もすべてログアウトされます（受験中の場合は再ログインが必要です）。よろしいですか？`}
        confirmLabel="再発行する"
        onConfirm={confirm}
        onCancel={() => setPending(null)}
      />
    </>
  );
}

function ClearIpLockout() {
  const [ipInput, setIpInput] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  const trimmedIp = ipInput.trim();

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setConfirmOpen(true);
  }

  async function confirm() {
    const targetIp = trimmedIp || undefined;
    setConfirmOpen(false);
    setSubmitting(true);
    setMessage(null);
    try {
      const { cleared } = await clearIpLockout(targetIp);
      setMessage({
        ok: true,
        text: targetIp
          ? cleared > 0
            ? `${targetIp} のログインロックを解除しました。`
            : `${targetIp} はロックされていませんでした。`
          : cleared > 0
            ? `${cleared}件の IP ログインロックを解除しました。`
            : '現在ロックされている IP はありませんでした。',
      });
      if (targetIp && cleared > 0) setIpInput('');
    } catch (err) {
      setMessage({
        ok: false,
        text: err instanceof ApiError ? err.message : 'IP ロックの解除に失敗しました。',
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-2">
        <div>
          <label className="mb-1 block text-xs text-mp-muted" htmlFor="clear-ip-input">
            IP アドレス（任意・空欄で全件）
          </label>
          <input
            id="clear-ip-input"
            className="rounded border border-mp-border bg-mp-bg px-3 py-1.5 text-sm text-mp-fg"
            placeholder="例: 203.0.113.10"
            value={ipInput}
            onChange={(e) => setIpInput(e.target.value)}
            aria-invalid={Boolean(message && !message.ok)}
            aria-describedby={message && !message.ok ? 'clear-ip-message' : undefined}
          />
        </div>
        <button
          type="submit"
          disabled={submitting}
          className="rounded bg-mp-cyan px-3 py-1.5 text-sm font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
        >
          {submitting ? '処理中...' : 'IP ロックを解除'}
        </button>
      </form>
      <MessageLine id="clear-ip-message" message={message} />
      <ConfirmDialog
        open={confirmOpen}
        title="IP ログインロックの解除"
        message={
          trimmedIp
            ? `IP アドレス ${trimmedIp} のログイン制限カウントをリセットします。よろしいですか？`
            : 'すべての IP アドレスのログイン制限カウントをリセットします（アカウント単位のロックは維持されます）。よろしいですか？'
        }
        confirmLabel="解除する"
        onConfirm={confirm}
        onCancel={() => setConfirmOpen(false)}
      />
    </>
  );
}

function PendingResetRequests() {
  const [requests, setRequests] = useState<PendingResetRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<PendingResetRequest | null>(null);
  const [issued, setIssued] = useState<{
    studentNumber: string;
    displayName: string;
    initialPassword: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  async function load() {
    setError(null);
    try {
      const res = await listPasswordResetRequests();
      setRequests(res.requests);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '申請一覧の取得に失敗しました。');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function handleApprove(req: PendingResetRequest) {
    setError(null);
    setIssued(null);
    setCopied(false);
    setBusyId(req.id);
    try {
      const res = await approvePasswordResetRequest(req.id);
      setIssued(res);
      setRequests((prev) => prev.filter((r) => r.id !== req.id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '承認に失敗しました。');
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmReject() {
    if (!rejectTarget) return;
    const target = rejectTarget;
    setRejectTarget(null);
    setError(null);
    setBusyId(target.id);
    try {
      await rejectPasswordResetRequest(target.id);
      setRequests((prev) => prev.filter((r) => r.id !== target.id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '却下に失敗しました。');
    } finally {
      setBusyId(null);
    }
  }

  async function handleCopy() {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.initialPassword);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="space-y-3 text-sm">
      <div className="flex items-center justify-between">
        <span className="text-xs text-mp-muted">
          {loading ? '読み込み中...' : `未処理の申請：${requests.length} 件`}
        </span>
        <button
          type="button"
          onClick={() => void load()}
          className="rounded border border-mp-border bg-mp-bg px-2.5 py-1 text-xs hover:bg-mp-surface-hover"
        >
          再読み込み
        </button>
      </div>

      {error && (
        <p role="alert" className="text-xs text-mp-red">
          {error}
        </p>
      )}

      {issued && (
        <div
          role="status"
          aria-live="polite"
          className="rounded border border-mp-green/40 bg-mp-green/10 p-3 text-sm"
        >
          <p className="font-bold">
            {issued.displayName}（{issued.studentNumber}）の初期パスワードを再発行しました：
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="rounded bg-mp-bg px-2.5 py-1 font-mono text-base font-bold text-mp-cyan">
              {issued.initialPassword}
            </code>
            <button
              type="button"
              onClick={handleCopy}
              className="rounded border border-mp-border bg-mp-bg px-2.5 py-1 text-xs hover:bg-mp-surface-hover"
            >
              {copied ? 'コピーしました' : 'コピー'}
            </button>
          </div>
          <p className="mt-1.5 text-xs text-mp-muted">
            本人に伝えてください。既存セッションはすべて失効し、ログインロックも解除されています。
          </p>
        </div>
      )}

      {!loading && requests.length === 0 ? (
        <p className="text-xs text-mp-muted">現在、未処理の再発行申請はありません。</p>
      ) : (
        <ul className="divide-y divide-mp-border rounded border border-mp-border bg-mp-bg">
          {requests.map((r) => (
            <li
              key={r.id}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5"
            >
              <div>
                <p className="font-semibold">
                  {r.user.displayName}{' '}
                  <span className="font-mono text-xs text-mp-muted">({r.user.studentNumber})</span>
                </p>
                <p className="text-xs text-mp-muted">
                  申請日時: {new Date(r.createdAt).toLocaleString('ja-JP')}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busyId === r.id}
                  onClick={() => void handleApprove(r)}
                  className="rounded bg-mp-cyan px-3 py-1 text-xs font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
                >
                  {busyId === r.id ? '処理中...' : '承認して初期パスワード発行'}
                </button>
                <button
                  type="button"
                  disabled={busyId === r.id}
                  onClick={() => setRejectTarget(r)}
                  className="rounded border border-mp-border px-2.5 py-1 text-xs text-mp-muted hover:bg-mp-surface-hover hover:text-mp-fg disabled:opacity-50"
                >
                  却下
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={Boolean(rejectTarget)}
        title="再発行申請を却下しますか？"
        message={
          rejectTarget
            ? `${rejectTarget.user.displayName}（${rejectTarget.user.studentNumber}）からのパスワード再発行申請を却下します。パスワードは変更されません。`
            : ''
        }
        confirmLabel="却下する"
        onConfirm={() => void handleConfirmReject()}
        onCancel={() => setRejectTarget(null)}
      />
    </div>
  );
}

/**
 * Teacher-only admin tools, reached from the hamburger drawer (UserDrawer).
 * Previously a collapsed "▶ 管理者メニュー" block at the bottom of
 * TeacherDashboard.
 */
export function AdminPage() {
  return (
    <div className="min-h-screen bg-mp-bg p-6 text-mp-fg">
      <div className="mx-auto max-w-3xl">
        <BackHeader to="/teacher" label="教師ダッシュボードに戻る" />
        <main id="main-content" tabIndex={-1} className="outline-none">
          <h1 className="mb-4 text-xl font-bold text-mp-cyan">管理者メニュー</h1>

        <Section title="サービス状態" description="30秒ごとに自動更新します。">
          <ServiceStatus />
        </Section>

        <Section
          title="採点環境の自己診断"
          description="5言語の模範解答を judge で実行して採点し、正しく AC になるかを確認します。授業や試験の前に実行してください（数秒〜十数秒かかります）。"
        >
          <SelfTest />
        </Section>

        <Section
          title="パスワード再発行申請"
          description="生徒がログイン画面の「パスワードを忘れた場合」から送信した申請です。本人確認のうえワンクリックで承認すると初期パスワードを再発行します。"
        >
          <PendingResetRequests />
        </Section>

        <Section
          title="パスワードの再発行"
          description="クラスに所属していない生徒も含め、学籍番号を指定して初期パスワードを再発行します（教員アカウントは対象外）。ログイン失敗によるロックも解除されます。"
        >
          <ResetPassword />
        </Section>

        <Section
          title="強制ログアウト"
          description="パスワードは変えずに、生徒をログイン中のすべての端末からログアウトさせます（共用PCでのログアウト忘れなど）。教員アカウントは対象外です。"
        >
          <ForceLogout />
        </Section>

        <Section
          title="IP ログインロックの解除"
          description="同じ教室ネットワーク（NAT）からのログイン失敗が集中してロック（429）された場合に解除します。IP アドレスを空欄にするとすべての IP ロックを解除します。"
        >
          <ClearIpLockout />
        </Section>

        <Section
          title="教員への昇格"
          description="既存のアカウントを学籍番号で指定して教員にします。"
        >
          <PromoteTeacher />
        </Section>

        <Section
          title="管理者"
          description="管理者は、作成者・共同担当者でない試験も含め、すべての試験を編集できます。"
        >
          <Administrators />
        </Section>

        <Section
          title="開発・動作確認"
          description="C コンパイラ等の動作を単体で確認するための開発用ツールです。"
        >
          <Link to="/teacher/sandbox" className="text-sm text-mp-cyan underline hover:opacity-80">
            サンドボックス動作確認を開く
          </Link>
        </Section>
        </main>
      </div>
    </div>
  );
}
