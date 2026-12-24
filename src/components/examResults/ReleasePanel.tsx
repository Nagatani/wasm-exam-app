import { useState } from 'react';
import { updateExam } from '../../api/exams';
import { ApiError } from '../../api/client';
import type { ExamResults } from '../../types/exam';
import { ConfirmDialog } from '../ConfirmDialog';
import { ErrorText } from '../ErrorText';

type Action = 'return' | 'release' | 'hide';

/**
 * What the students see of the results, on the 成績 page itself: 返却 of held
 * scores and the release of each task's detail. The model solutions stay with
 * the 設定 tab.
 */
export function ReleasePanel({
  exam,
  unsettled,
  onChanged,
}: {
  exam: ExamResults['exam'] & { canEdit?: boolean };
  // Why the scores may still change (empty = nothing left to do).
  unsettled: string[];
  onChanged: () => void | Promise<void>;
}) {
  const [asked, setAsked] = useState<Action | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function apply(action: Action) {
    setAsked(null);
    setSaving(true);
    setError(null);
    try {
      await updateExam(
        exam.id,
        action === 'return'
          ? { scoresHeld: false, expected: { scoresHeld: true } }
          : action === 'release'
            ? { resultsReleased: true, expected: { resultsReleased: false } }
            : {
                resultsReleased: false,
                solutionsReleased: false,
                expected: { resultsReleased: true, solutionsReleased: exam.solutionsReleased },
              },
      );
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '公開状態の変更に失敗しました。');
    } finally {
      setSaving(false);
    }
  }

  const button = (action: Action, label: string, primary = false) =>
    exam.canEdit && (
      <button
        type="button"
        className={`btn btn--sm ${primary ? 'btn--primary' : ''}`}
        disabled={saving}
        onClick={() => setAsked(action)}
      >
        {label}
      </button>
    );

  return (
    <section aria-label="生徒への公開" className={`callout ${exam.scoresHeld ? 'callout--warning' : 'callout--accent'} mb-4 px-3 py-2 text-sm`}>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <span className="flex flex-wrap items-center gap-2">
          <span>
            得点と判定：<strong>{exam.scoresHeld ? '返却待ち（生徒には見えません）' : '生徒に表示中'}</strong>
          </span>
          {exam.scoresHeld && button('return', '得点を返却する', true)}
        </span>
        <span className="flex flex-wrap items-center gap-2">
          <span>
            結果の詳細：
            <strong>
              {!exam.resultsReleased ? '未公開' : exam.scoresHeld ? '返却と同時に公開' : '公開中'}
              {exam.resultsReleased && exam.solutionsReleased && '（解答例も）'}
            </strong>
          </span>
          {exam.resultsReleased ? button('hide', '非公開に戻す') : button('release', '詳細を公開する')}
        </span>
      </div>
      <ErrorText className="mt-1">{error}</ErrorText>
      <ConfirmDialog
        open={asked === 'return'}
        title="得点を返却する"
        message={`${unsettled.length > 0 ? `点数がまだ変わる可能性があります：${unsettled.join('、')}。\n\n` : ''}合計点・問題ごとの判定と得点・コメントが、生徒に見えるようになります。`}
        confirmLabel="返却する"
        onConfirm={() => void apply('return')}
        onCancel={() => setAsked(null)}
      />
      <ConfirmDialog
        open={asked === 'release'}
        title="結果の詳細を公開する"
        message="生徒が、問題ごとに自分の提出コードとテストケースごとの判定を見られるようになります。非公開テストケースの入力と期待出力は表示しません。"
        confirmLabel="公開する"
        onConfirm={() => void apply('release')}
        onCancel={() => setAsked(null)}
      />
      <ConfirmDialog
        open={asked === 'hide'}
        title="結果の詳細を非公開に戻す"
        message={`生徒は、問題ごとの詳細${exam.solutionsReleased ? 'と解答例' : ''}を見られなくなります。`}
        confirmLabel="非公開に戻す"
        onConfirm={() => void apply('hide')}
        onCancel={() => setAsked(null)}
      />
    </section>
  );
}
