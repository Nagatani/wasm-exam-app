import { useEffect, useState } from 'react';
import { listExams } from '../../api/exams';
import { duplicateTask } from '../../api/tasks';
import { ApiError } from '../../api/client';
import type { ExamSummary } from '../../types/exam';
import { ConfirmDialog } from '../ConfirmDialog';

/** 別の試験へコピー: choose one of the other exams the teacher may edit. */
export function CopyTaskDialog({
  task,
  examId,
  onClose,
  onCopied,
}: {
  task: { id: string; title: string };
  examId: string;
  onClose: () => void;
  onCopied: (target: { id: string; title: string }) => void;
}) {
  const [exams, setExams] = useState<ExamSummary[] | null>(null);
  const [targetId, setTargetId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);

  useEffect(() => {
    listExams()
      .then(({ exams }) => setExams(exams.filter((e) => e.canEdit && !e.courseArchived && e.id !== examId)))
      .catch((err) => setError(err instanceof ApiError ? err.message : '試験の一覧を取得できませんでした。'));
  }, [examId]);

  async function copy() {
    const target = exams?.find((e) => e.id === targetId);
    if (!target) {
      setError('コピー先を選んでください。');
      return;
    }
    if (copying) return;
    setCopying(true);
    try {
      await duplicateTask(task.id, target.id);
      onCopied(target);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '問題をコピーできませんでした。');
      setCopying(false);
    }
  }

  return (
    <ConfirmDialog
      open
      tone="primary"
      title="別の試験へコピー"
      message={`「${task.title}」を、テストケース・解答例ごと、選んだ試験・演習の末尾に追加します。`}
      confirmLabel={copying ? 'コピー中...' : 'コピーする'}
      onConfirm={() => void copy()}
      onCancel={onClose}
    >
      <div className="mb-4">
        <label className="field-label" htmlFor="copy-target">
          コピー先
        </label>
        <select
          id="copy-target"
          className="input w-full"
          value={targetId}
          disabled={exams === null}
          onChange={(e) => {
            setTargetId(e.target.value);
            setError(null);
          }}
        >
          <option value="">{exams === null ? '読み込み中...' : '（選んでください）'}</option>
          {exams?.map((e) => (
            <option key={e.id} value={e.id}>
              {e.title}
              {e.mode === 'PRACTICE' ? '（演習）' : ''}
            </option>
          ))}
        </select>
        {exams?.length === 0 && <p className="mt-1 text-xs text-muted">編集できる試験・演習がほかにありません。</p>}
        {error && (
          <p role="alert" className="mt-1 text-xs text-danger">
            {error}
          </p>
        )}
      </div>
    </ConfirmDialog>
  );
}
