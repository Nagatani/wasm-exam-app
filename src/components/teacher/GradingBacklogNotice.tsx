import { useEffect, useState } from 'react';
import { getServiceHealth, type GradingBacklog } from '../../api/admin';
import { formatRemaining } from '../../lib/examSchedule';
import { Link } from '../../lib/router';

const REFRESH_MS = 60_000;

/** On the teacher's dashboard, only while an attempt waits too long to be graded, or can't be. */
export function GradingBacklogNotice() {
  const [state, setState] = useState<{ backlog: GradingBacklog; at: number } | null>(null);

  useEffect(() => {
    const load = () =>
      getServiceHealth()
        .then(({ backlog }) => setState(backlog ? { backlog, at: Date.now() } : null))
        .catch(() => {}); // The page's own loads report a dead server.
    load();
    const id = setInterval(load, REFRESH_MS);
    return () => clearInterval(id);
  }, []);

  if (!state) return null;
  if (state.backlog.rejected > 0) {
    return (
      <p role="alert" className="callout callout--danger mb-4 text-sm text-danger">
        採点できない提出が{state.backlog.rejected}件あります。自動では解決しないため、教員の対応が必要です。{' '}
        <Link to="/teacher/admin" className="link">
          理由と対応を確認する
        </Link>
      </p>
    );
  }
  if (!state.backlog.delayed || !state.backlog.oldestSubmittedAt) return null;
  const waited = formatRemaining(state.at - new Date(state.backlog.oldestSubmittedAt).getTime());
  return (
    <p role="alert" className="callout callout--danger mb-4 text-sm text-danger">
      採点が滞っています：{state.backlog.waiting}件が採点待ちで、最も古いものは{waited}待っています。{' '}
      <Link to="/teacher/admin" className="link">
        理由を確認する
      </Link>
    </p>
  );
}
