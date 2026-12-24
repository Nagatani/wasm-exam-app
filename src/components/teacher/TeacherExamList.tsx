import { useMemo, useRef, useState } from 'react';
import { Link } from '../../lib/router';
import { SkeletonRows } from '../Skeleton';
import { EmptyState } from '../EmptyState';
import { SegmentedControl } from '../SegmentedControl';
import { MenuButton } from '../MenuButton';
import { MoreIcon } from '../layout/icons';
import { CreateExamForm, CreateSampleForm } from './CreateExamForms';
import { duplicateExam, importExam } from '../../api/exams';
import { ApiError } from '../../api/client';
import { missingImagesMessage } from '../../lib/missingImages';
import { useNow } from '../../hooks/useNow';
import { inPeriod, periodLabel, teacherState, type SchedulePeriod } from '../../lib/examSchedule';
import type { ExamMode, ExamSummary } from '../../types/exam';

const STATE_BADGE: Record<ReturnType<typeof teacherState>, string> = {
  非公開: 'badge--neutral',
  開始前: 'badge--accent',
  受付中: 'badge--success badge--solid',
  受付終了: 'badge--neutral',
  公開中: 'badge--success badge--solid',
};

const UNSCOPED_KEY = '__unscoped__';
// The exams of archived courses, shown only when asked for.
const ARCHIVED_KEY = '__archived__';

/**
 * 試験・演習: every exam and practice set, with 新規作成 (empty / sample / JSON
 * import), the type and course filters and each row's 複製 menu. Shown on the
 * teacher dashboard and as its own page (/teacher/exams).
 */
export function TeacherExamList({
  exams,
  loading,
  loadError,
  onChanged,
  className,
}: {
  exams: ExamSummary[];
  loading: boolean;
  loadError: string | null;
  onChanged: () => void | Promise<void>;
  className?: string;
}) {
  const [listModeFilter, setListModeFilter] = useState<'ALL' | ExamMode>('ALL');
  const [listCourseFilter, setListCourseFilter] = useState<string>('ALL');
  const [period, setPeriod] = useState<SchedulePeriod>('all');
  const now = useNow(60_000);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [showSampleForm, setShowSampleForm] = useState(false);
  const [duplicated, setDuplicated] = useState<{ id: string; title: string } | null>(null);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [importWarn, setImportWarn] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const error = actionError ?? loadError;

  const filteredExams = useMemo(() => {
    return exams.filter((e) => {
      if (listModeFilter !== 'ALL' && e.mode !== listModeFilter) return false;
      if (!inPeriod(e, period, now)) return false;
      if (e.courseArchived !== (listCourseFilter === ARCHIVED_KEY)) return false;
      if (listCourseFilter !== 'ALL' && listCourseFilter !== ARCHIVED_KEY) {
        if (listCourseFilter === UNSCOPED_KEY && e.courseId !== null) return false;
        if (listCourseFilter !== UNSCOPED_KEY && e.courseId !== listCourseFilter) return false;
      }
      return true;
    });
  }, [exams, listModeFilter, listCourseFilter, period, now]);

  const listed = listCourseFilter === ARCHIVED_KEY ? exams : exams.filter((e) => !e.courseArchived);
  const listCourseOptions = useMemo(() => {
    const map = new Map<string, string>();
    let hasUnscoped = false;
    for (const e of exams) {
      if (e.courseArchived) continue;
      if (e.courseId && e.courseName) {
        map.set(e.courseId, e.courseName);
      } else {
        hasUnscoped = true;
      }
    }
    return { entries: [...map.entries()], hasUnscoped, hasArchived: exams.some((e) => e.courseArchived) };
  }, [exams]);

  async function handleDuplicate(examId: string, asPractice = false) {
    setDuplicatingId(examId);
    setActionError(null);
    setDuplicated(null);
    try {
      const { exam } = await duplicateExam(examId, { asPractice });
      setDuplicated(exam);
      await onChanged();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '試験の複製に失敗しました。');
    } finally {
      setDuplicatingId(null);
    }
  }

  async function handleImportExamFile(file: File) {
    setImporting(true);
    setImportMsg(null);
    setImportWarn(null);
    setImportError(null);
    try {
      const text = await file.text();
      let payload: unknown;
      try {
        payload = JSON.parse(text);
      } catch {
        throw new Error('JSONとして読み込めませんでした。エクスポートした試験ファイルを指定してください。');
      }
      const { exam, missingImages } = await importExam(payload);
      setImportMsg(`「${exam.title}」（${exam.taskCount}問）を非公開（下書き）としてインポートしました。`);
      setImportWarn(missingImagesMessage(missingImages));
      await onChanged();
    } catch (err) {
      setImportError(
        err instanceof ApiError ? err.message : err instanceof Error ? err.message : '試験のインポートに失敗しました。',
      );
    } finally {
      setImporting(false);
    }
  }

  function openForm(which: 'create' | 'sample') {
    setShowCreateForm(which === 'create');
    setShowSampleForm(which === 'sample');
  }

  return (
    <section aria-labelledby="exam-list-heading" className={className}>
      <div className="section-header">
        <div className="section-header__titles">
          <h2 id="exam-list-heading" className="section-header__title">
            試験・演習
          </h2>
          {exams.length > 0 && <span className="section-header__meta">{exams.filter((e) => !e.courseArchived).length}件</span>}
        </div>
        <div className="section-header__actions">
          <input
            ref={importInputRef}
            type="file"
            accept="application/json"
            aria-label="試験のJSONファイル"
            className="sr-only"
            tabIndex={-1}
            disabled={importing}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void handleImportExamFile(file);
            }}
          />
          <MenuButton
            label={importing ? 'インポート中...' : '+ 新規作成'}
            className="btn btn--primary"
            items={[
              {
                label: '空の試験・演習を作成',
                description: 'タイトルと形式を決めて、問題を1つずつ追加します',
                onSelect: () => openForm('create'),
              },
              {
                label: 'サンプルから作成',
                description: '問題・テスト・解答例がそろったサンプル試験・演習',
                onSelect: () => openForm('sample'),
              },
              {
                label: 'JSONからインポート',
                description: 'エクスポートした試験ファイルを読み込みます',
                disabled: importing,
                onSelect: () => importInputRef.current?.click(),
              },
            ]}
          />
        </div>
      </div>

      {showSampleForm && <CreateSampleForm onCancel={() => setShowSampleForm(false)} />}

      {showCreateForm && (
        <CreateExamForm onCancel={() => setShowCreateForm(false)} />
      )}

      {duplicated && (
        <p role="status" className="mb-2 text-sm font-bold text-success">
          「{duplicated.title}」を非公開（下書き）で複製しました。
          <Link to={`/teacher/exams/${duplicated.id}`} className="link">
            開く
          </Link>
        </p>
      )}
      {importMsg && (
        <p role="status" className="mb-2 text-sm font-bold text-success">
          {importMsg}
        </p>
      )}
      {importWarn && (
        <p role="status" className="mb-2 text-sm text-caution">
          {importWarn}
        </p>
      )}
      {importError && (
        <p role="alert" className="mb-2 text-sm text-danger">
          {importError}
        </p>
      )}
      {error && (
        <p role="alert" className="mb-2 text-sm text-danger">
          {error}
        </p>
      )}

      {exams.length > 0 && (
        <search aria-label="試験一覧の絞り込み" className="mb-3 flex flex-wrap items-center gap-2">
          <SegmentedControl
            label="種別で絞り込み"
            options={[
              ['ALL', 'すべて'],
              ['EXAM', '試験'],
              ['PRACTICE', '演習'],
            ]}
            value={listModeFilter}
            onChange={setListModeFilter}
          />
          {exams.some((e) => e.opensAt || e.closesAt || e.dueAt) && (
            <SegmentedControl
              label="日程で絞り込み"
              options={[
                ['all', '全期間'],
                ['today', '今日'],
                ['week', '今週'],
              ]}
              value={period}
              onChange={setPeriod}
            />
          )}
          {(listCourseOptions.entries.length > 0 || listCourseOptions.hasUnscoped || listCourseOptions.hasArchived) && (
            <select
              aria-label="クラスで絞り込み"
              value={listCourseFilter}
              onChange={(e) => setListCourseFilter(e.target.value)}
              className="input input--sm input--surface text-xs px-2.5 py-1.5"
            >
              <option value="ALL">すべてのクラス</option>
              {listCourseOptions.entries.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
              {listCourseOptions.hasUnscoped && <option value={UNSCOPED_KEY}>共通（クラス未設定）</option>}
              {listCourseOptions.hasArchived && <option value={ARCHIVED_KEY}>アーカイブしたクラス</option>}
            </select>
          )}
          {filteredExams.length !== listed.length && (
            <span className="text-xs text-muted">
              表示 {filteredExams.length} / {listed.length} 件
            </span>
          )}
        </search>
      )}

      {loading ? (
        <SkeletonRows />
      ) : exams.length === 0 ? (
        <EmptyState
          message="まだ試験が登録されていません。"
          action={
            <button type="button" onClick={() => openForm('create')} className="btn btn--primary">
              + 新規作成
            </button>
          }
        />
      ) : filteredExams.length === 0 ? (
        <EmptyState message="条件に一致する試験・演習はありません。" />
      ) : (
        <ul className="card card--flush card--divided">
          {filteredExams.map((exam) => (
            <li key={exam.id} className="list-row">
              <Link to={`/teacher/exams/${exam.id}`} className="list-row__main">
                <span className="list-row__title">{exam.title}</span>
                <span className="list-row__meta">
                  {exam.mode === 'PRACTICE' ? '演習（時間制限なし）' : `試験 ${exam.timeLimitMinutes}分`} ・{' '}
                  {exam.taskCount}問{exam.courseName ? ` ・ ${exam.courseName}` : ' ・ クラス未設定'}
                </span>
                {periodLabel(exam, now) && <span className="list-row__meta">{periodLabel(exam, now)}</span>}
              </Link>
              <span className="list-row__badges">
                {exam.toReturn > 0 && <span className="badge badge--warning">返却待ち {exam.toReturn}人</span>}
                {exam.isTrial && (
                  <span className="badge badge--neutral" title="操作体験用の試験。成績の平均・提出率には含めません。">
                    お試し
                  </span>
                )}
                {!exam.canEdit && (
                  <span
                    className="badge badge--warning"
                    title="ほかの教員の試験です。編集できるのは作成者・共同担当者・管理者です。"
                  >
                    閲覧のみ
                  </span>
                )}
                <span className={`badge ${STATE_BADGE[teacherState(exam, now)]}`}>{teacherState(exam, now)}</span>
              </span>
              <MenuButton
                label={<MoreIcon />}
                ariaLabel={`「${exam.title}」のその他の操作`}
                className="icon-btn icon-btn--boxed"
                items={[
                  {
                    label: duplicatingId === exam.id ? '複製中...' : '複製',
                    description: '非公開のコピーを作ります',
                    disabled: duplicatingId === exam.id,
                    onSelect: () => void handleDuplicate(exam.id),
                  },
                  ...(exam.mode === 'EXAM'
                    ? [
                        {
                          label: '演習として複製',
                          description: '時間制限なしの演習セットとして非公開でコピーします（復習用など）',
                          disabled: duplicatingId === exam.id,
                          onSelect: () => void handleDuplicate(exam.id, true),
                        },
                      ]
                    : []),
                ]}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
