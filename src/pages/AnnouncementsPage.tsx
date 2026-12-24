import { LoadErrorNotice } from '../components/LoadErrorNotice';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { TopBar } from '../components/layout/TopBar';
import { PageHeader } from '../components/layout/PageHeader';
import { SkeletonRows } from '../components/Skeleton';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { MarkdownBody } from '../components/MarkdownBody';
import { ApiError } from '../api/client';
import { createAnnouncement, deleteAnnouncement, listAnnouncements, updateAnnouncement } from '../api/announcements';
import { listCourses } from '../api/courses';
import { datetimeLocalToIso, formatDateTime, toDatetimeLocalValue } from '../lib/datetime';
import { confirmLeaveIfDirty, useUnsavedGuard } from '../hooks/useUnsavedGuard';
import type { Announcement, AnnouncementInput } from '../types/announcement';
import type { CourseSummary } from '../types/course';
import { useNow } from '../hooks/useNow';
import { ErrorText } from '../components/ErrorText';
import { confirmDiscard } from '../lib/leaveGuard';

const EMPTY: AnnouncementInput = { title: '', body: '', courseId: null, startsAt: null, expiresAt: null };

const DISCARD = {
  title: '書きかけのお知らせがあります',
  message: '保存していない内容は失われます。よろしいですか？',
  confirmLabel: '破棄する',
};

// お知らせ: notices on the students' dashboards, to every student or one
// course, optionally until a date. Any teacher may write or edit them.
export function AnnouncementsPage() {
  const [announcements, setAnnouncements] = useState<Announcement[] | null>(null);
  // null = couldn't be loaded.
  const [courses, setCourses] = useState<CourseSummary[] | null>([]);
  const [preview, setPreview] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState<AnnouncementInput>(EMPTY);
  // The announcement being edited in the form; null = a new one.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<Announcement | null>(null);
  // What the form started from (empty, or the announcement being edited).
  const [baseline, setBaseline] = useState<AnnouncementInput>(EMPTY);
  const dirty = JSON.stringify(form) !== JSON.stringify(baseline);
  useUnsavedGuard(dirty);
  const now = useNow(60_000);

  const [loadError, setLoadError] = useState<string | null>(null);
  const loadList = useCallback(() => {
    listAnnouncements()
      .then(({ announcements }) => {
        setAnnouncements(announcements);
        setLoadError(null);
      })
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : 'お知らせの取得に失敗しました。'));
  }, []);

  useEffect(() => {
    loadList();
    listCourses()
      .then(({ courses }) => setCourses(courses.filter((c) => !c.archivedAt)))
      .catch(() => setCourses(null));
  }, [loadList]);

  async function startEdit(a: Announcement) {
    if (dirty && !(await confirmDiscard(DISCARD))) return;
    const { title, body, courseId, startsAt, expiresAt } = a;
    const values = { title, body, courseId, startsAt, expiresAt };
    setEditingId(a.id);
    setForm(values);
    setBaseline(values);
    setError(null);
    // The form is above the list: bring it into view (after the dialog gave
    // the focus back).
    requestAnimationFrame(() => titleRef.current?.focus());
  }

  async function handleClear() {
    if (dirty && !(await confirmDiscard(DISCARD))) return;
    resetForm();
  }

  function resetForm() {
    setEditingId(null);
    setForm(EMPTY);
    setBaseline(EMPTY);
    setPreview(false);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (form.startsAt && form.expiresAt && form.startsAt >= form.expiresAt) {
      setError('表示の終了日時は、開始日時より後にしてください。');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (editingId) {
        await updateAnnouncement(editingId, form);
      } else {
        await createAnnouncement(form);
      }
      // Reload: the list rows carry the course and author names.
      const { announcements } = await listAnnouncements();
      setAnnouncements(announcements);
      resetForm();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'お知らせの保存に失敗しました。');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!toDelete) return;
    const target = toDelete;
    setToDelete(null);
    try {
      await deleteAnnouncement(target.id);
      setAnnouncements((list) => list?.filter((a) => a.id !== target.id) ?? null);
      if (editingId === target.id) resetForm();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'お知らせの削除に失敗しました。');
    }
  }

  return (
    <div className="page">
      <TopBar
        breadcrumbs={[{ label: 'ダッシュボード', to: '/teacher' }, { label: 'お知らせ' }]}
        beforeNavigate={confirmLeaveIfDirty(dirty)}
      />
      <main id="main-content" tabIndex={-1} className="outline-none">
        <PageHeader
          title="お知らせ"
          description="生徒のダッシュボードの上部に表示する連絡です。全員向けか、クラスごとに出せます。"
        />

        <form onSubmit={handleSubmit} className="card mb-6" aria-label={editingId ? 'お知らせの編集' : '新しいお知らせ'}>
          <h2 className="mb-3 text-sm font-bold">{editingId ? 'お知らせを編集' : '新しいお知らせ'}</h2>
          <label className="field-label" htmlFor="announcement-title">
            タイトル
          </label>
          <input
            ref={titleRef}
            id="announcement-title"
            className="input mb-3 w-full"
            maxLength={100}
            required
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
          />
          <label className="field-label" htmlFor="announcement-body">
            本文（任意・Markdown）
          </label>
          <textarea
            id="announcement-body"
            rows={4}
            maxLength={5000}
            className="input mb-2 w-full"
            value={form.body}
            onChange={(e) => setForm({ ...form, body: e.target.value })}
          />
          <button
            type="button"
            className="btn btn--sunken btn--sm mb-3"
            aria-expanded={preview}
            disabled={!form.body.trim()}
            onClick={() => setPreview((v) => !v)}
          >
            {preview ? 'プレビューを閉じる' : '本文をプレビュー'}
          </button>
          {preview && form.body.trim() && (
            <section aria-label="本文のプレビュー" className="well markdown-body mb-3 p-3 text-sm">
              <MarkdownBody headingOffset={3}>{form.body}</MarkdownBody>
            </section>
          )}
          <div className="mb-3 flex flex-wrap gap-4">
            <div>
              <label className="field-label" htmlFor="announcement-course">
                対象
              </label>
              <select
                id="announcement-course"
                className="input"
                value={form.courseId ?? ''}
                onChange={(e) => setForm({ ...form, courseId: e.target.value || null })}
              >
                <option value="">全員</option>
                {(courses ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.term ? `（${c.term}）` : ''}
                  </option>
                ))}
                {/* The course being edited stays named when the list is missing. */}
                {form.courseId && !(courses ?? []).some((c) => c.id === form.courseId) && (
                  <option value={form.courseId}>
                    {announcements?.find((a) => a.id === editingId)?.courseName ?? '（クラス）'}
                  </option>
                )}
              </select>
              {courses === null && (
                <ErrorText className="mt-1 text-xs">
                  クラスの一覧を取得できませんでした。クラス宛てに出すには、ページを開き直してください。
                </ErrorText>
              )}
            </div>
            <div>
              <label className="field-label" htmlFor="announcement-starts">
                表示の開始日時（任意）
              </label>
              <input
                id="announcement-starts"
                type="datetime-local"
                className="input"
                value={toDatetimeLocalValue(form.startsAt)}
                onChange={(e) => setForm({ ...form, startsAt: datetimeLocalToIso(e.target.value) })}
              />
            </div>
            <div>
              <label className="field-label" htmlFor="announcement-expires">
                表示の終了日時（任意）
              </label>
              <input
                id="announcement-expires"
                type="datetime-local"
                className="input"
                value={toDatetimeLocalValue(form.expiresAt)}
                onChange={(e) => setForm({ ...form, expiresAt: datetimeLocalToIso(e.target.value) })}
              />
            </div>
          </div>
          {error && (
            <p role="alert" className="mb-3 text-sm text-danger">
              {error}
            </p>
          )}
          <div className="flex items-center gap-2">
            <button type="submit" className="btn btn--primary" disabled={saving || !form.title.trim()}>
              {saving ? '保存中...' : editingId ? '更新する' : '掲載する'}
            </button>
            {(dirty || editingId) && (
              <button type="button" className="btn btn--sunken" onClick={() => void handleClear()}>
                {editingId ? '編集をやめる' : 'クリア'}
              </button>
            )}
          </div>
        </form>

        <section aria-labelledby="announcement-list-heading">
          <h2 id="announcement-list-heading" className="section-header__title mb-2">
            お知らせの一覧
          </h2>
          {announcements === null && loadError ? (
            <LoadErrorNotice message={loadError} onRetry={loadList} />
          ) : announcements === null ? (
            <SkeletonRows rows={3} />
          ) : announcements.length === 0 ? (
            <p className="text-sm text-muted">まだお知らせはありません。</p>
          ) : (
            <ul className="space-y-3">
              {announcements.map((a) => {
                const waiting = a.startsAt !== null && new Date(a.startsAt).getTime() > now;
                const expired = a.expiresAt !== null && new Date(a.expiresAt).getTime() <= now;
                return (
                  <li key={a.id} className="card">
                    <div className="mb-1 flex flex-wrap items-center gap-2">
                      <h3 className="font-bold">{a.title}</h3>
                      <span className="badge badge--neutral">{a.courseName ?? '全員'}</span>
                      {waiting && <span className="badge badge--accent">掲載前</span>}
                      {expired && <span className="badge badge--caution">表示終了</span>}
                      <span className="ml-auto flex gap-2">
                        <button type="button" className="btn btn--sm" onClick={() => void startEdit(a)}>
                          編集
                        </button>
                        <button type="button" className="btn btn--sm" onClick={() => setToDelete(a)}>
                          削除
                        </button>
                      </span>
                    </div>
                    <p className="mb-2 text-xs text-muted">
                      {formatDateTime(a.createdAt)}
                      {a.createdByName ? ` ・ ${a.createdByName}` : ''}
                      {a.startsAt ? ` ・ ${formatDateTime(a.startsAt)} から表示` : ''}
                      {a.expiresAt ? ` ・ ${formatDateTime(a.expiresAt)} まで表示` : ''}
                    </p>
                    {a.body && (
                      <div className="markdown-body text-sm">
                        <MarkdownBody headingOffset={3}>{a.body}</MarkdownBody>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </main>
      <ConfirmDialog
        open={toDelete !== null}
        title="お知らせの削除"
        message={`「${toDelete?.title ?? ''}」を削除します。生徒のダッシュボードからも消えます。`}
        confirmLabel="削除する"
        onConfirm={() => void handleDelete()}
        onCancel={() => setToDelete(null)}
      />
    </div>
  );
}
