import { useResetRequestCount } from '../../hooks/useResetRequestCount';
import { Link } from '../../lib/router';

/** On the teacher's dashboard while a student waits for a new password. */
export function ResetRequestsNotice() {
  const count = useResetRequestCount(true);
  if (count === 0) return null;
  return (
    <p role="status" className="callout callout--warning mb-4 text-sm">
      パスワードの再発行を待っている生徒がいます（{count}件）。{' '}
      <Link to="/teacher/admin/accounts" className="link">
        申請を確認する
      </Link>
    </p>
  );
}
