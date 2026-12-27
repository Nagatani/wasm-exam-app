import { useState } from 'react';
import { ApiError } from '../../api/client';
import { exportExams } from '../../api/exams';
import type { ExamSummary } from '../../types/exam';
import { ConfirmDialog } from '../ConfirmDialog';
import { ErrorText } from '../ErrorText';

// The server takes no more in one file (server/src/lib/taskPortable.ts).
const MAX_EXAMS = 200;

/** Writes the chosen exams and practice sets to one JSON file. Mount it only while open. */
export function ExportExamsDialog({
  exams,
  onClose,
}: {
  /** The list as it is filtered on the page. */
  exams: ExamSummary[];
  onClose: () => void;
}) {
  const [chosen, setChosen] = useState(() => new Set(exams.map((e) => e.id)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tooMany = chosen.size > MAX_EXAMS;

  async function run() {
    setBusy(true);
    setError(null);
    try {
      await exportExams([...chosen]);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'エクスポートに失敗しました。');
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      open
      title="試験・演習をエクスポート"
      message="選んだ試験・演習を、設定・問題・テストケース・解答例・画像ごと1つの JSON ファイルに書き出します。生徒の成績や提出は入りません。解答例・非公開のテストケース・開始の合言葉が入るので、生徒の手に渡らないように扱ってください。"
      confirmLabel={busy ? '書き出し中...' : `${chosen.size}件を書き出す`}
      confirmDisabled={busy || chosen.size === 0 || tooMany}
      tone="primary"
      onConfirm={() => void run()}
      onCancel={onClose}
    >
      <div className="mb-1 flex gap-3 text-xs">
        <button type="button" className="link" onClick={() => setChosen(new Set(exams.map((e) => e.id)))}>
          すべて選ぶ
        </button>
        <button type="button" className="link" onClick={() => setChosen(new Set())}>
          すべて外す
        </button>
      </div>
      <fieldset className="mb-3 max-h-60 overflow-y-auto">
        <legend className="field-label">書き出す試験・演習（一覧で絞り込んだもの）</legend>
        {exams.map((exam) => (
          <label key={exam.id} className="flex items-center gap-2 py-1 text-sm">
            <input
              type="checkbox"
              checked={chosen.has(exam.id)}
              onChange={(e) => {
                const next = new Set(chosen);
                if (e.target.checked) next.add(exam.id);
                else next.delete(exam.id);
                setChosen(next);
              }}
            />
            <span className="min-w-0 break-words">
              {exam.title}
              <span className="ml-2 text-xs text-muted">
                {exam.mode === 'PRACTICE' ? '演習' : '試験'}
                {exam.courseName ? `・${exam.courseName}` : ''}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      {tooMany && <p className="mb-3 text-xs text-caution">一度に書き出せるのは{MAX_EXAMS}件までです。</p>}
      <ErrorText className="mb-3 text-sm">{error}</ErrorText>
    </ConfirmDialog>
  );
}
