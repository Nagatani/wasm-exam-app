import { useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate } from '../lib/router';
import { useParams } from '../lib/routerContext';
import { TopBar } from '../components/layout/TopBar';
import { PageHeader } from '../components/layout/PageHeader';
import { SettingsSection, SideNavLayout } from '../components/layout/SideNavLayout';
import { ConfirmDialog } from '../components/ConfirmDialog';
import {
  getServiceHealth,
  retryGrading,
  listTeachers,
  demoteTeacher,
  promoteToTeacher,
  runSelfTest,
  setAdmin,
  transferExams,
  type SelfTestReport,
  type ServiceHealth,
  type TeacherAccount,
} from '../api/admin';
import { useAuth } from '../contexts/useAuth';
import { LANGUAGE_LABEL } from '../lib/language';
import { formatDateTime } from '../lib/datetime';
import {
  approvePasswordResetRequest,
  listPasswordResetRequests,
  lookupAccount,
  rejectPasswordResetRequest,
  type Account,
  type PendingResetRequest,
} from '../api/students';
import { ApiError } from '../api/client';
import { RuntimeHosting } from '../components/admin/RuntimeHosting';
import { AuditHistory } from '../components/admin/AuditHistory';
import { IssuedPasswordDialog, type IssuedPassword } from '../components/accounts/IssuedPasswordDialog';
import { AccountSearch } from '../components/accounts/AccountSearch';
import { DisableAccounts } from '../components/accounts/DisableAccounts';
import { LoginLocks } from '../components/accounts/LoginLocks';
import { accountLabel } from '../components/accounts/accountLabel';

type Message = { ok: boolean; text: string } | null;

function MessageLine({ id, message }: { id?: string; message: Message }) {
  if (!message) return null;
  return (
    <p
      id={id}
      role={message.ok ? 'status' : 'alert'}
      aria-live={message.ok ? 'polite' : undefined}
      className={`mt-2 text-sm ${message.ok ? 'text-success' : 'text-danger'}`}
    >
      {message.text}
    </p>
  );
}

// What a failed try's message (server/src/lib/judgeClient.ts) means.
function failureReason(message: string): string {
  if (message.includes('request_too_large')) return 'テストケースの入力が大きすぎる';
  if (message.includes('code_too_large')) return '提出されたコードが大きすぎる';
  if (message.startsWith('judge_unreachable')) return 'judge に接続できない、または応答が時間内に返らない';
  if (message.startsWith('judge_status_')) return 'judge が採点に失敗した';
  if (message.startsWith('judge_bad_response')) return 'judge の応答が正しくない';
  return 'サーバー側のエラー';
}

// Attempts waiting to be graded, why, and trying again at once.
function GradingBacklogPanel({ health, onRetried }: { health: ServiceHealth; onRetried: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const { backlog, waitingAttempts = [] } = health;

  async function retry() {
    setBusy(true);
    setMessage(null);
    try {
      const { queued } = await retryGrading();
      setMessage({ ok: true, text: queued > 0 ? `${queued}件の採点をやり直しています。` : 'すでに採点中です。' });
      setTimeout(onRetried, 2_000);
    } catch (err) {
      setMessage({ ok: false, text: err instanceof ApiError ? err.message : '採点をやり直せませんでした。' });
    } finally {
      setBusy(false);
    }
  }

  if (!backlog || (backlog.waiting === 0 && !message)) return null;
  return (
    <section aria-label="採点待ちの受験" className={`callout ${backlog.delayed || backlog.rejected > 0 ? 'callout--danger' : 'callout--accent'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold">
          採点待ち {backlog.waiting}件
          {backlog.oldestSubmittedAt && `（最も古い提出: ${formatDateTime(backlog.oldestSubmittedAt)}）`}
        </h3>
        <button type="button" className="btn btn--sm" onClick={() => void retry()} disabled={busy || backlog.waiting === 0}>
          {busy ? '処理中...' : '今すぐ採点し直す'}
        </button>
      </div>
      <MessageLine id="grading-retry-message" message={message} />
      {waitingAttempts.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs">
          {waitingAttempts.map((a) => (
            <li key={a.attemptId}>
              <Link to={`/teacher/exams/${a.examId}/results`} className="link">
                {a.examTitle}
              </Link>{' '}
              {a.studentNumber} {a.displayName}（提出 {formatDateTime(a.submittedAt)}）
              {a.failure?.rejected && (
                <span className="block text-danger" title={a.failure.message}>
                  採点できません：「{a.failure.rejected.taskTitle}」— {failureReason(a.failure.message)}。
                  {a.failure.message.includes('code_too_large')
                    ? '成績画面から差し戻して、受け直してもらってください。'
                    : '問題のテストケースを直すと、自動で採点し直します。'}{' '}
                  <Link to={`/teacher/exams/${a.examId}/tasks/${a.failure.rejected.taskId}`} className="link">
                    問題を開く
                  </Link>
                </span>
              )}
              {a.failure && !a.failure.rejected && (
                <span className="block text-caution" title={a.failure.message}>
                  {a.failure.count}回失敗：{failureReason(a.failure.message)}（{formatDateTime(a.failure.at)}）
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {backlog.waiting > waitingAttempts.length && waitingAttempts.length > 0 && (
        <p className="mt-1 text-xs text-muted">先頭の{waitingAttempts.length}件を表示しています。</p>
      )}
    </section>
  );
}

function ServiceStatus() {
  const [health, setHealth] = useState<ServiceHealth | null>(null);
  const [failed, setFailed] = useState(false);
  // This device's clock minus the server's.
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    const tick = () =>
      getServiceHealth()
        .then((h) => {
          setHealth(h);
          setFailed(false);
          if (h.serverNow) setClockOffsetMs(Date.now() - Date.parse(h.serverNow));
        })
        .catch(() => setFailed(true));
    tick();
    const id = setInterval(tick, 30_000);
    return () => clearInterval(id);
  }, [reloads]);

  const dot = (state: string) =>
    state === 'ok' ? 'text-success' : state === 'disabled' ? 'text-muted' : 'text-danger';
  const word: Record<string, string> = { ok: '正常', error: '接続不可', disabled: '無効' };

  if (failed)
    return (
      <p role="alert" className="text-sm text-danger">
        ● サーバーに接続できません
      </p>
    );
  if (!health) return <p className="text-sm text-muted">確認中...</p>;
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

      {Math.abs(health.dbClockOffsetMs ?? 0) > 2_000 && (
        <p role="alert" className="callout callout--warning px-3 py-2">
          サーバーと DB の時計が {Math.round(Math.abs(health.dbClockOffsetMs!) / 1000)} 秒ずれています。両方の時刻合わせ（NTP）を確認してください。
        </p>
      )}
      {Math.abs(clockOffsetMs) > 10_000 && (
        <p role="alert" className="callout callout--warning px-3 py-2">
          サーバーとこの PC の時計が {Math.round(Math.abs(clockOffsetMs) / 1000)} 秒ずれています。試験の開始と終了はサーバーの時計で決まります。どちらが正しいか確認してください。
        </p>
      )}

      <GradingBacklogPanel health={health} onRetried={() => setReloads((n) => n + 1)} />

      {metrics && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="well p-3">
            <h3 className="text-xs font-bold text-muted">実行キュー（judge スロット）</h3>
            <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
              <dt className="text-muted">実行中 / 上限</dt>
              <dd className="text-right font-mono font-bold">
                {metrics.execution.active} / {metrics.execution.concurrency}
              </dd>
              <dt className="text-muted">プレビュー待ち</dt>
              <dd className="text-right font-mono">{metrics.execution.interactiveWaiting}</dd>
              <dt className="text-muted">採点・再採点待ち</dt>
              <dd className="text-right font-mono">{metrics.execution.backgroundWaiting}</dd>
            </dl>
          </div>

          <div className="well p-3">
            <h3 className="text-xs font-bold text-muted">本採点キュー</h3>
            <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
              <dt className="text-muted">採点中 / 上限</dt>
              <dd className="text-right font-mono font-bold">
                {metrics.grading.running} / {metrics.grading.concurrency}
              </dd>
              <dt className="text-muted">待機中</dt>
              <dd className="text-right font-mono">{metrics.grading.queued}</dd>
              <dt className="text-muted">リトライ待ち</dt>
              <dd
                className={`text-right font-mono ${metrics.grading.retrying > 0 ? 'font-bold text-caution' : ''}`}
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
        className="btn btn--primary"
      >
        {running ? '診断中...' : '自己診断を実行'}
      </button>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      {report && (
        <div role="status" aria-live="polite" className="space-y-2">
          <p className={`font-bold ${report.ok ? 'text-success' : 'text-danger'}`}>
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
                  <span aria-hidden="true" className={l.ok ? 'text-success' : 'text-danger'}>
                    ●
                  </span>
                  <span className="w-24 font-bold">{LANGUAGE_LABEL[l.language]}</span>
                  <span className="font-mono">{l.status}</span>
                  <span className="text-muted">{(l.ms / 1000).toFixed(1)}秒</span>
                  {l.error && <span className="w-full break-all font-mono text-danger">{l.error}</span>}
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
        <label className="field-label field-label--sm" htmlFor={id}>
          学籍番号
        </label>
        <input
          id={id}
          className="input input--sm px-3 py-1.5"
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
        className="btn btn--primary"
      >
        {submitting ? '処理中...' : submitLabel}
      </button>
    </form>
  );
}

function PromoteTeacher() {
  const [pending, setPending] = useState<Account | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  // Whose number it is, before asking: a mistyped one would make a student
  // a teacher.
  async function lookUp(studentNumber: string) {
    setSubmitting(true);
    setMessage(null);
    try {
      const { account } = await lookupAccount(studentNumber);
      if (account.role === 'TEACHER') {
        setMessage({ ok: false, text: `${accountLabel(account)} はすでに教員です。` });
      } else if (account.disabledAt) {
        setMessage({ ok: false, text: `${accountLabel(account)} は無効になっています。先に有効に戻してください。` });
      } else {
        setPending(account);
      }
    } catch (err) {
      setMessage({ ok: false, text: err instanceof ApiError ? err.message : 'アカウントを確認できませんでした。' });
    } finally {
      setSubmitting(false);
    }
  }

  async function confirm() {
    if (!pending) return;
    const { studentNumber } = pending;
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
        onSubmit={(n) => void lookUp(n)}
      />
      <MessageLine id="promote-sn-message" message={message} />
      <ConfirmDialog
        open={pending !== null}
        title="教員に昇格"
        message={`${pending ? accountLabel(pending) : ''}（今は生徒）を教員にします。教員は試験を作成でき、すべての試験と成績を閲覧できるようになります。取り消せるのは管理者だけで、試験を作成した後は取り消せません。よろしいですか？`}
        confirmLabel="昇格する"
        onConfirm={confirm}
        onCancel={() => setPending(null)}
      />
    </>
  );
}

// Administrators edit every exam, not only their own or co-edited ones.
// Everyone sees the list; only an administrator changes it.
const nameOf = (t: TeacherAccount) => `${t.displayName}（${t.studentNumber}）`;

type TeacherChange = 'admin' | 'not-admin' | 'demote';

function teacherChangeText(name: string, change: TeacherChange) {
  switch (change) {
    case 'admin':
      return {
        title: '管理者にする',
        message: `${name}を管理者にします。管理者はすべての試験を編集でき、管理者を変更できます。よろしいですか？`,
        confirm: '管理者にする',
        done: `${name}を管理者にしました。`,
      };
    case 'not-admin':
      return {
        title: '管理者から外す',
        message: `${name}を管理者から外します。自分が作成・共同担当していない試験は編集できなくなります。よろしいですか？`,
        confirm: '外す',
        done: `${name}を管理者から外しました。`,
      };
    case 'demote':
      return {
        title: '教員から外す',
        message: `${name}を教員から外し、生徒のアカウントに戻します。試験と成績を閲覧できなくなり、試験の共同担当からも外れます。退職などで使わなくなったアカウントは、代わりに「アカウント対応」で無効にしてください。よろしいですか？`,
        confirm: '教員から外す',
        done: `${name}を教員から外しました。`,
      };
  }
}

function Teachers() {
  const { profile, refresh } = useAuth();
  const [teachers, setTeachers] = useState<TeacherAccount[] | null>(null);
  const [pending, setPending] = useState<{ teacher: TeacherAccount; change: TeacherChange } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  function load(): Promise<void> {
    return listTeachers()
      .then(({ teachers }) => setTeachers(teachers))
      .catch((err) =>
        setMessage({ ok: false, text: err instanceof ApiError ? err.message : '教員の一覧を取得できませんでした。' }),
      );
  }

  useEffect(() => {
    void load();
  }, []);

  async function confirm() {
    if (!pending) return;
    const { teacher, change } = pending;
    setPending(null);
    setSubmitting(true);
    setMessage(null);
    try {
      if (change === 'demote') await demoteTeacher(teacher.studentNumber);
      else await setAdmin(teacher.studentNumber, change === 'admin');
      setMessage({ ok: true, text: teacherChangeText(nameOf(teacher), change).done });
      await load();
      if (teacher.id === profile?.id) await refresh();
    } catch (err) {
      setMessage({ ok: false, text: err instanceof ApiError ? err.message : '変更に失敗しました。' });
    } finally {
      setSubmitting(false);
    }
  }

  const canChange = Boolean(profile?.isAdmin);
  const text = pending && teacherChangeText(nameOf(pending.teacher), pending.change);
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
                <span className="badge badge--accent text-xs">管理者</span>
              )}
              {teacher.disabledAt && <span className="badge badge--neutral text-xs">無効</span>}
              {canChange && !teacher.disabledAt && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setPending({ teacher, change: teacher.isAdmin ? 'not-admin' : 'admin' })}
                  className="btn btn--outline btn--xs text-xs font-normal"
                >
                  {teacher.isAdmin ? '管理者から外す' : '管理者にする'}
                </button>
              )}
              {canChange && !teacher.isAdmin && teacher.id !== profile?.id && (
                <button
                  type="button"
                  disabled={submitting || teacher.examCount > 0}
                  onClick={() => setPending({ teacher, change: 'demote' })}
                  className="btn btn--outline btn--xs text-xs font-normal"
                >
                  教員から外す
                </button>
              )}
              {canChange && !teacher.isAdmin && teacher.examCount > 0 && (
                <span className="text-xs text-muted">
                  作成した試験・演習が{teacher.examCount}件（教員から外すには、先に引き継ぎが必要です）
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {!canChange && <p className="mt-2 text-xs text-muted">変更できるのは管理者だけです。</p>}
      <MessageLine message={message} />
      <ConfirmDialog
        open={pending !== null}
        title={text?.title ?? ''}
        message={text?.message ?? ''}
        confirmLabel={text?.confirm}
        onConfirm={confirm}
        onCancel={() => setPending(null)}
      />
    </>
  );
}

// Everything a teacher created, to their successor.
function TransferExams() {
  const { profile } = useAuth();
  const [teachers, setTeachers] = useState<TeacherAccount[]>([]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [keepAsEditor, setKeepAsEditor] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  function load(): Promise<void> {
    return listTeachers()
      .then(({ teachers }) => setTeachers(teachers))
      .catch((err) =>
        setMessage({ ok: false, text: err instanceof ApiError ? err.message : '教員の一覧を取得できませんでした。' }),
      );
  }

  useEffect(() => {
    void load();
  }, []);

  if (!profile?.isAdmin) return <p className="text-xs text-muted">引き継げるのは管理者だけです。</p>;

  const source = teachers.find((t) => t.studentNumber === from);
  const target = teachers.find((t) => t.studentNumber === to);

  async function confirm() {
    if (!source || !target) return;
    setConfirming(false);
    setSubmitting(true);
    setMessage(null);
    try {
      const { transferred } = await transferExams(from, to, keepAsEditor);
      setMessage({ ok: true, text: `${transferred}件の試験・演習を ${accountLabel(target)} に引き継ぎました。` });
      setFrom('');
      setTo('');
      await load();
    } catch (err) {
      setMessage({ ok: false, text: err instanceof ApiError ? err.message : '引き継ぎに失敗しました。' });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <form
        className="space-y-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          setConfirming(true);
        }}
      >
        <div className="flex flex-wrap gap-3">
          <div>
            <label className="field-label field-label--sm" htmlFor="transfer-from">
              引き継ぎ元
            </label>
            <select id="transfer-from" className="input" value={from} onChange={(e) => setFrom(e.target.value)} required>
              <option value="">選んでください</option>
              {teachers
                .filter((t) => t.examCount > 0)
                .map((t) => (
                  <option key={t.id} value={t.studentNumber}>
                    {accountLabel(t)}（{t.examCount}件）
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label className="field-label field-label--sm" htmlFor="transfer-to">
              引き継ぎ先
            </label>
            <select id="transfer-to" className="input" value={to} onChange={(e) => setTo(e.target.value)} required>
              <option value="">選んでください</option>
              {teachers
                .filter((t) => !t.disabledAt && t.studentNumber !== from)
                .map((t) => (
                  <option key={t.id} value={t.studentNumber}>
                    {accountLabel(t)}
                  </option>
                ))}
            </select>
          </div>
        </div>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={keepAsEditor} onChange={(e) => setKeepAsEditor(e.target.checked)} />
          引き継ぎ元を共同担当者として残す
        </label>
        <button type="submit" className="btn btn--primary" disabled={submitting || !source || !target || from === to}>
          {submitting ? '処理中...' : '作成者を変更'}
        </button>
      </form>
      <MessageLine message={message} />
      <ConfirmDialog
        open={confirming && Boolean(source && target)}
        title="試験の作成者を変更"
        message={
          source && target
            ? `${accountLabel(source)} が作成した試験・演習 ${source.examCount}件の作成者を、${accountLabel(target)} に変更します。よろしいですか？`
            : ''
        }
        confirmLabel="変更する"
        tone="primary"
        onConfirm={() => void confirm()}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}

function PendingResetRequests({ onCountChange }: { onCountChange: (count: number) => void }) {
  // null: never loaded, so nothing may be said about how many there are.
  const [requests, setRequests] = useState<PendingResetRequest[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<PendingResetRequest | null>(null);
  const [issued, setIssued] = useState<IssuedPassword | null>(null);

  function load(): Promise<void> {
    return listPasswordResetRequests()
      .then(({ requests }) => {
        setRequests(requests);
        setError(null);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : '申請一覧の取得に失敗しました。'))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    void load();
  }, []);

  // Keeps the side navigation's count in step with approvals / rejections.
  useEffect(() => {
    if (requests) onCountChange(requests.length);
  }, [requests, onCountChange]);

  async function handleApprove(req: PendingResetRequest) {
    setError(null);
    setIssued(null);
    setBusyId(req.id);
    try {
      const res = await approvePasswordResetRequest(req.id);
      setIssued(res);
      setRequests((prev) => prev && prev.filter((r) => r.id !== req.id));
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
      setRequests((prev) => prev && prev.filter((r) => r.id !== target.id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '却下に失敗しました。');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-3 text-sm">
      <div className="flex items-center justify-between">
        <span className="text-xs text-muted">
          {loading ? '読み込み中...' : `未処理の申請：${requests?.length ?? '—'} 件`}
        </span>
        <button
          type="button"
          onClick={() => void load()}
          className="btn btn--sunken btn--sm font-normal px-2.5"
        >
          再読み込み
        </button>
      </div>

      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}

      {issued && <IssuedPasswordDialog issued={issued} onClose={() => setIssued(null)} />}

      {requests === null ? (
        !loading && <p className="text-xs text-muted">申請を確認できませんでした。「再読み込み」を押してください。</p>
      ) : requests.length === 0 ? (
        <p className="text-xs text-muted">現在、未処理の再発行申請はありません。</p>
      ) : (
        <ul className="well divide-y">
          {requests.map((r) => (
            <li
              key={r.id}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5"
            >
              <div>
                <p className="font-semibold">
                  {r.user.displayName}{' '}
                  <span className="font-mono text-xs text-muted">({r.user.studentNumber})</span>
                </p>
                <p className="text-xs text-muted">
                  申請日時: {formatDateTime(r.createdAt)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busyId === r.id}
                  onClick={() => void handleApprove(r)}
                  className="btn btn--primary btn--sm"
                >
                  {busyId === r.id ? '処理中...' : '承認して初期パスワード発行'}
                </button>
                <button
                  type="button"
                  disabled={busyId === r.id}
                  onClick={() => setRejectTarget(r)}
                  className="btn btn--outline btn--sm text-muted font-normal px-2.5"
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

type AdminSectionId = 'overview' | 'runtimes' | 'accounts' | 'roles' | 'history' | 'dev';

const SECTIONS: { id: AdminSectionId; label: string; path: string; group: string }[] = [
  { id: 'overview', label: '概要', path: '/teacher/admin', group: '運用' },
  { id: 'runtimes', label: '実行環境の配信', path: '/teacher/admin/runtimes', group: '運用' },
  { id: 'accounts', label: 'アカウント対応', path: '/teacher/admin/accounts', group: '運用' },
  { id: 'roles', label: '権限', path: '/teacher/admin/roles', group: '運用' },
  { id: 'history', label: '操作履歴', path: '/teacher/admin/history', group: '運用' },
  { id: 'dev', label: '開発・動作確認', path: '/teacher/admin/dev', group: 'その他' },
];

/**
 * Teacher-only admin tools, reached from the navigation drawer. A side
 * navigation of sub-pages, each its own URL: 概要 (/teacher/admin: service
 * health, the grading self-test), 実行環境の配信 (the self-hosted runtimes),
 * アカウント対応 (reset requests, finding an
 * account and acting on it, lockouts, disabling many — its count shows pending
 * requests), 権限 (promote to teacher, administrators, handing exams over) and 開発・動作確認 (sandbox, AI evaluation).
 */
export function AdminPage() {
  const { section } = useParams<{ section?: string }>();
  const [pendingCount, setPendingCount] = useState<number | undefined>(undefined);

  useEffect(() => {
    listPasswordResetRequests()
      .then((res) => setPendingCount(res.requests.length))
      .catch(() => {});
  }, []);

  const current = SECTIONS.find((s) => s.id === section) ?? (section ? null : SECTIONS[0]);
  if (!current) return <Navigate to="/teacher/admin" replace />;

  const groups = [...new Set(SECTIONS.map((s) => s.group))].map((heading) => ({
    heading,
    items: SECTIONS.filter((s) => s.group === heading).map((s) => ({
      to: s.path,
      label: s.label,
      end: true,
      count: s.id === 'accounts' ? pendingCount : undefined,
    })),
  }));

  return (
    <div className="page">
      <TopBar
        breadcrumbs={[
          { label: 'ダッシュボード', to: '/teacher' },
          { label: '管理者メニュー', to: '/teacher/admin' },
          { label: current.label },
        ]}
      />
      <main id="main-content" tabIndex={-1} className="max-w-5xl outline-none">
        <PageHeader title="管理者メニュー" description="サービスの状態確認と、アカウント・権限の管理です。" />
        <SideNavLayout label="管理者メニューの項目" groups={groups}>
          {current.id === 'overview' && (
            <>
              <SettingsSection title="サービス状態" description="30秒ごとに自動更新します。">
                <ServiceStatus />
              </SettingsSection>
              <SettingsSection
                title="採点環境の自己診断"
                description="5言語の模範解答を judge で実行して採点し、正しく AC になるかを確認します。授業や試験の前に実行してください（数秒〜十数秒かかります）。"
              >
                <SelfTest />
              </SettingsSection>
            </>
          )}

          {current.id === 'runtimes' && (
            <SettingsSection
              title="実行環境の配信"
              description="エディタや各言語の実行環境が、このサーバーから配信（セルフホスト）されているかを確認します。すべてこのサーバーからなら、生徒の PC がインターネットに出られなくても、外部の配信元が止まっても使えます。"
            >
              <RuntimeHosting />
            </SettingsSection>
          )}

          {current.id === 'accounts' && (
            <>
              <SettingsSection
                title="パスワード再発行申請"
                description="生徒がログイン画面の「パスワードを忘れた場合」から送信した申請です。本人確認のうえワンクリックで承認すると初期パスワードを再発行します。"
              >
                <PendingResetRequests onCountChange={setPendingCount} />
              </SettingsSection>
              <SettingsSection
                title="アカウントを探す"
                description="学籍番号・氏名の一部で探し、行の「…」から、氏名の修正・パスワードの再発行・ログアウト・無効化をします。クラスに所属していない生徒も見つかります。"
              >
                <AccountSearch />
              </SettingsSection>
              <SettingsSection
                title="ログインのロック"
                description="ログインの失敗が続いて、今ログインできなくなっているアカウントと IP アドレスです。パスワードを変えずに解除できます。"
              >
                <LoginLocks />
              </SettingsSection>
              <SettingsSection
                title="アカウントをまとめて無効にする"
                description="卒業・履修取消などでもう使わないアカウントを、学籍番号の一覧で無効にします。ログインできなくなり、新しい試験の成績一覧にも出なくなります。記録は残ります。"
              >
                <DisableAccounts />
              </SettingsSection>
            </>
          )}

          {current.id === 'roles' && (
            <>
              <SettingsSection title="教員への昇格" description="既存のアカウントを学籍番号で指定して教員にします。">
                <PromoteTeacher />
              </SettingsSection>
              <SettingsSection
                title="教員と管理者"
                description="管理者は、作成者・共同担当者でない試験も含め、すべての試験を編集できます。間違えて教員にしたアカウントは「教員から外す」で生徒に戻せます。"
              >
                <Teachers />
              </SettingsSection>
              <SettingsSection
                title="試験の引き継ぎ"
                description="担当の交代や退職のときに、ある教員が作成した試験・演習の作成者を、まとめて別の教員に変更します。試験ごとの変更は、その試験の「設定」タブの「担当教員」でできます。"
              >
                <TransferExams />
              </SettingsSection>
            </>
          )}

          {current.id === 'history' && (
            <SettingsSection
              title="操作履歴"
              description="差し戻し・再採点・時間延長・削除・公開状態の変更や、アカウントへの操作を、誰がいつ行ったかの記録です。消したり書き換えたりはできません。"
            >
              <AuditHistory />
            </SettingsSection>
          )}

          {current.id === 'dev' && (
            <SettingsSection
              title="開発・動作確認"
              description="C コンパイラや AI 機能の動作を確かめるための開発用ツールです。"
            >
              <ul className="space-y-1 text-sm">
                <li>
                  <Link to="/teacher/sandbox" className="link underline">
                    サンドボックス動作確認を開く
                  </Link>
                </li>
                <li>
                  <Link to="/teacher/ai-eval" className="link underline">
                    AI機能の実機計測を開く
                  </Link>
                  （決まった問題・バグの組で、モデルの出力を集計します）
                </li>
              </ul>
            </SettingsSection>
          )}
        </SideNavLayout>
      </main>
    </div>
  );
}
