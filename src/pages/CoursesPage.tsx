import { matchesText } from '../lib/examResultsView';
import { courseDeletable, courseDeletionMessage } from '../lib/deletionMessage';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { SkeletonRows } from '../components/Skeleton';
import { EmptyState } from '../components/EmptyState';
import { TopBar } from '../components/layout/TopBar';
import { PageHeader } from '../components/layout/PageHeader';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { MenuButton } from '../components/MenuButton';
import { SegmentedControl } from '../components/SegmentedControl';
import { MoreIcon } from '../components/layout/icons';
import { Link } from '../lib/router';
import { ApiError } from '../api/client';
import {
  createCourse,
  deleteCourse,
  enrollStudents,
  getCourse,
  listCourses,
  setCourseArchived,
  unenrollStudent,
  updateCourse,
} from '../api/courses';
import { bulkCreateStudents, forceLogoutStudent, resetStudentPassword } from '../api/students';
import type {
  BulkCreateResult,
  CourseDetail,
  CourseStudent,
  CourseSummary,
  EnrollResult,
} from '../types/course';
import { credentialCards, credentialList } from '../lib/credentialSheet';
import { readRoster } from '../lib/roster';
import { RosterField } from '../components/accounts/RosterField';
import { IssuedPasswordDialog, type IssuedPassword } from '../components/accounts/IssuedPasswordDialog';
import { NameDifferences } from '../components/accounts/NameDifferences';
import { RenameAccountDialog } from '../components/accounts/RenameAccountDialog';
import { ErrorText } from '../components/ErrorText';
import { CourseAssistants } from '../components/teacher/CourseAssistants';
import { CopyExamsDialog } from '../components/teacher/CopyExamsDialog';
import { useNavigate, useParams } from '../lib/routerContext';

const POPUP_BLOCKED_MESSAGE =
  '印刷用のウィンドウを開けませんでした（ポップアップがブロックされています）。「…」の「初期パスワードのカードを印刷」から開くか、このサイトのポップアップを許可してください。';

// Opens a window with `html` and prints it. False when the browser blocked it
// (the caller says so).
function printPage(html: string): boolean {
  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.write(html);
  w.document.close();
  w.focus();
  w.print();
  return true;
}

export function CoursesPage() {
  const [courses, setCourses] = useState<CourseSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  // The course is in the URL; without one, the first is shown.
  const { courseId } = useParams<{ courseId?: string }>();
  const navigate = useNavigate();
  const selectedId = courseId ?? courses?.find((c) => !c.archivedAt)?.id ?? courses?.[0]?.id ?? null;
  const selected = courses?.find((c) => c.id === selectedId);

  function load() {
    listCourses()
      .then(({ courses }) => setCourses(courses))
      .catch((err) => setError(err instanceof ApiError ? err.message : 'クラス一覧の取得に失敗しました。'));
  }

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="page">
      <TopBar breadcrumbs={[{ label: 'ダッシュボード', to: '/teacher' }, { label: 'クラス管理' }]} />
      <main id="main-content" tabIndex={-1} className="outline-none">
        <PageHeader
          title="クラス管理"
          description="クラスを作成して生徒を登録すると、試験・演習の対象をクラスごとに絞れます。"
          actions={
            <button
              type="button"
              onClick={() => setShowCreate((v) => !v)}
              aria-expanded={showCreate}
              className="btn btn--primary"
            >
              {showCreate ? 'キャンセル' : '+ 新規クラス'}
            </button>
          }
        />

        {showCreate && (
          <CourseForm
            label="新しいクラス"
            submitLabel="作成する"
            onSubmit={async (input) => {
              const { course } = await createCourse(input);
              setShowCreate(false);
              load();
              navigate(`/teacher/courses/${course.id}`);
            }}
          />
        )}

        <ErrorText className="mb-4 text-sm">{error}</ErrorText>

        {courses === null ? (
          !error && <SkeletonRows />
        ) : courses.length === 0 ? (
          <EmptyState message="まだクラスがありません。「+ 新規クラス」から作成してください。" />
        ) : (
          <div className="list-detail">
            <nav aria-label="クラス一覧" className="list-detail__list">
              <CourseList courses={courses.filter((c) => !c.archivedAt)} selectedId={selectedId} />
              {courses.some((c) => c.archivedAt) && (
                <details className="mt-3" open={Boolean(selected?.archivedAt)}>
                  <summary className="cursor-pointer py-1 text-sm text-muted">
                    アーカイブしたクラス（{courses.filter((c) => c.archivedAt).length}）
                  </summary>
                  <CourseList courses={courses.filter((c) => c.archivedAt)} selectedId={selectedId} />
                </details>
              )}
            </nav>
            <div className="list-detail__detail">
              {selected ? (
                <CourseRosterPanel
                  key={selected.id}
                  courseId={selected.id}
                  onChanged={load}
                  onDeleted={() => {
                    load();
                    navigate('/teacher/courses', { replace: true });
                  }}
                />
              ) : (
                <ErrorText>このクラスは見つかりません。削除された可能性があります。</ErrorText>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

function CourseList({ courses, selectedId }: { courses: CourseSummary[]; selectedId: string | null }) {
  if (courses.length === 0) return null;
  return (
    <ul className="card card--flush card--divided overflow-hidden">
      {courses.map((course) => (
        <li key={course.id}>
          <Link
            to={`/teacher/courses/${course.id}`}
            aria-current={selectedId === course.id ? 'true' : undefined}
            className="list-detail__item"
          >
            <span className="list-row__title">
              {course.name}
              {course.term && <span className="ml-2 text-sm font-normal text-muted">{course.term}</span>}
            </span>
            <span className="list-row__meta">
              {course.enrollmentCount} 名 ・ {course.examCount} 試験
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

// Name and term, for a new course or an existing one. `onSubmit` rejects with
// the error to show.
function CourseForm({
  label,
  submitLabel,
  initial,
  onSubmit,
  onCancel,
}: {
  label: string;
  submitLabel: string;
  initial?: { name: string; term: string | null; statementsInExport: boolean };
  onSubmit: (input: { name: string; term: string | null; statementsInExport: boolean }) => Promise<void>;
  onCancel?: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [term, setTerm] = useState(initial?.term ?? '');
  const [statementsInExport, setStatementsInExport] = useState(initial?.statementsInExport ?? false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit({ name, term: term.trim() || null, statementsInExport });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '保存に失敗しました。');
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} aria-label={label} className="card page-section max-w-lg">
      <label className="field-label" htmlFor="course-name">
        クラス名
      </label>
      <input
        id="course-name"
        className="input mb-3 w-full"
        value={name}
        onChange={(e) => setName(e.target.value)}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? 'create-course-error' : undefined}
        required
      />
      <label className="field-label" htmlFor="course-term">
        学期・期（任意）
      </label>
      <input
        id="course-term"
        className="input mb-3 w-full"
        placeholder="2026 前期 など"
        value={term}
        onChange={(e) => setTerm(e.target.value)}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? 'create-course-error' : undefined}
      />
      <label className="mb-3 flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={statementsInExport}
          onChange={(e) => setStatementsInExport(e.target.checked)}
        />
        <span>
          生徒が「自分のコードを保存」するとき、問題文も含める
          <span className="block text-xs text-muted">
            同じ問題を翌年度も使うなら、オフのままにしてください（コードと問題名だけになります）。
          </span>
        </span>
      </label>
      {error && (
        <p id="create-course-error" role="alert" className="mb-3 text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={submitting} className="btn btn--primary">
          {submitting ? '保存中...' : submitLabel}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className="btn btn--sunken">
            キャンセル
          </button>
        )}
      </div>
    </form>
  );
}

function DisabledNote({ numbers }: { numbers: string[] }) {
  if (numbers.length === 0) return null;
  return (
    <p className="text-caution">
      無効になっているアカウント（ログインできません。
      <Link to="/teacher/admin/accounts" className="link">
        アカウント対応
      </Link>
      で有効に戻せます）: {numbers.join(', ')}
    </p>
  );
}

function CourseRosterPanel({
  courseId,
  onChanged,
  onDeleted,
}: {
  courseId: string;
  onChanged: () => void;
  onDeleted: () => void;
}) {
  const [detail, setDetail] = useState<CourseDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rosterText, setRosterText] = useState('');
  const [enrolling, setEnrolling] = useState(false);
  const [lastResult, setLastResult] = useState<EnrollResult | null>(null);
  const [acctText, setAcctText] = useState('');
  const [creating, setCreating] = useState(false);
  const [lastCreated, setLastCreated] = useState<BulkCreateResult | null>(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [resetTarget, setResetTarget] = useState<CourseStudent | null>(null);
  const [logoutTarget, setLogoutTarget] = useState<CourseStudent | null>(null);
  const [removeTarget, setRemoveTarget] = useState<CourseStudent | null>(null);
  const [issued, setIssued] = useState<IssuedPassword | null>(null);
  const [resetNotice, setResetNotice] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<CourseStudent | null>(null);
  const [editing, setEditing] = useState(false);
  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const [addMode, setAddMode] = useState<'closed' | 'create' | 'enroll'>('closed');

  function load(): Promise<void> {
    return getCourse(courseId)
      .then(({ course }) => setDetail(course))
      .catch((err) => setError(err instanceof ApiError ? err.message : '取得に失敗しました。'));
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courseId]);

  const enrollRoster = useMemo(() => readRoster(rosterText, { names: false }), [rosterText]);
  const accountRoster = useMemo(() => readRoster(acctText, { names: true }), [acctText]);

  async function handleEnroll() {
    setEnrolling(true);
    setError(null);
    try {
      const result = await enrollStudents(
        courseId,
        enrollRoster.rows.map((r) => r.studentNumber),
      );
      setLastResult(result);
      setRosterText('');
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '追加に失敗しました。');
    } finally {
      setEnrolling(false);
    }
  }

  async function handleCreateAccounts() {
    setCreating(true);
    setError(null);
    try {
      const result = await bulkCreateStudents({ students: accountRoster.rows, courseId });
      setLastCreated(result);
      setAcctText('');
      await load();
      onChanged();
      if (result.created.length > 0 && !printPage(credentialCards(detail?.name ?? 'クラス', window.location.origin, result.created))) {
        setError(POPUP_BLOCKED_MESSAGE);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'アカウント作成に失敗しました。');
    } finally {
      setCreating(false);
    }
  }

  function handlePrintAll(kind: 'cards' | 'list') {
    const rows = (detail?.students ?? [])
      .filter((s): s is CourseStudent & { initialPassword: string } => s.initialPassword !== null)
      .map((s) => ({
        studentNumber: s.studentNumber,
        displayName: s.displayName,
        initialPassword: s.initialPassword,
      }));
    if (rows.length === 0) return;
    setError(null);
    const course = detail?.name ?? 'クラス';
    const html = kind === 'cards' ? credentialCards(course, window.location.origin, rows) : credentialList(course, rows);
    if (!printPage(html)) setError(POPUP_BLOCKED_MESSAGE);
  }

  async function handleRemove(userId: string) {
    setError(null);
    try {
      await unenrollStudent(courseId, userId);
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '削除に失敗しました。');
    }
  }

  async function handleForceLogout(student: CourseStudent) {
    setError(null);
    setResetNotice(null);
    try {
      const { revoked } = await forceLogoutStudent(student.studentNumber);
      setResetNotice(
        revoked > 0
          ? `${student.studentNumber} ${student.displayName} をログアウトさせました（${revoked}件のログイン中の端末）。`
          : `${student.studentNumber} ${student.displayName} はどの端末でもログインしていませんでした。`,
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'ログアウトさせられませんでした。');
    }
  }

  async function handleResetPassword(student: CourseStudent) {
    setError(null);
    setResetNotice(null);
    try {
      setIssued(await resetStudentPassword(student.studentNumber));
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'パスワードの再発行に失敗しました。');
    }
  }

  async function handleArchive(archived: boolean) {
    setError(null);
    setResetNotice(null);
    try {
      await setCourseArchived(courseId, archived);
      await load();
      onChanged();
      setResetNotice(archived ? 'クラスをアーカイブしました。' : 'クラスを元に戻しました。');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '変更に失敗しました。');
    }
  }

  async function handleDeleteCourse() {
    try {
      await deleteCourse(courseId);
      onDeleted();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '削除に失敗しました。');
    }
  }

  const shownStudents = (detail?.students ?? []).filter((s) => matchesText(s, filter));
  const hasInitialPasswords = detail?.students.some((s) => s.initialPassword !== null) ?? false;

  return (
    <section aria-label={detail ? `${detail.name}の詳細` : 'クラスの詳細'}>
      {/* Stays in view: the row it is about may be far down the list. */}
      <div className="sticky-notice">
        {error && (
          <p id={`course-roster-error-${courseId}`} role="alert" className="callout callout--danger mb-2 p-2 text-sm">
            {error}
          </p>
        )}
        {resetNotice && (
          <p role="status" aria-live="polite" className="callout callout--success mb-2 p-2 text-sm">
            {resetNotice}
          </p>
        )}
      </div>
      {issued && <IssuedPasswordDialog issued={issued} onClose={() => setIssued(null)} />}
      {detail === null ? (
        <p className="text-sm text-muted">読み込み中...</p>
      ) : (
        <>
          <div className="section-header">
            <div className="section-header__titles">
              <h2 className="section-header__title">{detail.name}</h2>
              <span className="section-header__meta">
                {detail.term && `${detail.term} ・ `}
                {detail.students.length} 名
              </span>
            </div>
            <div className="section-header__actions">
              <Link to={`/teacher/courses/${courseId}/grades`} className="btn">
                成績一覧
              </Link>
              <button
                type="button"
                onClick={() => setAddMode((m) => (m === 'closed' ? 'create' : 'closed'))}
                aria-expanded={addMode !== 'closed'}
                className="btn btn--primary"
              >
                {addMode === 'closed' ? '+ 生徒を追加' : '追加を閉じる'}
              </button>
              <MenuButton
                label={<MoreIcon />}
                ariaLabel="クラスのその他の操作"
                className="btn px-2.5"
                items={[
                  { label: '名前・学期を編集', onSelect: () => setEditing(true) },
                  {
                    label: '初期パスワードのカードを印刷',
                    description: '1人1枚に切り分けて配る用紙です（パスワードを変更していない生徒の分）',
                    disabled: !hasInitialPasswords,
                    onSelect: () => handlePrintAll('cards'),
                  },
                  {
                    label: '初期パスワード一覧を印刷',
                    description: '教員の控えです（パスワードを変更していない生徒の分）',
                    disabled: !hasInitialPasswords,
                    onSelect: () => handlePrintAll('list'),
                  },
                  {
                    label: '試験・演習を別のクラスへ複製',
                    description: '新年度のクラスへ、このクラスの試験・演習をまとめて引き継ぎます',
                    disabled: detail.exams.length === 0,
                    onSelect: () => setCopyOpen(true),
                  },
                  detail.archivedAt
                    ? { label: 'アーカイブから戻す', onSelect: () => void handleArchive(false) }
                    : {
                        label: 'アーカイブする',
                        description: '終わったクラスを一覧・集計と生徒の画面から外します（いつでも戻せます）',
                        onSelect: () => setArchiveConfirmOpen(true),
                      },
                  { label: 'クラスを削除', danger: true, onSelect: () => setDeleteConfirmOpen(true) },
                ]}
              />
            </div>
          </div>

          {detail.archivedAt && (
            <p className="well mb-4 p-3 text-sm">
              アーカイブしたクラスです。試験・演習は生徒に表示されず、一覧と集計にも入りません。成績は「成績一覧」か、下の「このクラスの試験・演習」から見られます。
            </p>
          )}

          {editing && (
            <CourseForm
              label="クラスの編集"
              submitLabel="保存する"
              initial={detail}
              onCancel={() => setEditing(false)}
              onSubmit={async (input) => {
                await updateCourse(courseId, input);
                await load();
                onChanged();
                setEditing(false);
              }}
            />
          )}

          {addMode !== 'closed' && (
            <div className="card mb-4 space-y-3">
              <SegmentedControl
                label="追加のしかた"
                options={[
                  ['create', '新しいアカウントを作成'],
                  ['enroll', '既存の生徒を登録'],
                ]}
                value={addMode}
                onChange={setAddMode}
              />
              {addMode === 'create' ? (
                <>
                  <RosterField
                    label="学籍番号,氏名（1行に1人・CSV可）"
                    help="登録済みの学籍番号のアカウントは作り直さず、このクラスに登録します。作成後、1人ずつ切り分けて配れる初期パスワードのカードが印刷用に開きます。"
                    placeholder={'s2600001,山田 太郎\ns2600002,佐藤 花子'}
                    value={acctText}
                    onChange={setAcctText}
                    roster={accountRoster}
                  />
                  <button
                    type="button"
                    onClick={handleCreateAccounts}
                    disabled={creating || accountRoster.rows.length === 0}
                    className="btn btn--primary btn--sm"
                  >
                    {creating
                      ? '作成中...'
                      : accountRoster.rows.length > 0
                        ? `${accountRoster.rows.length}名のアカウントを作成`
                        : 'アカウントを作成'}
                  </button>
                  {lastCreated && (
                    <div role="status" className="space-y-2 text-xs text-muted">
                      <p>
                        {lastCreated.created.length} 名作成 ・ {lastCreated.enrolled} 名をこのクラスに登録
                        {lastCreated.skipped.length > 0 && (
                          <span className="text-caution"> ・ 登録済みのため作成しなかった: {lastCreated.skipped.join(', ')}</span>
                        )}
                      </p>
                      <DisabledNote numbers={lastCreated.disabled} />
                      {lastCreated.nameDiffers.length > 0 && (
                        <NameDifferences
                          differences={lastCreated.nameDiffers}
                          onUpdated={(count) => {
                            setLastCreated({ ...lastCreated, nameDiffers: [] });
                            setResetNotice(`${count}名の氏名を名簿に合わせました。`);
                            void load();
                          }}
                        />
                      )}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <RosterField
                    label="学籍番号（1行に1人・CSV可）"
                    help="すでにアカウントがある生徒をこのクラスに登録します。CSV は各行の先頭列を学籍番号として読みます。"
                    value={rosterText}
                    onChange={setRosterText}
                    roster={enrollRoster}
                  />
                  <button
                    type="button"
                    onClick={handleEnroll}
                    disabled={enrolling || enrollRoster.rows.length === 0}
                    className="btn btn--primary btn--sm"
                  >
                    {enrolling ? '追加中...' : '受講者を追加'}
                  </button>
                  {lastResult && (
                    <div role="status" className="text-xs text-muted">
                      <p>
                        {lastResult.added} 名追加
                        {lastResult.alreadyEnrolled.length > 0 && ` ・ 既存 ${lastResult.alreadyEnrolled.length} 名`}
                        {lastResult.notFound.length > 0 && (
                          <span className="text-danger"> ・ 未登録アカウント: {lastResult.notFound.join(', ')}</span>
                        )}
                      </p>
                      <DisabledNote numbers={lastResult.disabled} />
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {detail.students.length === 0 ? (
            <EmptyState message="まだ受講者がいません。「+ 生徒を追加」から登録してください。" />
          ) : (
            <>
            <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
              <label htmlFor="course-student-filter" className="text-muted">
                受講者を絞り込む
              </label>
              <input
                id="course-student-filter"
                type="search"
                className="input input--sm w-56"
                placeholder="学籍番号・氏名"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
              {filter.trim() && (
                <span role="status" className="text-muted">
                  {shownStudents.length} / {detail.students.length} 名
                </span>
              )}
            </div>
            <div className="overflow-x-auto rounded-lg border border-default">
              <table className="w-full text-sm">
                <caption className="sr-only">{detail.name}の受講者</caption>
                <thead className="bg-surface text-muted">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-left">学籍番号</th>
                    <th scope="col" className="px-3 py-2 text-left">氏名</th>
                    <th scope="col" className="px-3 py-2 text-left">初期パスワード</th>
                    <th scope="col" className="px-3 py-2 text-right">
                      <span className="sr-only">操作</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shownStudents.map((s) => (
                    <tr key={s.userId} className="border-t border-default">
                      <td className="px-3 py-1.5 tabular-nums">{s.studentNumber}</td>
                      <td className="px-3 py-1.5">
                        {s.displayName}
                        {s.disabledAt && <span className="badge badge--neutral ml-2">無効</span>}
                      </td>
                      <td className="px-3 py-1.5">
                        {s.initialPassword !== null ? (
                          <span className="font-mono text-xs" title="初期パスワード（本人が変更すると消えます）">
                            {s.initialPassword}
                          </span>
                        ) : (
                          <span className="text-xs text-muted">変更済み</span>
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <MenuButton
                          label={<MoreIcon />}
                          ariaLabel={`${s.studentNumber} ${s.displayName} の操作`}
                          className="icon-btn icon-btn--boxed"
                          items={[
                            { label: '氏名を修正', onSelect: () => setRenameTarget(s) },
                            { label: 'パスワード再発行', onSelect: () => setResetTarget(s) },
                            { label: 'ログアウトさせる', onSelect: () => setLogoutTarget(s) },
                            { label: 'クラスから外す', danger: true, onSelect: () => setRemoveTarget(s) },
                          ]}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}

          {detail.exams.length > 0 && (
            <div className="mt-8">
              <h3 className="mb-2 text-sm font-bold">このクラスの試験・演習</h3>
              <ul className="space-y-1 text-sm">
                {detail.exams.map((ex) => (
                  <li key={ex.id} className="flex items-center gap-2">
                    <Link to={`/teacher/exams/${ex.id}`} className="link">
                      {ex.title}
                    </Link>
                    <span
                      className={ex.status === 'PUBLISHED' ? 'badge badge--success badge--solid' : 'badge badge--neutral'}
                    >
                      {ex.status === 'PUBLISHED' ? '公開中' : '非公開'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <CourseAssistants
            courseId={courseId}
            assistants={detail.assistants}
            onChange={(assistants) => setDetail((d) => d && { ...d, assistants })}
          />
        </>
      )}

      <ConfirmDialog
        open={deleteConfirmOpen}
        title="クラスを削除"
        message={courseDeletionMessage(detail)}
        confirmLabel="削除する"
        confirmDisabled={!courseDeletable(detail)}
        onConfirm={() => {
          setDeleteConfirmOpen(false);
          void handleDeleteCourse();
        }}
        onCancel={() => setDeleteConfirmOpen(false)}
      />

      <ConfirmDialog
        open={archiveConfirmOpen}
        title="クラスをアーカイブ"
        message={`「${detail?.name ?? ''}」と、その試験・演習 ${detail?.exams.length ?? 0} 件・お知らせを、一覧と集計、受講者の画面から外します。受講者は、このクラスの試験の結果や演習の履歴も見られなくなります。先に、「成績・受験記録」の「自分のコードを保存」を案内してください。何も削除されず、教員は成績を見られます。いつでも元に戻せます。`}
        confirmLabel="アーカイブする"
        tone="primary"
        onConfirm={() => {
          setArchiveConfirmOpen(false);
          void handleArchive(true);
        }}
        onCancel={() => setArchiveConfirmOpen(false)}
      />

      {copyOpen && detail && (
        <CopyExamsDialog
          course={detail}
          onCopied={(count, target) => {
            setCopyOpen(false);
            setResetNotice(`${count}件を「${target.name}」へ非公開で複製しました。`);
            onChanged();
          }}
          onCancel={() => setCopyOpen(false)}
        />
      )}

      {renameTarget && (
        <RenameAccountDialog
          account={renameTarget}
          onRenamed={(displayName) => {
            setResetNotice(`${renameTarget.studentNumber} の氏名を「${displayName}」に直しました。`);
            setRenameTarget(null);
            void load();
          }}
          onCancel={() => setRenameTarget(null)}
        />
      )}

      <ConfirmDialog
        open={resetTarget !== null}
        title="パスワードを再発行"
        message={`${resetTarget?.studentNumber ?? ''} ${resetTarget?.displayName ?? ''} に新しい初期パスワードを発行します。今のパスワードは使えなくなり、ログイン中の端末はすべてログアウトされます（受験中の場合は再ログインが必要です）。よろしいですか？`}
        confirmLabel="再発行する"
        onConfirm={() => {
          const target = resetTarget;
          setResetTarget(null);
          if (target) void handleResetPassword(target);
        }}
        onCancel={() => setResetTarget(null)}
      />

      <ConfirmDialog
        open={logoutTarget !== null}
        title="ログアウトさせる"
        message={`${logoutTarget?.studentNumber ?? ''} ${logoutTarget?.displayName ?? ''} を、ログイン中のすべての端末からログアウトさせます。パスワードは変わらないので、本人は同じパスワードで再ログインできます（受験中の場合、未保存の編集は失われることがあります）。よろしいですか？`}
        confirmLabel="ログアウトさせる"
        onConfirm={() => {
          const target = logoutTarget;
          setLogoutTarget(null);
          if (target) void handleForceLogout(target);
        }}
        onCancel={() => setLogoutTarget(null)}
      />

      <ConfirmDialog
        open={removeTarget !== null}
        title="クラスから外す"
        message={`${removeTarget?.studentNumber ?? ''} ${removeTarget?.displayName ?? ''} をこのクラスから外します。アカウントと提出は残ります。受験や演習の記録がある試験の一覧には「履修外」と表示され、平均などの集計には入りません。よろしいですか？`}
        confirmLabel="外す"
        onConfirm={() => {
          const target = removeTarget;
          setRemoveTarget(null);
          if (target) void handleRemove(target.userId);
        }}
        onCancel={() => setRemoveTarget(null)}
      />
    </section>
  );
}
