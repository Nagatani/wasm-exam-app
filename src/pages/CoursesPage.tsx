import { courseDeletionMessage } from '../lib/deletionMessage';
import { useEffect, useState, type FormEvent } from 'react';
import { SkeletonRows } from '../components/Skeleton';
import { EmptyState } from '../components/EmptyState';
import { TopBar } from '../components/layout/TopBar';
import { PageHeader } from '../components/layout/PageHeader';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { FileLoadButton } from '../components/FileLoadButton';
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
  unenrollStudent,
} from '../api/courses';
import { bulkCreateStudents, forceLogoutStudent, resetStudentPassword } from '../api/students';
import type {
  BulkCreateResult,
  CourseDetail,
  CourseStudent,
  CourseSummary,
  EnrollResult,
} from '../types/course';
import { parseAccountRoster, parseRoster } from '../lib/roster';

const POPUP_BLOCKED_MESSAGE =
  '印刷用のウィンドウを開けませんでした（ポップアップがブロックされています）。「初期パスワード一覧を印刷」から開くか、このサイトのポップアップを許可してください。';

// Open a print-friendly window listing credential slips. False when the
// browser blocked the window (the caller says so).
function printCredentials(
  courseName: string,
  rows: { studentNumber: string; displayName: string; initialPassword: string }[],
): boolean {
  const w = window.open('', '_blank');
  if (!w) return false;
  const esc = (s: string) =>
    s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  const body = rows
    .map(
      (r) => `<tr><th scope="row">${esc(r.studentNumber)}</th><td>${esc(r.displayName)}</td><td class="pw">${esc(
        r.initialPassword,
      )}</td></tr>`,
    )
    .join('');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>初期パスワード一覧</title>
<style>body{font-family:sans-serif;padding:24px}h1{font-size:16px}table{border-collapse:collapse;width:100%}
th,td{border:1px solid #999;padding:6px 10px;text-align:left;font-size:13px}tbody th{font-weight:normal}.pw{font-family:monospace}
.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
p{font-size:12px;color:#555}</style></head><body>
<h1>${esc(courseName)} — 初期パスワード一覧</h1>
<p>初回ログイン後、生徒は必ずパスワードを変更してください。変更するとこの初期パスワードは無効になります。</p>
<table><caption class="sr-only">${esc(courseName)}の初期パスワード一覧</caption><thead><tr><th scope="col">学籍番号</th><th scope="col">氏名</th><th scope="col">初期パスワード</th></tr></thead><tbody>${body}</tbody></table>
</body></html>`);
  w.document.close();
  w.focus();
  w.print();
  return true;
}

export function CoursesPage() {
  const [courses, setCourses] = useState<CourseSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  function load() {
    listCourses()
      .then(({ courses }) => {
        setCourses(courses);
        setSelectedId((id) => (id && courses.some((c) => c.id === id) ? id : (courses[0]?.id ?? null)));
      })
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
          description="クラス（講義）を作成して生徒を登録すると、試験・演習の対象をクラスごとに絞れます。"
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
          <CreateCourseForm
            onCreated={(id) => {
              setShowCreate(false);
              setSelectedId(id);
              load();
            }}
          />
        )}

        {error && (
          <p role="alert" className="mb-4 text-sm text-danger">
            {error}
          </p>
        )}

        {courses === null ? (
          <SkeletonRows />
        ) : courses.length === 0 ? (
          <EmptyState message="まだクラスがありません。「+ 新規クラス」から作成してください。" />
        ) : (
          <div className="list-detail">
            <nav aria-label="クラス一覧" className="list-detail__list">
              <ul className="card card--flush card--divided overflow-hidden">
                {courses.map((course) => (
                  <li key={course.id}>
                    <button
                      type="button"
                      aria-current={selectedId === course.id ? 'true' : undefined}
                      onClick={() => setSelectedId(course.id)}
                      className="list-detail__item"
                    >
                      <span className="list-row__title">
                        {course.name}
                        {course.term && <span className="ml-2 text-sm font-normal text-muted">{course.term}</span>}
                      </span>
                      <span className="list-row__meta">
                        {course.enrollmentCount} 名 ・ {course.examCount} 試験
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </nav>
            <div className="list-detail__detail">
              {selectedId && (
                <CourseRosterPanel
                  key={selectedId}
                  courseId={selectedId}
                  onChanged={load}
                  onDeleted={() => {
                    setSelectedId(null);
                    load();
                  }}
                />
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

function CreateCourseForm({ onCreated }: { onCreated: (id: string) => void }) {
  const [name, setName] = useState('');
  const [term, setTerm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const { course } = await createCourse({ name, term: term || null });
      onCreated(course.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '作成に失敗しました。');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} aria-label="新しいクラス" className="card page-section max-w-lg">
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
      {error && (
        <p id="create-course-error" role="alert" className="mb-3 text-sm text-danger">
          {error}
        </p>
      )}
      <button type="submit" disabled={submitting} className="btn btn--primary">
        {submitting ? '作成中...' : '作成する'}
      </button>
    </form>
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
  const [resetNotice, setResetNotice] = useState<string | null>(null);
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

  async function handleEnroll() {
    const numbers = parseRoster(rosterText);
    if (numbers.length === 0) {
      setError('学籍番号を読み取れませんでした。');
      return;
    }
    setEnrolling(true);
    setError(null);
    try {
      const result = await enrollStudents(courseId, numbers);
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
    const students = parseAccountRoster(acctText);
    if (students.length === 0) {
      setError('「学籍番号,氏名」の形式で入力してください。');
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const result = await bulkCreateStudents({ students, courseId });
      setLastCreated(result);
      setAcctText('');
      await load();
      onChanged();
      if (result.created.length > 0 && !printCredentials(detail?.name ?? 'クラス', result.created)) {
        setError(POPUP_BLOCKED_MESSAGE);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'アカウント作成に失敗しました。');
    } finally {
      setCreating(false);
    }
  }

  function handlePrintAll() {
    const rows = (detail?.students ?? [])
      .filter((s): s is CourseStudent & { initialPassword: string } => s.initialPassword !== null)
      .map((s) => ({
        studentNumber: s.studentNumber,
        displayName: s.displayName,
        initialPassword: s.initialPassword,
      }));
    if (rows.length === 0) return;
    setError(null);
    if (!printCredentials(detail?.name ?? 'クラス', rows)) setError(POPUP_BLOCKED_MESSAGE);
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
      await resetStudentPassword(student.studentNumber);
      await load();
      setResetNotice(
        `${student.studentNumber} ${student.displayName} のパスワードを再発行しました。新しい初期パスワードを本人に伝えてください。`,
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'パスワードの再発行に失敗しました。');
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

  const hasInitialPasswords = detail?.students.some((s) => s.initialPassword !== null) ?? false;

  return (
    <section aria-label={detail ? `${detail.name}の詳細` : 'クラスの詳細'}>
      {error && (
        <p id={`course-roster-error-${courseId}`} role="alert" className="mb-2 text-sm text-danger">
          {error}
        </p>
      )}
      {resetNotice && (
        <p role="status" aria-live="polite" className="mb-2 text-sm text-success">
          {resetNotice}
        </p>
      )}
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
                  {
                    label: '初期パスワード一覧を印刷',
                    description: 'まだパスワードを変更していない生徒の初期パスワードを印刷します',
                    disabled: !hasInitialPasswords,
                    onSelect: handlePrintAll,
                  },
                  { label: 'クラスを削除', danger: true, onSelect: () => setDeleteConfirmOpen(true) },
                ]}
              />
            </div>
          </div>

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
                <div>
                  <label htmlFor={`acct-roster-${courseId}`} className="field-label">
                    学籍番号,氏名（1行に1人・CSV可）
                  </label>
                  <p id={`acct-roster-help-${courseId}`} className="mb-2 text-xs text-muted">
                    既存の学籍番号はスキップされます。作成後、初期パスワード一覧が印刷用に開きます。
                  </p>
                  <textarea
                    id={`acct-roster-${courseId}`}
                    rows={5}
                    className="input input--sm w-full font-mono"
                    placeholder={'s2600001,山田 太郎\ns2600002,佐藤 花子'}
                    value={acctText}
                    onChange={(e) => setAcctText(e.target.value)}
                    aria-invalid={Boolean(error)}
                    aria-describedby={
                      error
                        ? `acct-roster-help-${courseId} course-roster-error-${courseId}`
                        : `acct-roster-help-${courseId}`
                    }
                  />
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCreateAccounts}
                      disabled={creating || acctText.trim() === ''}
                      className="btn btn--primary btn--sm"
                    >
                      {creating ? '作成中...' : 'アカウントを作成'}
                    </button>
                    <FileLoadButton onLoaded={(loaded) => setAcctText(loaded)} />
                    {lastCreated && (
                      <span className="text-xs text-muted">
                        {lastCreated.created.length} 名作成 ・ {lastCreated.enrolled} 名をこのクラスに登録
                        {lastCreated.skipped.length > 0 && (
                          <span className="text-caution"> ・ 既存でスキップ: {lastCreated.skipped.join(', ')}</span>
                        )}
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <div>
                  <label htmlFor={`enroll-roster-${courseId}`} className="field-label">
                    学籍番号（1行に1人・CSV可）
                  </label>
                  <p id={`enroll-roster-help-${courseId}`} className="mb-2 text-xs text-muted">
                    すでにアカウントがある生徒をこのクラスに登録します。CSV は各行の先頭列を学籍番号として読みます。
                  </p>
                  <textarea
                    id={`enroll-roster-${courseId}`}
                    rows={5}
                    className="input input--sm w-full font-mono"
                    value={rosterText}
                    onChange={(e) => setRosterText(e.target.value)}
                    aria-invalid={Boolean(error)}
                    aria-describedby={
                      error
                        ? `enroll-roster-help-${courseId} course-roster-error-${courseId}`
                        : `enroll-roster-help-${courseId}`
                    }
                  />
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleEnroll}
                      disabled={enrolling || rosterText.trim() === ''}
                      className="btn btn--primary btn--sm"
                    >
                      {enrolling ? '追加中...' : '受講者を追加'}
                    </button>
                    <FileLoadButton onLoaded={(loaded) => setRosterText(loaded)} />
                    {lastResult && (
                      <span className="text-xs text-muted">
                        {lastResult.added} 名追加
                        {lastResult.alreadyEnrolled.length > 0 && ` ・ 既存 ${lastResult.alreadyEnrolled.length} 名`}
                        {lastResult.notFound.length > 0 && (
                          <span className="text-danger"> ・ 未登録アカウント: {lastResult.notFound.join(', ')}</span>
                        )}
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {detail.students.length === 0 ? (
            <EmptyState message="まだ受講者がいません。「+ 生徒を追加」から登録してください。" />
          ) : (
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
                  {detail.students.map((s) => (
                    <tr key={s.userId} className="border-t border-default">
                      <td className="px-3 py-1.5 tabular-nums">{s.studentNumber}</td>
                      <td className="px-3 py-1.5">{s.displayName}</td>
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
        </>
      )}

      <ConfirmDialog
        open={deleteConfirmOpen}
        title="クラスを削除"
        message={courseDeletionMessage(detail)}
        confirmLabel="削除する"
        onConfirm={() => {
          setDeleteConfirmOpen(false);
          void handleDeleteCourse();
        }}
        onCancel={() => setDeleteConfirmOpen(false)}
      />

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
