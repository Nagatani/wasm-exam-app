import { useCallback, useEffect, useState } from 'react';
import { Link } from '../../lib/router';
import { listStudentAnnouncements } from '../../api/announcements';
import { LoadErrorNotice } from '../LoadErrorNotice';
import { MarkdownBody } from '../MarkdownBody';
import { SkeletonRows } from '../Skeleton';
import { formatDateTime } from '../../lib/datetime';
import type { StudentAnnouncement } from '../../types/announcement';

const SHOWN = 3;

// お知らせ, newest first. On the dashboard (`all` off) the latest few with a
// link to the お知らせ page, nothing when there are none; on that page every
// one of them.
export function AnnouncementsCard({ all = false }: { all?: boolean }) {
  const [announcements, setAnnouncements] = useState<StudentAnnouncement[] | null>(null);

  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    listStudentAnnouncements()
      .then(({ announcements }) => {
        setAnnouncements(announcements);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);

  if (announcements === null) {
    if (!failed) return all ? <SkeletonRows rows={3} /> : null;
    if (all) return <LoadErrorNotice message="お知らせを読み込めませんでした。" onRetry={load} />;
    return (
      <p role="status" className="mb-4 text-sm text-muted">
        お知らせを読み込めませんでした。{' '}
        <button type="button" onClick={load} className="link">
          再読み込み
        </button>
      </p>
    );
  }
  if (announcements.length === 0) {
    return all ? <p className="text-sm text-muted">いまお知らせはありません。</p> : null;
  }
  const shown = all ? announcements : announcements.slice(0, SHOWN);

  return (
    <section className="card mb-6" aria-label="お知らせ">
      {!all && (
        <div className="card__header">
          <h2 className="card__title">
            お知らせ
          </h2>
          <span className="card__meta">{announcements.length}件</span>
        </div>
      )}
      <ul className="divide-y">
        {shown.map((a) => (
          <li key={a.id} className="py-2">
            <p className="flex flex-wrap items-baseline gap-x-3">
              <span className="font-bold">{a.title}</span>
              <span className="text-xs text-muted">
                {formatDateTime(a.createdAt)}
                {a.courseName ? ` ・ ${a.courseName}` : ''}
              </span>
            </p>
            {a.body && (
              <div className="markdown-body mt-1 text-sm">
                <MarkdownBody headingOffset={3}>{a.body}</MarkdownBody>
              </div>
            )}
          </li>
        ))}
      </ul>
      {!all && (
        <p className="mt-2 text-sm">
          <Link to="/student/announcements" className="link">
            すべてのお知らせ（{announcements.length}件）
          </Link>
        </p>
      )}
    </section>
  );
}
