import { useState } from 'react';
import { ApiError } from '../../api/client';
import { decideCodeClaim } from '../../api/exams';
import { formatDateTime } from '../../lib/datetime';
import type { CodeClaim } from '../../types/exam';
import { ConfirmDialog } from '../ConfirmDialog';
import { ErrorText } from '../ErrorText';
import { Section } from '../layout/Section';
import { SubmissionDiffDialog } from '../SubmissionDiffDialog';

/**
 * 未保存コードの申告 on the results page: code students say couldn't be saved
 * before their attempt ended. A teacher compares it with what was submitted
 * and accepts it (graded, replaces the submission) or not.
 */
export function CodeClaims({
  examId,
  claims,
  readOnly,
  onDecided,
}: {
  examId: string;
  claims: CodeClaim[];
  readOnly: boolean;
  onDecided: () => void;
}) {
  const [diffOf, setDiffOf] = useState<CodeClaim | null>(null);
  if (claims.length === 0) return null;
  const pending = claims.filter((c) => c.status === 'PENDING');
  const decided = claims.filter((c) => c.status !== 'PENDING');
  const card = (c: CodeClaim) => (
    <ClaimCard key={c.id} examId={examId} claim={c} readOnly={readOnly} onDiff={() => setDiffOf(c)} onDecided={onDecided} />
  );
  return (
    <Section title="未保存コードの申告" meta={pending.length > 0 ? `対応待ち ${pending.length}件` : '対応待ちはありません'}>
      {pending.length > 0 && (
        <>
          <p className="mb-3 text-sm text-muted">
            通信が切れるなどして、受験が終わるまでに保存できなかったと生徒が申告したコードです。端末の時刻は変えられるため、終了後に書き足していない証拠にはなりません。監督時の状況と合わせて判断してください。
          </p>
          <ul className="space-y-3">{pending.map(card)}</ul>
        </>
      )}
      {decided.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm text-muted">対応済みの申告（{decided.length}件）</summary>
          <ul className="mt-2 space-y-3">{decided.map(card)}</ul>
        </details>
      )}
      <SubmissionDiffDialog
        open={diffOf !== null}
        title="提出されたコードと、申告されたコードの差分"
        oldLabel="提出されたコード"
        newLabel="申告されたコード"
        oldCode={diffOf?.submittedCode ?? ''}
        newCode={diffOf?.code ?? ''}
        onClose={() => setDiffOf(null)}
      />
    </Section>
  );
}

function ClaimCard({
  examId,
  claim: c,
  readOnly,
  onDiff,
  onDecided,
}: {
  examId: string;
  claim: CodeClaim;
  readOnly: boolean;
  onDiff: () => void;
  onDecided: () => void;
}) {
  const [reply, setReply] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const who = `${c.studentNumber} ${c.displayName}`;
  const task = `${c.taskOrder + 1}. ${c.taskTitle}`;
  const submitted = c.submittedScore === null ? (c.submittedCode === null ? '未提出' : '採点中') : `${c.submittedScore} / ${c.points}点`;

  async function decide(accept: boolean) {
    setBusy(true);
    setError(null);
    try {
      await decideCodeClaim(examId, c.id, accept, reply.trim());
      onDecided();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '処理に失敗しました。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="card" aria-label={`${who} の申告（${task}）`}>
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-bold">{who}</span>
        <span>{task}</span>
        <span className="text-xs text-muted">{c.attemptNumber}回目の受験</span>
        {c.status === 'ACCEPTED' && (
          <span className="badge badge--success">
            採用済み（{submitted} → {c.acceptedScore ?? 0} / {c.points}点）
          </span>
        )}
        {c.status === 'REJECTED' && <span className="badge">不採用</span>}
      </p>
      {c.gradedAttempt !== null && c.gradedAttempt > c.attemptNumber && (
        <p className="mt-1 text-xs text-warning">
          この生徒は、その後に{c.gradedAttempt}回目を提出しています。採用しても、成績になるのは{c.gradedAttempt}回目です。
        </p>
      )}
      <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-xs">
        {[
          ['最後に保存できた時刻', formatDateTime(c.lastSavedAt, '保存なし')],
          ['受験の終了', formatDateTime(c.endedAt)],
          ['コードの時刻（生徒の端末の時計）', formatDateTime(c.savedAt)],
          ['申告の受付', formatDateTime(c.createdAt)],
          ['提出されたコードの得点', submitted],
        ].map(([label, value]) => (
          <div key={label} className="flex gap-1">
            <dt className="text-muted">{label}:</dt>
            <dd className="tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {c.note && (
        <p className="mt-2 whitespace-pre-wrap text-sm">
          <span className="text-xs font-bold text-muted">生徒の説明: </span>
          {c.note}
        </p>
      )}
      {c.reply && (
        <p className="mt-2 whitespace-pre-wrap text-sm">
          <span className="text-xs font-bold text-muted">生徒への返事: </span>
          {c.reply}
        </p>
      )}
      <details className="mt-2">
        <summary className="cursor-pointer text-sm">申告されたコード</summary>
        <pre className="mt-1 max-h-64 overflow-auto rounded bg-base p-2 text-xs">{c.code}</pre>
      </details>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <button type="button" className="btn btn--sm" onClick={onDiff}>
          提出との差分を見る
        </button>
        {!readOnly && c.status !== 'ACCEPTED' && (
          <>
            <label className="min-w-0 flex-1 text-xs">
              <span className="mb-1 block text-muted">生徒への返事（任意。結果の画面に出ます）</span>
              <input
                className="input input--sm w-full"
                maxLength={500}
                value={reply}
                disabled={busy}
                onChange={(e) => setReply(e.target.value)}
              />
            </label>
            <button type="button" className="btn btn--primary btn--sm" disabled={busy} onClick={() => setConfirming(true)}>
              {busy ? '処理中...' : '採用して採点する'}
            </button>
            {c.status === 'PENDING' && (
              <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void decide(false)}>
                採用しない
              </button>
            )}
          </>
        )}
      </div>
      <ErrorText className="mt-2 text-xs">{error}</ErrorText>
      <ConfirmDialog
        open={confirming}
        title="申告されたコードの採用"
        message={`${who} の「${task}」の提出を、申告されたコードに差し替えて採点します。得点は下がることもあります。元のコードと得点は申告の記録に残りますが、差し替えは画面からは元に戻せません。よろしいですか？`}
        confirmLabel="採用して採点する"
        tone="primary"
        onConfirm={() => {
          setConfirming(false);
          void decide(true);
        }}
        onCancel={() => setConfirming(false)}
      />
    </li>
  );
}
