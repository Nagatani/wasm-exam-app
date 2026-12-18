import { useEffect, useState } from 'react';
import { listStudentAnnouncements } from '../../api/announcements';
import { MarkdownBody } from '../MarkdownBody';
import { formatDateTime } from '../../lib/datetime';
import type { StudentAnnouncement } from '../../types/announcement';

const SHOWN = 3;

// お知らせ at the top of the student dashboard (newest first); nothing when
// there are none.
export function AnnouncementsCard() {
  const [announcements, setAnnouncements] = useState<StudentAnnouncement[]>([]);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let cancelled = false;
    listStudentAnnouncements()
      .then(({ announcements }) => {
        if (!cancelled) setAnnouncements(announcements);
      })
      .catch(() => {
        /* the dashboard works without them */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (announcements.length === 0) return null;
  const shown = showAll ? announcements : announcements.slice(0, SHOWN);

  return (
    <section className="card mb-6" aria-labelledby="announcements-heading">
      <div className="card__header">
        <h2 id="announcements-heading" className="card__title">
          お知らせ
        </h2>
        <span className="card__meta">{announcements.length}件</span>
      </div>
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
      {announcements.length > SHOWN && (
        <button type="button" className="btn btn--sm mt-2" onClick={() => setShowAll((v) => !v)}>
          {showAll ? '少なく表示' : `すべて表示（${announcements.length}件）`}
        </button>
      )}
    </section>
  );
}
