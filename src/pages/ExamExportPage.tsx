import { useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '../api/client';
import { exportExams, listExams } from '../api/exams';
import { EmptyState } from '../components/EmptyState';
import { ErrorText } from '../components/ErrorText';
import { PageHeader } from '../components/layout/PageHeader';
import { SettingsSection } from '../components/layout/SideNavLayout';
import { TopBar } from '../components/layout/TopBar';
import { LoadErrorNotice } from '../components/LoadErrorNotice';
import { SegmentedControl } from '../components/SegmentedControl';
import { SkeletonRows } from '../components/Skeleton';
import { useUrlParams } from '../hooks/useUrlParams';
import { ALL_COURSES, courseFilterOptions, matchesExamFilter, type ModeFilter } from '../lib/examListFilter';
import { EXPORT_PARTS, PART_GROUPS, partInfo, SECRET_PARTS, secretsNote, type ExportPart } from '../lib/exportParts';
import type { ExamSummary } from '../types/exam';

// The server takes no more in one file (server/src/lib/taskPortable.ts).
const MAX_EXAMS = 200;

/**
 * エクスポート (/teacher/exams/export): the exams and practice sets to write to
 * one JSON file, and what of them goes in. `?exam=` chooses one beforehand;
 * `?mode=` / `?course=` / `?q=` filter the list.
 */
export function ExamExportPage() {
  const [params, setParams] = useUrlParams();
  const [exams, setExams] = useState<ExamSummary[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(params.getAll('exam')));
  const [parts, setParts] = useState<ReadonlySet<ExportPart>>(() => new Set(EXPORT_PARTS));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<number | null>(null);

  function load() {
    listExams()
      .then((res) => {
        setExams(res.exams);
        setLoadError(null);
      })
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : '試験・演習の一覧を読み込めませんでした。'));
  }
  useEffect(load, []);

  const all = exams ?? [];
  const mode = (['EXAM', 'PRACTICE'].includes(params.get('mode') ?? '') ? params.get('mode') : 'ALL') as ModeFilter;
  const courseOptions = courseFilterOptions(all);
  const course = courseOptions.find((o) => o.value === params.get('course'))?.value ?? ALL_COURSES;
  const query = params.get('q') ?? '';
  const shown = all.filter(
    (e) => matchesExamFilter(e, mode, course) && e.title.toLowerCase().includes(query.trim().toLowerCase()),
  );
  // Only what still exists: a chosen one may come from an old link.
  const selected = all.filter((e) => chosen.has(e.id));
  const notShown = selected.filter((e) => !shown.includes(e)).length;
  const note = secretsNote(parts);

  function choose(ids: string[], on: boolean) {
    setDone(null);
    const next = new Set(chosen);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    setChosen(next);
  }

  function chooseParts(next: Iterable<ExportPart>) {
    setDone(null);
    setParts(new Set(next));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      await exportExams(
        selected.map((exam) => exam.id),
        EXPORT_PARTS.filter((p) => parts.has(p)),
      );
      setDone(selected.length);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'エクスポートに失敗しました。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <TopBar
        breadcrumbs={[
          { label: 'ダッシュボード', to: '/teacher' },
          { label: '試験・演習', to: '/teacher/exams' },
          { label: 'エクスポート' },
        ]}
      />
      <main id="main-content" tabIndex={-1} className="max-w-3xl outline-none">
        <PageHeader
          title="エクスポート"
          description="選んだ試験・演習を、1つの JSON ファイルに書き出します。生徒の成績や提出は入りません。"
        />

        {loadError ? (
          <LoadErrorNotice message={loadError} onRetry={load} />
        ) : !exams ? (
          <SkeletonRows />
        ) : exams.length === 0 ? (
          <EmptyState message="まだ試験・演習が登録されていません。" />
        ) : (
          <form onSubmit={(e) => void submit(e)} aria-label="エクスポートの設定" className="settings-form">
            <SettingsSection title="書き出す試験・演習">
              <search aria-label="試験・演習の絞り込み" className="mb-3 flex flex-wrap items-center gap-2">
                <SegmentedControl
                  label="種別で絞り込み"
                  options={[
                    ['ALL', 'すべて'],
                    ['EXAM', '試験'],
                    ['PRACTICE', '演習'],
                  ]}
                  value={mode}
                  onChange={(value) => setParams({ mode: value === 'ALL' ? '' : value })}
                />
                <select
                  aria-label="クラスで絞り込み"
                  value={course}
                  onChange={(e) => setParams({ course: e.target.value === ALL_COURSES ? '' : e.target.value })}
                  className="input input--sm max-w-full"
                >
                  {courseOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <input
                  type="search"
                  aria-label="タイトルで絞り込み"
                  placeholder="タイトルで絞り込み"
                  value={query}
                  onChange={(e) => setParams({ q: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.preventDefault();
                  }}
                  className="input input--sm"
                />
              </search>
              <div className="mb-2 flex flex-wrap items-center gap-3 text-sm">
                <button type="button" className="link" onClick={() => choose(shown.map((e) => e.id), true)}>
                  表示中の{shown.length}件をすべて選ぶ
                </button>
                <button type="button" className="link" onClick={() => setChosen(new Set())}>
                  選択をすべて外す
                </button>
                <span className="text-xs text-muted">
                  {selected.length}件を選択中{notShown > 0 && `（うち${notShown}件は絞り込みで表示していません）`}
                </span>
              </div>
              {shown.length === 0 ? (
                <EmptyState message="条件に一致する試験・演習はありません。" />
              ) : (
                <ul aria-label="試験・演習" className="card card--flush card--divided max-h-72 overflow-y-auto">
                  {shown.map((exam) => (
                    <li key={exam.id}>
                      <label className="flex items-start gap-3 px-4 py-2 text-sm">
                        <input
                          type="checkbox"
                          className="mt-1"
                          checked={chosen.has(exam.id)}
                          onChange={(e) => choose([exam.id], e.target.checked)}
                        />
                        <span className="min-w-0 break-words">
                          {exam.title}
                          <span className="block text-xs text-muted">
                            {exam.mode === 'PRACTICE' ? '演習' : `試験 ${exam.timeLimitMinutes}分`}・{exam.taskCount}問・
                            {exam.courseName ?? 'クラス未設定'}・{exam.status === 'PUBLISHED' ? '公開中' : '非公開'}
                          </span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </SettingsSection>

            <SettingsSection
              title="書き出す内容"
              description="タイトル・モード・制限時間・受験可能回数・問題文・初期コード・配点・比較方法・サンプルは、いつも入ります。"
            >
              <div className="mb-3 flex flex-wrap gap-2">
                <button type="button" className="btn btn--sunken btn--sm" onClick={() => chooseParts(EXPORT_PARTS)}>
                  すべて含める
                </button>
                <button
                  type="button"
                  className="btn btn--sunken btn--sm"
                  onClick={() => chooseParts(EXPORT_PARTS.filter((p) => !SECRET_PARTS.includes(p)))}
                >
                  答えになるものを除く
                </button>
              </div>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {PART_GROUPS.map((group) => (
                  <fieldset key={group.title} className="m-0 min-w-0 border-0 p-0">
                    <legend className="mb-1 text-sm font-bold">{group.title}</legend>
                    <div className="space-y-2">
                      {group.parts.map((part) => (
                        <label key={part} className="flex items-start gap-2 text-sm">
                          <input
                            type="checkbox"
                            className="mt-1"
                            checked={parts.has(part)}
                            onChange={(e) => chooseParts(EXPORT_PARTS.filter((p) => (p === part ? e.target.checked : parts.has(p))))}
                          />
                          <span>
                            {partInfo(part).label}
                            <span className="block text-xs text-muted">{partInfo(part).help}</span>
                          </span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                ))}
              </div>
              {note && <p className="callout callout--caution mt-4 text-sm">{note}</p>}
            </SettingsSection>

            <ErrorText className="mt-3 text-sm">{error}</ErrorText>
            <div className="form-actions">
              <button
                type="submit"
                disabled={busy || selected.length === 0 || selected.length > MAX_EXAMS}
                className="btn btn--primary"
              >
                {busy ? '書き出し中...' : `${selected.length}件を書き出す`}
              </button>
              {selected.length > MAX_EXAMS ? (
                <span className="text-xs text-caution">一度に書き出せるのは{MAX_EXAMS}件までです</span>
              ) : (
                done !== null && (
                  <span role="status" className="text-xs font-bold text-success">
                    {done}件を書き出しました
                  </span>
                )
              )}
            </div>
          </form>
        )}
      </main>
    </div>
  );
}
