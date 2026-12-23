import { useState } from 'react';
import { setSubmissionFeedback } from '../../api/exams';
import { ApiError } from '../../api/client';
import type { FeedbackDrafts } from '../../hooks/useFeedbackDrafts';
import { ErrorText } from '../ErrorText';

// The teacher's comment on one submission — the student sees it under that
// task on their result page. Read-only viewers see it without the form. The
// text being written lives in the page (useFeedbackDrafts).
export function FeedbackEditor({
  examId,
  submissionId,
  taskId,
  saved: savedComment,
  feedback,
  readOnly,
  label,
  onSaved,
}: {
  examId: string;
  submissionId: string;
  taskId: string;
  saved: string | null;
  feedback: FeedbackDrafts;
  readOnly: boolean;
  label: string;
  onSaved: (comment: string | null) => void;
}) {
  const saved = savedComment ?? '';
  const text = feedback.drafts[submissionId] ?? saved;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);
  const dirty = text.trim() !== saved;
  const used = feedback.usedFor(taskId).filter((c) => c !== saved);

  function setText(next: string) {
    feedback.setDraft(submissionId, next === saved ? null : next);
  }

  if (readOnly) {
    return saved ? (
      <p className="mb-2 whitespace-pre-wrap text-xs">
        <span className="font-bold text-muted">生徒へのコメント: </span>
        {saved}
      </p>
    ) : null;
  }

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      const { feedback: comment } = await setSubmissionFeedback(examId, submissionId, text);
      feedback.setDraft(submissionId, null);
      if (comment) feedback.noteUsed(taskId, comment);
      onSaved(comment);
      setFlash(true);
      setTimeout(() => setFlash(false), 2000);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'コメントの保存に失敗しました。');
    } finally {
      setSaving(false);
    }
  }

  const id = `feedback-${submissionId}`;
  return (
    <div className="mb-2">
      <label htmlFor={id} className="mb-1 block text-xs font-bold text-muted">
        生徒へのコメント（結果画面に表示）
      </label>
      <textarea
        id={id}
        aria-label={label}
        rows={2}
        maxLength={2000}
        disabled={saving}
        className="input w-full text-sm"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="例: 境界値（0 のとき）の扱いを見直しましょう。"
      />
      <div className="mt-1 flex items-center gap-2">
        <button
          type="button"
          className="btn btn--sm"
          disabled={saving || !dirty}
          onClick={() => void handleSave()}
        >
          {saving ? '保存中...' : 'コメントを保存'}
        </button>
        {used.length > 0 && (
          <select
            aria-label="これまでのコメントから選ぶ"
            className="input input--sm max-w-xs"
            value=""
            disabled={saving}
            onChange={(e) => setText(text.trim() ? `${text.trimEnd()}\n${e.target.value}` : e.target.value)}
          >
            <option value="">これまでのコメントから選ぶ…</option>
            {used.map((c) => (
              <option key={c} value={c}>
                {c.length > 40 ? `${c.slice(0, 40)}…` : c}
              </option>
            ))}
          </select>
        )}
        {dirty && <span className="text-xs font-bold text-warning">● 未保存</span>}
        {!dirty && flash && <span className="text-xs font-bold text-success">保存しました</span>}
        <ErrorText className="text-xs">{error}</ErrorText>
      </div>
    </div>
  );
}
