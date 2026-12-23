import { useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import { addExamEditor, removeExamEditor, transferExam } from '../../api/exams';
import { ConfirmDialog } from '../ConfirmDialog';
import type { ExamTeacher } from '../../types/exam';

interface Props {
  examId: string;
  createdBy: ExamTeacher;
  editors: ExamTeacher[];
  canManage: boolean;
  onChange: (editors: ExamTeacher[]) => void;
  // The creator changed: who may do what changed with it.
  onTransferred: () => void;
}

function teacherLabel(t: ExamTeacher): string {
  return t.displayName === t.studentNumber ? t.studentNumber : `${t.displayName}（${t.studentNumber}）`;
}

// Who may edit this exam: its creator and co-editors (plus administrators,
// not listed). The creator or an administrator adds / removes co-editors.
export function ExamEditorsPanel({ examId, createdBy, editors, canManage, onChange, onTransferred }: Props) {
  const [studentNumber, setStudentNumber] = useState('');
  const [successor, setSuccessor] = useState<ExamTeacher | null>(null);
  const [keepAsEditor, setKeepAsEditor] = useState(true);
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

  async function handleTransfer() {
    if (!successor) return;
    const next = successor;
    setSuccessor(null);
    setBusy(true);
    setError(null);
    try {
      await transferExam(examId, next.studentNumber, keepAsEditor);
      onTransferred();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '作成者を変更できませんでした。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <ul className="mb-3 space-y-1.5 text-sm">
        <li>
          <span className="badge badge--accent mr-2 text-xs">作成者</span>
          {teacherLabel(createdBy)}
        </li>
        {editors.map((editor) => (
          <li key={editor.id} className="flex items-center gap-2">
            <span className="rounded border border-default px-1.5 py-0.5 text-xs text-muted">共同担当</span>
            {teacherLabel(editor)}
            {canManage && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setSuccessor(editor)}
                aria-label={`${teacherLabel(editor)} を作成者にする`}
                className="btn btn--outline btn--xs text-muted text-xs font-normal px-1.5"
              >
                作成者にする
              </button>
            )}
            {canManage && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRemove(editor)}
                aria-label={`共同担当者 ${teacherLabel(editor)} を外す`}
                className="btn btn--outline btn--xs text-muted text-xs font-normal px-1.5"
              >
                外す
              </button>
            )}
          </li>
        ))}
      </ul>
      {canManage && (
        <form onSubmit={handleAdd} className="flex flex-wrap items-center gap-2">
          <label htmlFor="exam-editor-number" className="text-sm text-muted">
            共同担当者を追加（教員の学籍番号）
          </label>
          <input
            id="exam-editor-number"
            value={studentNumber}
            onChange={(e) => setStudentNumber(e.target.value)}
            className="input input--sm w-40"
          />
          <button
            type="submit"
            disabled={busy || !studentNumber.trim()}
            className="btn btn--sunken btn--sm text-sm"
          >
            追加
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      )}
      <ConfirmDialog
        open={successor !== null}
        title="作成者を変更"
        message={
          successor
            ? `この試験の作成者を ${teacherLabel(createdBy)} から ${teacherLabel(successor)} に変更します。共同担当者を変更できるのは、新しい作成者と管理者になります。よろしいですか？`
            : ''
        }
        confirmLabel="変更する"
        tone="primary"
        onConfirm={() => void handleTransfer()}
        onCancel={() => setSuccessor(null)}
      >
        <label className="mb-4 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={keepAsEditor} onChange={(e) => setKeepAsEditor(e.target.checked)} />
          {teacherLabel(createdBy)} を共同担当者として残す
        </label>
      </ConfirmDialog>
    </div>
  );
}
