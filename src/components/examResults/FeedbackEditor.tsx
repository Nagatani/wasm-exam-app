import { useState } from 'react';
import { setSubmissionFeedback } from '../../api/exams';
import { ApiError } from '../../api/client';

// The teacher's comment on one submission — the student sees it under that
// task on their result page. Read-only viewers see it without the form.
export function FeedbackEditor({
  examId,
  submissionId,
  initial,
  readOnly,
  label,
  onSaved,
}: {
  examId: string;
  submissionId: string;
  initial: string | null;
  readOnly: boolean;
  label: string;
  /** The parent's copy must follow: this form is remounted from it when the row is reopened. */
  onSaved: (feedback: string | null) => void;
}) {
  const [saved, setSaved] = useState(initial ?? '');
  const [text, setText] = useState(initial ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);
  const dirty = text.trim() !== saved;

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
      const { feedback } = await setSubmissionFeedback(examId, submissionId, text);
      setSaved(feedback ?? '');
      setText(feedback ?? '');
      onSaved(feedback);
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
        {dirty && <span className="text-xs font-bold text-warning">● 未保存</span>}
        {!dirty && flash && <span className="text-xs font-bold text-success">保存しました</span>}
        {error && <span className="text-xs text-danger">{error}</span>}
      </div>
    </div>
  );
}
