import { useState } from 'react';
import { ApiError } from '../../api/client';
import { addExamNotice, deleteExamNotice, extendInProgress } from '../../api/exams';
import { formatTime } from '../../lib/datetime';
import type { ExamNotice, StudentResultRow } from '../../types/exam';
import { ConfirmDialog } from '../ConfirmDialog';
import { ErrorText } from '../ErrorText';
import { Section } from '../layout/Section';
import { NumberInput } from '../NumberInput';

/**
 * What a teacher can do for everyone taking the exam at once: a message on
 * their screens, and more time after an outage.
 */
export function ExamLiveTools({
  examId,
  taking,
  shown,
  notices,
  heldUntil,
  shuffled,
  onChanged,
}: {
  examId: string;
  // Taking the exam now: everyone, and those left by the filters (null: no filter).
  taking: StudentResultRow[];
  shown: StudentResultRow[] | null;
  notices: ExamNotice[];
  heldUntil: string | null;
  // Each student has the tasks in another order.
  shuffled: boolean;
  onChanged: () => Promise<unknown>;
}) {
  const [body, setBody] = useState('');
  const [minutes, setMinutes] = useState(10);
  const [onlyShown, setOnlyShown] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState('');
  if (taking.length === 0 && notices.length === 0) return null;
  const targets = onlyShown && shown ? shown : taking;

  async function act(work: () => Promise<string>) {
    setBusy(true);
    setError(null);
    setDone('');
    try {
      setDone(await work());
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '操作に失敗しました。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section title="受験中の生徒への対応" meta={`受験中 ${taking.length}人`}>
      {heldUntil && taking.length > 0 && (
        <p role="status" className="callout callout--warning mb-3 px-3 py-2 text-sm">
          サーバーが起動した直後のため、制限時間を過ぎた受験の自動提出を {formatTime(heldUntil)}{' '}
          まで待っています。止まっていた分の時間を延長する場合は、それまでに行ってください。
        </p>
      )}
      <form
        className="mb-4"
        onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            await addExamNotice(examId, body);
            setBody('');
            return '連絡を送りました。受験中の画面に30秒ほどで表示されます。';
          });
        }}
      >
        <label className="field-label field-label--sm" htmlFor="exam-notice">
          受験中の画面に出す連絡
        </label>
        <div className="flex flex-wrap items-end gap-2">
          <textarea
            id="exam-notice"
            value={body}
            maxLength={500}
            rows={2}
            onChange={(e) => setBody(e.target.value)}
            placeholder={`例：${shuffled ? '「合計の計算」' : '問題3'}の入力例2に誤りがありました。修正しました。`}
            className="input min-w-0 flex-1"
          />
          <button type="submit" className="btn" disabled={busy || !body.trim()}>
            連絡を送る
          </button>
        </div>
        {shuffled && (
          <p className="mt-1 text-xs text-muted">
            問題の順番が生徒ごとに違うため、番号ではなくタイトルで伝えてください。
          </p>
        )}
      </form>
      {notices.length > 0 && (
        <ul className="mb-4 space-y-1 text-sm" aria-label="送った連絡">
          {notices.map((n) => (
            <li key={n.id} className="flex items-start gap-2">
              <span className="text-muted">{formatTime(n.createdAt)}</span>
              <span className="min-w-0 flex-1 whitespace-pre-wrap">{n.body}</span>
              <button
                type="button"
                className="btn btn--sm"
                disabled={busy}
                aria-label={`連絡「${n.body.slice(0, 20)}」を取り消す`}
                onClick={() =>
                  void act(async () => {
                    await deleteExamNotice(examId, n.id);
                    return '連絡を取り消しました。';
                  })
                }
              >
                取り消す
              </button>
            </li>
          ))}
        </ul>
      )}
      {taking.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label htmlFor="extend-all">まとめて時間を延長</label>
          <span className="flex items-center gap-1">
            <NumberInput
              id="extend-all"
              value={minutes}
              onValueChange={setMinutes}
              integer
              min={1}
              max={600}
              className="input input--xs w-14"
            />
            分
          </span>
          {shown && (
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={onlyShown} onChange={(e) => setOnlyShown(e.target.checked)} />
              下の一覧で絞り込み中の生徒だけ
            </label>
          )}
          <button
            type="button"
            className="btn"
            disabled={busy || targets.length === 0}
            onClick={() => setConfirming(true)}
          >
            受験中の{targets.length}人を延長する
          </button>
        </div>
      )}
      <p role="status" className="mt-2 text-sm text-success">
        {done}
      </p>
      <ErrorText className="mt-2 text-sm">{error}</ErrorText>
      <ConfirmDialog
        open={confirming}
        title="まとめて時間を延長"
        message={`受験中の${targets.length}人の時間を、今の設定に加えて${minutes}分延長します。元に戻すときは、生徒ごとの「時間延長」で直します。よろしいですか？`}
        confirmLabel="延長する"
        tone="primary"
        onConfirm={() => {
          setConfirming(false);
          void act(async () => {
            const { extended } = await extendInProgress(examId, targets.map((s) => s.id), minutes);
            return `${extended}人の時間を${minutes}分延長しました。`;
          });
        }}
        onCancel={() => setConfirming(false)}
      />
    </Section>
  );
}
