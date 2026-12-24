import { useState } from 'react';
import {
  SIGNAL_GROUP_LABEL,
  signalHelp,
  signalKeys,
  SIGNALS,
  type AttemptSignal,
  type SignalGroup,
} from '../../shared/attemptSignals.js';
import { ApiError } from '../api/client';
import { updateSignalReview } from '../api/exams';
import type { FeedbackDrafts } from '../hooks/useFeedbackDrafts';
import { openSignals, signalCounts, SIGNAL_GROUPS, SIGNAL_KINDS, type SignalFilter } from '../lib/attemptSignalsView';
import { formatDateTime } from '../lib/datetime';
import type { SignalReview } from '../types/exam';
import { ErrorText } from './ErrorText';
import { FeedbackEditor } from './examResults/FeedbackEditor';
import { HelpPopover } from './HelpPopover';

// 気になる点 (shared/attemptSignals.js) for teachers: 要確認 = the answer may
// not be the student's own work, 支援 = they may need help. Shared by an
// exam's results, 演習の状況, 成績一覧 and a student's record.

const BADGE: Record<SignalGroup, string> = { CHECK: 'badge--warning', SUPPORT: 'badge--accent' };

/** A table cell's form: a badge per group, what it is about as a tooltip. */
export function SignalBadges({ signals }: { signals: AttemptSignal[] }) {
  // The badges are `relative` so their hidden text scrolls with the table.
  if (signals.length > 0 && signals.every((s) => s.reviewed)) {
    return <span className="badge relative mr-1 text-xs">確認済み</span>;
  }
  return SIGNAL_GROUPS.map((group) => {
    const own = openSignals(signals, group);
    if (own.length === 0) return null;
    const text = own.map((s) => `${SIGNALS[s.kind].label}：${s.detail}`).join('\n');
    return (
      <span key={group} className={`badge ${BADGE[group]} relative mr-1 text-xs`} title={text}>
        {SIGNAL_GROUP_LABEL[group]}
        <span aria-hidden="true"> {own.length}</span>
        <span className="sr-only">：{text}</span>
      </span>
    );
  });
}

/** Every mark with its figures; `action` adds a control to each. */
export function SignalList({
  signals,
  review,
  label,
  action,
}: {
  signals: AttemptSignal[];
  review: SignalReview | null;
  label: string;
  action?: (signal: AttemptSignal) => React.ReactNode;
}) {
  return (
    <>
      {signals.length > 0 && (
        <ul aria-label={label} className="space-y-1 text-xs">
          {SIGNAL_KINDS.flatMap((kind) => signals.filter((s) => s.kind === kind)).map((s) => {
            const { group, label: name } = SIGNALS[s.kind];
            return (
              <li key={s.kind} className="flex flex-wrap items-center gap-1">
                <span className={`badge ${s.reviewed ? '' : BADGE[group]}`}>{SIGNAL_GROUP_LABEL[group]}</span>
                <span className={s.reviewed ? 'text-muted' : ''}>
                  <span className="font-bold">{name}</span>
                  <span className="text-muted">：{s.detail}</span>
                </span>
                {s.reviewed && <span className="font-bold text-success">✓ 確認済み</span>}
                {action?.(s)}
              </li>
            );
          })}
        </ul>
      )}
      {review && (
        <p className="mt-1 text-xs text-muted">
          最後の確認：{review.reviewedBy ?? '（削除されたアカウント）'}（{formatDateTime(review.reviewedAt)}）
        </p>
      )}
    </>
  );
}

/** A student's marks, to look into: 確認済み per mark, and a note among the teachers. */
export function SignalPanel({
  examId,
  student,
  attemptId,
  feedback,
  readOnly,
  onChanged,
}: {
  examId: string;
  student: { id: string; displayName: string; signals: AttemptSignal[]; signalReview: SignalReview | null };
  // null = a practice set.
  attemptId: string | null;
  feedback: FeedbackDrafts;
  readOnly: boolean;
  onChanged: () => Promise<void> | void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { signals, signalReview: review } = student;
  // A note outlives its marks (a regrade can take them away).
  if (signals.length === 0 && !review) return null;

  async function mark(signal: AttemptSignal) {
    setSaving(true);
    setError(null);
    try {
      const keys = signalKeys(signal);
      await updateSignalReview(examId, student.id, { attemptId, ...(signal.reviewed ? { remove: keys } : { add: keys }) });
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '保存に失敗しました。');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label={`${student.displayName}の気になる点の確認`} className="mb-4">
      <p className="field-label field-label--sm">気になる点</p>
      <SignalList
        signals={signals}
        review={review}
        label={`${student.displayName}の気になる点`}
        action={
          readOnly
            ? undefined
            : (s) => (
                <button
                  type="button"
                  className="btn btn--xs"
                  disabled={saving}
                  aria-label={`「${SIGNALS[s.kind].label}」${s.reviewed ? 'の確認済みを取り消す' : 'を確認済みにする'}`}
                  onClick={() => void mark(s)}
                >
                  {s.reviewed ? '取り消す' : '確認済みにする'}
                </button>
              )
        }
      />
      <ErrorText className="mt-1 text-xs">{error}</ErrorText>
      <div className="mt-2">
        <FeedbackEditor
          targetId={`signals:${attemptId ?? student.id}`}
          save={async (note) => {
            await updateSignalReview(examId, student.id, { attemptId, note });
            await onChanged();
            return { feedback: note.trim() || null };
          }}
          heading="確認のメモ"
          saveLabel="メモを保存"
          shownOn="教員の画面だけ"
          placeholder="例：本人に説明してもらい、自分で書いたことを確認した。"
          taskId="signals"
          saved={review?.note || null}
          feedback={feedback}
          readOnly={readOnly}
          label={`${student.displayName}の確認のメモ`}
          onSaved={() => {}}
        />
      </div>
    </section>
  );
}

/** How many students carry each mark; a press shows only them. */
export function SignalOverview({
  students,
  value,
  onChange,
  practice = false,
}: {
  students: { signals: AttemptSignal[] }[];
  value: SignalFilter;
  onChange: (signal: SignalFilter) => void;
  practice?: boolean;
}) {
  const counts = signalCounts(students);
  const chip = (key: Exclude<SignalFilter, 'all'>, label: string) => (
    <button
      key={key}
      type="button"
      aria-pressed={value === key}
      disabled={counts[key] === 0 && value !== key}
      onClick={() => onChange(value === key ? 'all' : key)}
      className={`btn btn--sm ${value === key ? 'btn--primary' : ''}`}
    >
      {label} {counts[key]}人
    </button>
  );
  return (
    <div role="group" aria-label="気になる点で絞り込み" className="card card--compact mb-3 space-y-2">
      <h3 className="card__title">気になる点</h3>
      <p className="text-xs text-muted">
        操作の記録と{practice ? '提出の判定' : '採点結果'}から自動で付けた目安です。不正の証拠ではなく、得点にも影響しません。提出コードを読み、本人に確かめてから判断してください。
      </p>
      {SIGNAL_GROUPS.map((group) => (
        <div key={group} className="flex flex-wrap items-center gap-2 text-xs">
          {chip(group, SIGNAL_GROUP_LABEL[group])}
          <HelpPopover label={`${SIGNAL_GROUP_LABEL[group]}の付く条件`} text={signalHelp(group, practice)} />
          {SIGNAL_KINDS.filter((kind) => SIGNALS[kind].group === group && (counts[kind] > 0 || value === kind)).map((kind) =>
            chip(kind, SIGNALS[kind].label),
          )}
        </div>
      ))}
      {(counts.REVIEWED > 0 || value === 'REVIEWED') && <div className="text-xs">{chip('REVIEWED', '確認済み')}</div>}
    </div>
  );
}
