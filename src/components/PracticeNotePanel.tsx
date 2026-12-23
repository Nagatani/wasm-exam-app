import { useEffect, useState } from 'react';
import { getPracticeNote, savePracticeNote } from '../api/practice';
import { ApiError } from '../api/client';
import { ErrorText } from './ErrorText';

// The student's own note on a practice task (つまずいたところ・気づいたこと),
// saved on the server so it follows them to another PC; only they read it.
// Typing here is never counted in the editor metrics (it isn't the editor).
export function PracticeNotePanel({ taskId }: { taskId: string }) {
  const [saved, setSaved] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getPracticeNote(taskId)
      .then(({ note }) => {
        if (cancelled) return;
        setSaved(note);
        setText(note);
      })
      .catch(() => {
        if (!cancelled) setError('メモを読み込めませんでした。');
      });
    return () => {
      cancelled = true;
    };
  }, [taskId]);

  if (saved === null && !error) return null;
  const dirty = saved !== null && text.trim() !== saved.trim();

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      const { note } = await savePracticeNote(taskId, text);
      setSaved(note);
      setText(note);
      setFlash(true);
      setTimeout(() => setFlash(false), 2000);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'メモを保存できませんでした。');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <label htmlFor={`practice-note-${taskId}`} className="mb-2 mt-4 block text-sm font-bold text-muted">
        自分用メモ
      </label>
      <textarea
        id={`practice-note-${taskId}`}
        rows={3}
        maxLength={5000}
        className="input w-full text-sm"
        placeholder="つまずいたところ、気づいたことなど（自分だけが見られます）"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="mt-1 flex items-center gap-2">
        <button
          type="button"
          className="btn btn--sm"
          disabled={saving || !dirty}
          onClick={() => void handleSave()}
        >
          {saving ? '保存中...' : 'メモを保存'}
        </button>
        {dirty && <span className="text-xs font-bold text-warning">● 未保存</span>}
        {!dirty && flash && <span className="text-xs font-bold text-success">保存しました</span>}
        <ErrorText className="text-xs">{error}</ErrorText>
      </div>
    </div>
  );
}
