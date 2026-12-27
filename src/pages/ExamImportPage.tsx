import { useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../api/client';
import { listCourses } from '../api/courses';
import { checkImportFile, importExams, type FileExam } from '../api/exams';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState } from '../components/EmptyState';
import { ErrorText } from '../components/ErrorText';
import { ExamSettingsFields } from '../components/examDetail/ExamSettingsFields';
import { PageHeader } from '../components/layout/PageHeader';
import { SettingsSection } from '../components/layout/SideNavLayout';
import { TopBar } from '../components/layout/TopBar';
import { SegmentedControl } from '../components/SegmentedControl';
import { PartCheck } from '../components/teacher/PartCheck';
import { useNow } from '../hooks/useNow';
import { confirmLeaveIfDirty, useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { formatDayTime } from '../lib/datetime';
import {
  clearDates,
  daysUntil,
  firstDate,
  initialSettings,
  settingsToSend,
  settingsWarnings,
  shiftDates,
} from '../lib/examImport';
import type { ModeFilter } from '../lib/examListFilter';
import { IMPORT_HELP, IMPORT_PARTS, type ImportPart } from '../lib/exportParts';
import { LANGUAGE_LABEL } from '../lib/language';
import { missingImagesMessage } from '../lib/missingImages';
import { Link } from '../lib/router';
import type { CourseSummary } from '../types/course';
import type { ExamSettings, ExamStatus, ExamSummary } from '../types/exam';

interface Entry {
  inFile: FileExam;
  included: boolean;
  open: boolean;
  settings: ExamSettings;
}

interface Loaded {
  name: string;
  content: unknown;
  entries: Entry[];
}

const readFailure = (err: unknown, otherwise: string) => (err instanceof ApiError ? err.message : otherwise);

/**
 * インポート (/teacher/exams/import): the exams and practice sets of an
 * exported file: which of them to take, what of their tasks, and their
 * settings — one by one or all at once — before any of it is stored.
 */
export function ExamImportPage() {
  const [courses, setCourses] = useState<CourseSummary[]>([]);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [mode, setMode] = useState<ModeFilter>('ALL');
  const [query, setQuery] = useState('');
  const [parts, setParts] = useState<ReadonlySet<ImportPart>>(() => new Set(IMPORT_PARTS));
  const [publicTasks, setPublicTasks] = useState(false);
  const [busy, setBusy] = useState<'read' | 'import' | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ exams: ExamSummary[]; missingImages: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useUnsavedGuard(loaded !== null);

  async function read(file: File) {
    setBusy('read');
    setError(null);
    setDone(null);
    try {
      let content: unknown;
      try {
        content = JSON.parse(await file.text());
      } catch {
        setError('JSONとして読み込めませんでした。エクスポートした試験・演習のファイルを指定してください。');
        return;
      }
      const [{ exams }, { courses: all }] = await Promise.all([checkImportFile(content), listCourses()]);
      setCourses(all);
      setPublicTasks(false);
      setParts(new Set(IMPORT_PARTS));
      setMode('ALL');
      setQuery('');
      setLoaded({
        name: file.name,
        content,
        entries: exams.map((inFile) => ({
          inFile,
          included: true,
          open: exams.length === 1,
          settings: initialSettings(inFile, all),
        })),
      });
    } catch (err) {
      setError(readFailure(err, 'ファイルを読み込めませんでした。'));
    } finally {
      setBusy(null);
    }
  }

  const entries = loaded?.entries ?? [];
  const included = entries.filter((e) => e.included);
  // By the file's values: a card mustn't vanish while its title is typed.
  const isShown = ({ inFile: { settings } }: Entry) =>
    (mode === 'ALL' || settings.mode === mode) && settings.title.toLowerCase().includes(query.trim().toLowerCase());
  const shownCount = entries.filter(isShown).length;
  const notShown = included.filter((e) => !isShown(e)).length;
  // Something of it in an exam that is taken.
  const inFile = new Set(included.flatMap((e) => e.inFile.parts));
  const publishing = included.filter((e) => e.settings.status === 'PUBLISHED');

  const update = (change: (entry: Entry, index: number) => Entry) =>
    setLoaded((prev) => prev && { ...prev, entries: prev.entries.map(change) });
  const updateOne = (index: number, patch: Partial<Entry>) => update((e, i) => (i === index ? { ...e, ...patch } : e));
  const updateChosen = (change: (s: ExamSettings) => ExamSettings) =>
    update((e) => (e.included ? { ...e, settings: change(e.settings) } : e));

  function submit(e: FormEvent) {
    e.preventDefault();
    if (publishing.length > 0) setConfirming(true);
    else void run();
  }

  async function run() {
    if (!loaded) return;
    setConfirming(false);
    setBusy('import');
    setError(null);
    try {
      const chosen = loaded.entries.flatMap((e, index) => (e.included ? [{ index, settings: settingsToSend(e.settings) }] : []));
      setDone(await importExams(loaded.content, chosen, {
        parts: IMPORT_PARTS.filter((p) => parts.has(p)),
        publicTasks: publicTasks && parts.has('bank'),
      }));
      setLoaded(null);
    } catch (err) {
      setError(readFailure(err, 'インポートに失敗しました。'));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="page">
      <TopBar
        breadcrumbs={[
          { label: 'ダッシュボード', to: '/teacher' },
          { label: '試験・演習', to: '/teacher/exams' },
          { label: 'インポート' },
        ]}
        beforeNavigate={confirmLeaveIfDirty(loaded !== null)}
      />
      <main id="main-content" tabIndex={-1} className="max-w-3xl outline-none">
        <PageHeader
          title="インポート"
          description="エクスポートした試験・演習のファイルを読み込み、クラスや日程などの設定を確かめてから取り込みます。「取り込む」を押すまで何も登録しません。"
        />

        <input
          ref={inputRef}
          type="file"
          accept="application/json,.json"
          aria-label="試験・演習のJSONファイル"
          className="sr-only"
          tabIndex={-1}
          disabled={busy !== null}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void read(file);
          }}
        />
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => inputRef.current?.click()}
            className={`btn ${loaded ? 'btn--sunken' : 'btn--primary'}`}
          >
            {busy === 'read' ? '読み込み中...' : loaded ? '別のファイルを選ぶ' : 'ファイルを選ぶ'}
          </button>
          {loaded ? (
            <span className="min-w-0 break-all text-sm text-muted">{loaded.name}</span>
          ) : (
            <Link to="/teacher/help/data-import" className="link text-sm">
              ほかのシステムの問題を移す手順
            </Link>
          )}
        </div>

        {done && <Imported {...done} />}
        {!loaded && <ErrorText className="mb-3 text-sm">{error}</ErrorText>}

        {loaded && (
          <form onSubmit={submit} aria-label="インポートの設定" className="settings-form">
            <SettingsSection
              title="まとめて設定"
              description="チェックを入れた試験・演習のすべてに反映します。1件ずつの変更は、下の「設定を変更」から行えます。"
            >
              <BulkSettings
                courses={courses}
                settings={included.map((e) => e.settings)}
                onChange={updateChosen}
              />
            </SettingsSection>

            <SettingsSection
              title="取り込む内容"
              description="問題文・初期コード・配点・比較方法・サンプル・画像は、いつも取り込みます。"
            >
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {IMPORT_PARTS.map((part) => (
                  <PartCheck
                    key={part}
                    part={part}
                    help={IMPORT_HELP[part]}
                    absent={!inFile.has(part)}
                    checked={parts.has(part)}
                    onChange={(on) => setParts(new Set(IMPORT_PARTS.filter((p) => (p === part ? on : parts.has(p)))))}
                  />
                ))}
              </div>
              {parts.has('bank') && included.some((e) => e.inFile.tasks.some((t) => t.isPublic)) && (
                <label className="mt-3 flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={publicTasks}
                    onChange={(e) => setPublicTasks(e.target.checked)}
                  />
                  <span>
                    問題バンクへの公開を引き継ぐ
                    <span className="block text-xs text-muted">
                      ファイルで公開になっている問題を、ほかの教員も問題バンクで見つけられるようにします。オフなら、すべて非公開で取り込みます。
                    </span>
                  </span>
                </label>
              )}
            </SettingsSection>

            <SettingsSection title={`取り込む試験・演習（${included.length} / ${entries.length}件）`}>
              {entries.length > 1 && (
                <>
                  <search aria-label="試験・演習の絞り込み" className="mb-3 flex flex-wrap items-center gap-2">
                    <SegmentedControl
                      label="種別で絞り込み"
                      options={[
                        ['ALL', 'すべて'],
                        ['EXAM', '試験'],
                        ['PRACTICE', '演習'],
                      ]}
                      value={mode}
                      onChange={setMode}
                    />
                    <input
                      type="search"
                      aria-label="タイトルで絞り込み"
                      placeholder="タイトルで絞り込み"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.preventDefault();
                      }}
                      className="input input--sm"
                    />
                  </search>
                  <div className="mb-2 flex flex-wrap items-center gap-3 text-sm">
                    <button type="button" className="link" onClick={() => update((e) => (isShown(e) ? { ...e, included: true } : e))}>
                      表示中の{shownCount}件をすべて選ぶ
                    </button>
                    <button type="button" className="link" onClick={() => update((e) => ({ ...e, included: false }))}>
                      選択をすべて外す
                    </button>
                    {notShown > 0 && (
                      <span className="text-xs text-muted">選択中のうち{notShown}件は絞り込みで表示していません</span>
                    )}
                  </div>
                </>
              )}
              {shownCount === 0 && <EmptyState message="条件に一致する試験・演習はありません。" />}
              <ul className="space-y-3">
                {entries.map((entry, i) => isShown(entry) && (
                  <EntryCard
                    key={i}
                    entry={entry}
                    index={i}
                    courses={courses}
                    onChange={(patch) => updateOne(i, patch)}
                  />
                ))}
              </ul>
            </SettingsSection>

            <ErrorText className="mt-3 text-sm">{error}</ErrorText>
            <div className="form-actions">
              <button type="submit" disabled={busy !== null || included.length === 0} className="btn btn--primary">
                {busy === 'import' ? '取り込み中...' : `${included.length}件を取り込む`}
              </button>
              <span className="text-xs text-muted">
                {publishing.length > 0 ? `うち${publishing.length}件は公開した状態で取り込みます` : 'すべて非公開で取り込みます'}
              </span>
            </div>
          </form>
        )}

        <ConfirmDialog
          open={confirming}
          title="公開した状態で取り込む"
          message={`${publishing.map((e) => `「${e.settings.title}」`).join('、')}は、取り込むとすぐに公開されます（公開開始日時があれば、その日時から）。よろしいですか？`}
          confirmLabel="取り込んで公開する"
          tone="primary"
          onConfirm={() => void run()}
          onCancel={() => setConfirming(false)}
        />
      </main>
    </div>
  );
}

function Imported({ exams, missingImages }: { exams: ExamSummary[]; missingImages: number }) {
  const warning = missingImagesMessage(missingImages);
  return (
    <div role="status" className="callout callout--success mb-4 text-sm">
      <p className="mb-1 font-bold">{exams.length}件を取り込みました。</p>
      <ul className="space-y-1">
        {exams.map((exam) => (
          <li key={exam.id}>
            <Link to={`/teacher/exams/${exam.id}`} className="link">
              {exam.title}
            </Link>
            （{exam.taskCount}問・{exam.status === 'PUBLISHED' ? '公開' : '非公開'}）
          </li>
        ))}
      </ul>
      {warning && <p className="mt-2 text-caution">{warning}</p>}
    </div>
  );
}

function BulkSettings({
  courses,
  settings,
  onChange,
}: {
  courses: CourseSummary[];
  settings: ExamSettings[];
  onChange: (change: (s: ExamSettings) => ExamSettings) => void;
}) {
  const [day, setDay] = useState('');
  const first = firstDate(settings);
  const days = first ? daysUntil(first, day) : null;
  // The one value they all have, or '' for a mixture.
  const common = <T,>(of: (s: ExamSettings) => T): T | undefined =>
    settings.every((s) => of(s) === of(settings[0]!)) && settings.length > 0 ? of(settings[0]!) : undefined;
  const courseId = common((s) => s.courseId);
  const status = common((s) => s.status);

  return (
    <>
      <div className="flex flex-wrap gap-4">
        <div className="min-w-0">
          <label className="field-label" htmlFor="import-course">
            クラス
          </label>
          <select
            id="import-course"
            className="input max-w-full"
            value={courseId === undefined ? 'mixed' : (courseId ?? '')}
            onChange={(e) => onChange((s) => ({ ...s, courseId: e.target.value || null }))}
          >
            {courseId === undefined && (
              <option value="mixed" disabled>
                （それぞれの設定）
              </option>
            )}
            <option value="">（クラスなし・全生徒に公開）</option>
            {courses.filter((c) => !c.archivedAt).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.term ? `（${c.term}）` : ''}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="field-label" htmlFor="import-status">
            公開ステータス
          </label>
          <select
            id="import-status"
            className="input"
            value={status ?? 'mixed'}
            onChange={(e) => onChange((s) => ({ ...s, status: e.target.value as ExamStatus }))}
          >
            {status === undefined && (
              <option value="mixed" disabled>
                （それぞれの設定）
              </option>
            )}
            <option value="DRAFT">非公開</option>
            <option value="PUBLISHED">公開中</option>
          </select>
        </div>
      </div>

      {first && (
        <div className="mt-3">
          <label className="field-label" htmlFor="import-first-day">
            日程
          </label>
          <p className="mb-1 text-xs text-muted">
            いちばん早い日時は {formatDayTime(first)} です。新しい日付を選ぶと、すべての日時を同じ日数だけずらします（時刻はそのまま）。
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="import-first-day"
              type="date"
              className="input"
              value={day}
              onChange={(e) => setDay(e.target.value)}
            />
            <button
              type="button"
              className="btn btn--sunken"
              disabled={!days}
              onClick={() => {
                onChange((s) => shiftDates(s, days!));
                setDay('');
              }}
            >
              {days ? `${Math.abs(days)}日${days > 0 ? '後' : '前'}にずらす` : '日程をずらす'}
            </button>
            <button type="button" className="btn btn--sunken" onClick={() => onChange(clearDates)}>
              日程を空にする
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function EntryCard({
  entry: { inFile, included, open, settings },
  index,
  courses,
  onChange,
}: {
  entry: Entry;
  index: number;
  courses: CourseSummary[];
  onChange: (patch: Partial<Entry>) => void;
}) {
  const now = useNow(60_000);
  const id = `import-${index}-`;
  const course = courses.find((c) => c.id === settings.courseId);
  const end = settings.mode === 'EXAM' ? settings.closesAt : settings.dueAt;
  const warnings = included ? settingsWarnings(settings, inFile.course, now) : [];
  return (
    <li className="card">
      <div className="flex items-start gap-3">
        <input
          type="checkbox"
          id={`${id}included`}
          className="mt-1"
          checked={included}
          onChange={(e) => onChange({ included: e.target.checked })}
        />
        <div className="min-w-0 flex-1">
          <label htmlFor={`${id}included`} className="break-words font-bold">
            {settings.title || '（タイトルなし）'}
          </label>
          <p className="text-xs text-muted">
            {settings.mode === 'PRACTICE' ? '演習' : `試験 ${settings.timeLimitMinutes ?? 60}分`}・{inFile.tasks.length}問・
            {inFile.totalPoints}点・{course ? course.name : 'クラスなし'}・{settings.status === 'PUBLISHED' ? '公開' : '非公開'}
          </p>
          {(settings.opensAt || end) && (
            <p className="text-xs text-muted">
              {settings.opensAt && `${formatDayTime(settings.opensAt)} 開始`}
              {settings.opensAt && end && '・'}
              {end && `${formatDayTime(end)} ${settings.mode === 'EXAM' ? '受付終了' : '目安の期限'}`}
            </p>
          )}
          {warnings.map((w) => (
            <p key={w} className="mt-1 text-xs text-caution">
              {w}
            </p>
          ))}
        </div>
        {included && (
          <button
            type="button"
            className="btn btn--sunken btn--sm shrink-0"
            aria-expanded={open}
            aria-label={`「${settings.title}」の設定を${open ? '閉じる' : '変更'}`}
            onClick={() => onChange({ open: !open })}
          >
            {open ? '閉じる' : '設定を変更'}
          </button>
        )}
      </div>
      {included && open && (
        <div className="mt-3 border-t border-default pt-3">
          <details className="mb-3 text-sm">
            <summary className="cursor-pointer">含まれる問題（{inFile.tasks.length}問）</summary>
            <ol className="mt-1 space-y-1 pl-5">
              {inFile.tasks.map((t, i) => (
                <li key={i}>
                  {i + 1}. {t.title || '（タイトルなし）'}
                  <span className="ml-2 text-xs text-muted">
                    {LANGUAGE_LABEL[t.language]}・{t.points}点・テストケース{t.testCaseCount}件
                  </span>
                </li>
              ))}
            </ol>
          </details>
          <ExamSettingsFields
            value={settings}
            onChange={(patch) => onChange({ settings: { ...settings, ...patch } })}
            courses={courses}
            idPrefix={id}
            headingLevel={3}
          />
        </div>
      )}
    </li>
  );
}
