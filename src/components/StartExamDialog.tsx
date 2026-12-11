import { useRef } from 'react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { LANGUAGE_LABEL } from '../lib/language';
import type { StudentExamSummary } from '../types/student';

// Shown when a student presses 受験する / もう一度受験する, before the attempt
// (and its countdown) starts: what they're about to start, how long it runs,
// how the exam ends, and what the page records. Starting is the only way to
// begin an attempt from the dashboard, so nobody starts the clock by a
// mis-click without seeing the conditions.

interface StartExamDialogProps {
  exam: StudentExamSummary | null; // null = closed
  starting: boolean;
  onStart: () => void;
  onCancel: () => void;
}

function formatTime(date: Date): string {
  return date.toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function StartExamDialog({ exam, starting, onStart, onCancel }: StartExamDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useDialogFocus(exam !== null, dialogRef, onCancel, cancelRef);
  if (!exam) return null;

  // Estimated end if started now (the server's deadline may also include a
  // personal time extension, which the student list doesn't carry).
  const byLimit = new Date(Date.now() + exam.timeLimitMinutes * 60_000);
  const closesAt = exam.closesAt ? new Date(exam.closesAt) : null;
  const cutByClose = closesAt !== null && closesAt < byLimit;
  const attemptNumber = exam.attemptsUsed + 1;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        tabIndex={-1}
        aria-label="キャンセル"
        onClick={onCancel}
        className="absolute inset-0 bg-black/40"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="start-exam-title"
        className="relative max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg border border-mp-border bg-mp-surface p-5 shadow-xl"
      >
        <h2 id="start-exam-title" className="mb-1 text-base font-bold text-mp-fg">
          「{exam.title}」を開始します
        </h2>
        {exam.description && <p className="mb-3 text-sm text-mp-muted">{exam.description}</p>}

        <dl className="mb-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded border border-mp-border bg-mp-bg p-3 text-sm">
          <dt className="text-mp-muted">制限時間</dt>
          <dd>
            <strong>{exam.timeLimitMinutes}分</strong>（「開始する」を押した時点から数えます）
          </dd>
          <dt className="text-mp-muted">終了の目安</dt>
          <dd>
            {formatTime(cutByClose ? closesAt! : byLimit)}
            {cutByClose && (
              <span className="block text-xs font-bold text-mp-orange">
                受付終了の時刻が先に来るため、制限時間より早く終了します。
              </span>
            )}
          </dd>
          <dt className="text-mp-muted">問題</dt>
          <dd>
            {exam.taskCount}問・合計 {exam.totalPoints}点（{exam.languages.map((l) => LANGUAGE_LABEL[l]).join('・')}）
          </dd>
          <dt className="text-mp-muted">受験回数</dt>
          <dd>
            {exam.maxAttempts === null ? `${attemptNumber}回目（上限なし）` : `${attemptNumber}回目 / ${exam.maxAttempts}回まで`}
          </dd>
        </dl>

        <h3 className="mb-1 text-sm font-bold">注意</h3>
        <ul className="mb-4 list-disc space-y-1 pl-5 text-sm text-mp-muted">
          <li>開始すると、ページを閉じても時間は進みます。</li>
          <li>解答はこまめに「下書き保存」してください。採点されるのは、最終提出したときの下書きです。</li>
          <li>制限時間になると、その時点の下書きが自動で提出されます。</li>
          <li>「試験を提出する」から最終提出した後は、修正・再提出はできません。</li>
          <li>解答中のキー入力数・貼り付けの回数・各問題に取り組んだ時間が記録され、先生が確認できます。</li>
        </ul>

        <div className="flex items-center justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            className="rounded border border-mp-border bg-mp-bg px-3 py-1.5 text-sm hover:bg-mp-surface-hover"
          >
            キャンセル
          </button>
          <button
            type="button"
            onClick={onStart}
            disabled={starting}
            className="rounded bg-mp-cyan px-4 py-1.5 text-sm font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
          >
            {starting ? '開始しています...' : '開始する'}
          </button>
        </div>
      </div>
    </div>
  );
}
