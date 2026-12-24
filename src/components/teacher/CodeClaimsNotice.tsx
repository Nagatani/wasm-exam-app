import { useEffect, useState } from 'react';
import { getPendingClaims } from '../../api/exams';
import { Link } from '../../lib/router';

/** On the teacher's dashboard while students' claims (未保存コードの申告) wait on their exams. */
export function CodeClaimsNotice() {
  const [exams, setExams] = useState<{ id: string; title: string; count: number }[]>([]);
  useEffect(() => {
    getPendingClaims()
      .then(({ exams }) => setExams(exams))
      .catch(() => {}); // The page's own loads report a dead server.
  }, []);
  if (exams.length === 0) return null;
  return (
    <div role="status" className="callout callout--warning mb-4 text-sm">
      保存できなかったコードの申告が届いています：
      {exams.map((e, i) => (
        <span key={e.id}>
          {i > 0 && '、'}
          <Link to={`/teacher/exams/${e.id}/results`} className="link">
            {e.title}（{e.count}件）
          </Link>
        </span>
      ))}
    </div>
  );
}
