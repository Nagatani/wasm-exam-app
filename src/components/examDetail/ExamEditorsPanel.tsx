import { useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import { addExamEditor, removeExamEditor } from '../../api/exams';
import type { ExamTeacher } from '../../types/exam';

interface Props {
  examId: string;
  createdBy: ExamTeacher;
  editors: ExamTeacher[];
  canManage: boolean;
  onChange: (editors: ExamTeacher[]) => void;
}

function teacherLabel(t: ExamTeacher): string {
  return t.displayName === t.studentNumber ? t.studentNumber : `${t.displayName}（${t.studentNumber}）`;
}

// Who may edit this exam: its creator and co-editors (plus administrators,
// not listed). The creator or an administrator adds / removes co-editors.
export function ExamEditorsPanel({ examId, createdBy, editors, canManage, onChange }: Props) {
  const [studentNumber, setStudentNumber] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    const number = studentNumber.trim();
    if (!number) return;
    setBusy(true);
    setError(null);
    try {
      const { editor } = await addExamEditor(examId, number);
      if (!editors.some((x) => x.id === editor.id)) onChange([...editors, editor]);
      setStudentNumber('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '共同担当者を追加できませんでした。');
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove(editor: ExamTeacher) {
    setBusy(true);
    setError(null);
    try {
      await removeExamEditor(examId, editor.id);
      onChange(editors.filter((x) => x.id !== editor.id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '共同担当者を外せませんでした。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="exam-editors-heading" className="mb-6 rounded-lg border border-mp-border bg-mp-surface p-4">
      <h2 id="exam-editors-heading" className="mb-2 text-sm font-bold text-mp-muted">
        担当教員
      </h2>
      <ul className="mb-2 space-y-1 text-sm">
        <li>
          <span className="mr-2 rounded bg-mp-cyan/15 px-1.5 py-0.5 text-xs font-semibold text-mp-cyan">作成者</span>
          {teacherLabel(createdBy)}
        </li>
        {editors.map((editor) => (
          <li key={editor.id} className="flex items-center gap-2">
            <span className="rounded border border-mp-border px-1.5 py-0.5 text-xs text-mp-muted">共同担当</span>
            {teacherLabel(editor)}
            {canManage && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRemove(editor)}
                aria-label={`共同担当者 ${teacherLabel(editor)} を外す`}
                className="rounded border border-mp-border px-1.5 py-0.5 text-xs text-mp-muted hover:border-mp-red/50 hover:text-mp-red disabled:opacity-50"
              >
                外す
              </button>
            )}
          </li>
        ))}
      </ul>
      <p className="mb-2 text-xs text-mp-muted">
        編集できるのは作成者・共同担当者・管理者です。ほかの教員は閲覧だけできます。
      </p>
      {canManage && (
        <form onSubmit={handleAdd} className="flex flex-wrap items-center gap-2">
          <label htmlFor="exam-editor-number" className="text-sm text-mp-muted">
            共同担当者を追加（教員の学籍番号）
          </label>
          <input
            id="exam-editor-number"
            value={studentNumber}
            onChange={(e) => setStudentNumber(e.target.value)}
            className="w-40 rounded border border-mp-border bg-mp-bg px-2 py-1 text-sm text-mp-fg"
          />
          <button
            type="submit"
            disabled={busy || !studentNumber.trim()}
            className="rounded border border-mp-border bg-mp-bg px-3 py-1 text-sm font-bold hover:bg-mp-surface-hover disabled:opacity-50"
          >
            追加
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-mp-red">
          {error}
        </p>
      )}
    </section>
  );
}
