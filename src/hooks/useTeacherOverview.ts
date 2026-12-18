import { useCallback, useEffect, useState } from 'react';
import { getTeacherDashboard, listExams } from '../api/exams';
import { ApiError } from '../api/client';
import type { ExamSummary, TeacherDashboardSummary } from '../types/exam';

/**
 * What the teacher's dashboard, 試験・演習 and クラスの状況 pages share: every
 * exam / practice set the teacher can see and the per-course summary.
 * `reload()` refetches both (after a create, duplicate or import).
 */
export function useTeacherOverview() {
  const [exams, setExams] = useState<ExamSummary[]>([]);
  const [dashboard, setDashboard] = useState<TeacherDashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [{ exams }, dash] = await Promise.all([listExams(), getTeacherDashboard()]);
      setExams(exams);
      setDashboard(dash);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '試験一覧の取得に失敗しました。');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { exams, dashboard, loading, error, reload };
}
