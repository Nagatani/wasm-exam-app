import { useEffect, useMemo, useState } from 'react';
import { getServiceHealth } from '../../api/admin';
import { getPublishCheck } from '../../api/exams';
import { formatDayTime } from '../../lib/datetime';
import { formatRemaining, opensSoon } from '../../lib/examSchedule';
import { Link } from '../../lib/router';
import type { ExamSummary } from '../../types/exam';

type Check = { errors: number; warnings: number } | 'unknown';

/** On the teacher's dashboard: the exams opening within 24 hours, with what isn't ready, and those waiting for the 返却. */
export function UpcomingExams({ exams }: { exams: ExamSummary[] }) {
  const [now] = useState(() => Date.now());
  const soon = useMemo(() => exams.filter((e) => e.canEdit && !e.courseArchived && opensSoon(e, now)), [exams, now]);
  const toReturn = exams.filter((e) => e.canEdit && !e.courseArchived && e.toReturn > 0);
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const [judge, setJudge] = useState<string | null>(null);

  useEffect(() => {
    if (soon.length === 0) return;
    let cancelled = false;
    for (const exam of soon) {
      getPublishCheck(exam.id)
        .then(({ issues }): Check => {
          const errors = issues.filter((i) => i.level === 'error').length;
          return { errors, warnings: issues.length - errors };
        })
        .catch((): Check => 'unknown')
        .then((check) => {
          if (!cancelled) setChecks((prev) => ({ ...prev, [exam.id]: check }));
        });
    }
    getServiceHealth()
      .then(({ judge }) => {
        if (!cancelled) setJudge(judge === 'ok' ? 'ok' : 'down');
      })
      .catch(() => {}); // The page's own loads report a dead server.
    return () => {
      cancelled = true;
    };
  }, [soon]);

  return (
    <>
      {soon.length > 0 && (
        <section aria-label="まもなく始まる試験" className="callout callout--accent mb-4 text-sm">
          <p className="font-bold">
            24時間以内に始まる試験
            {judge && (
              <span className={`ml-3 font-normal ${judge === 'ok' ? 'text-success' : 'text-danger'}`}>
                採点サーバー：{judge === 'ok' ? '✓ 動いています' : '⚠ 応答がありません'}
              </span>
            )}
          </p>
          <ul className="mt-1 space-y-1">
            {soon.map((e) => {
              const check = checks[e.id];
              return (
                <li key={e.id} className="flex flex-wrap items-center gap-x-3">
                  <span className="tabular-nums">
                    {formatDayTime(e.opensAt!, now)}（あと{formatRemaining(Date.parse(e.opensAt!) - now)}）
                  </span>
                  <Link to={`/teacher/exams/${e.id}`} className="link font-bold">
                    {e.title}
                  </Link>
                  {e.status === 'DRAFT' && <span className="font-bold text-danger">⚠ まだ非公開です</span>}
                  {check && (
                    <span className={check === 'unknown' || check.errors > 0 ? 'text-danger' : check.warnings > 0 ? 'text-warning' : 'text-success'}>
                      公開前チェック：
                      {check === 'unknown'
                        ? '確認できませんでした'
                        : check.errors + check.warnings === 0
                          ? '✓ 問題なし'
                          : [check.errors > 0 && `⚠ 要修正 ${check.errors}件`, check.warnings > 0 && `△ 注意 ${check.warnings}件`]
                              .filter(Boolean)
                              .join('、')}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {toReturn.length > 0 && (
        <p role="status" className="callout callout--warning mb-4 text-sm">
          得点をまだ返却していない試験があります：
          {toReturn.map((e, i) => (
            <span key={e.id}>
              {i > 0 && '、'}
              <Link to={`/teacher/exams/${e.id}/results`} className="link">
                {e.title}（{e.toReturn}人）
              </Link>
            </span>
          ))}
        </p>
      )}
    </>
  );
}
