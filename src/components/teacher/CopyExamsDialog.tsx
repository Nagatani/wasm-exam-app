import { useEffect, useState } from 'react';
import { ApiError } from '../../api/client';
import { copyCourseExams, listCourses } from '../../api/courses';
import type { CourseDetail, CourseSummary } from '../../types/course';
import { ConfirmDialog } from '../ConfirmDialog';
import { ErrorText } from '../ErrorText';

/**
 * Copy a class's exams and practice sets into another class, e.g. the new
 * year's. Mount it only while open.
 */
export function CopyExamsDialog({
  course,
  onCopied,
  onCancel,
}: {
  course: Pick<CourseDetail, 'id' | 'name' | 'exams'>;
  onCopied: (count: number, target: CourseSummary) => void;
  onCancel: () => void;
}) {
  const [targets, setTargets] = useState<CourseSummary[] | null>(null);
  const [targetId, setTargetId] = useState('');
  const [chosen, setChosen] = useState(() => new Set(course.exams.map((e) => e.id)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listCourses()
      .then(({ courses }) => setTargets(courses.filter((c) => c.id !== course.id && !c.archivedAt)))
      .catch((err) => setError(err instanceof ApiError ? err.message : 'クラス一覧の取得に失敗しました。'));
  }, [course.id]);

  const target = targets?.find((c) => c.id === targetId);

  async function copy() {
    if (!target || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { copied } = await copyCourseExams(course.id, target.id, [...chosen]);
      onCopied(copied, target);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '複製できませんでした。');
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      open
      title="試験・演習を別のクラスへ複製"
      message={`「${course.name}」の試験・演習を、問題・テストケース・解答例ごと別のクラスへ複製します。複製は非公開で、公開日時は空になります。生徒の成績は複製されません。`}
      confirmLabel={busy ? '複製中...' : `${chosen.size}件を複製する`}
      confirmDisabled={!target || chosen.size === 0 || busy}
      tone="primary"
      onConfirm={() => void copy()}
      onCancel={onCancel}
    >
      <label htmlFor="copy-exams-target" className="field-label">
        複製先のクラス
      </label>
      <select
        id="copy-exams-target"
        className="input mb-3 w-full"
        value={targetId}
        onChange={(e) => setTargetId(e.target.value)}
      >
        <option value="">選んでください</option>
        {(targets ?? []).map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
            {c.term ? `（${c.term}）` : ''}
          </option>
        ))}
      </select>
      {targets?.length === 0 && (
        <p className="mb-3 text-xs text-caution">ほかのクラスがありません。先に新しいクラスを作成してください。</p>
      )}
      <fieldset className="mb-3 max-h-60 overflow-y-auto">
        <legend className="field-label">複製する試験・演習</legend>
        {course.exams.map((exam) => (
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
            {exam.title}
            <span className="text-xs text-muted">{exam.mode === 'PRACTICE' ? '演習' : '試験'}</span>
          </label>
        ))}
      </fieldset>
      <ErrorText className="mb-3 text-sm">{error}</ErrorText>
    </ConfirmDialog>
  );
}
