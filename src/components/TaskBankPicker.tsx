import { withFiles } from '../../shared/taskFiles.js';
import { missingImagesMessage } from '../lib/missingImages';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { getTaskBankTags, searchTaskBank } from '../api/taskBank';
import { duplicateTask, getTask, importTasksIntoExam } from '../api/tasks';
import { ApiError } from '../api/client';
import { ALL_LANGUAGES, LANGUAGE_LABEL } from '../lib/language';
import type {
  Language,
  TaskBankEntry,
  TaskBankScope,
  TaskBankSort,
  TaskBankTagMatch,
  TaskDetail,
} from '../types/exam';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { Link } from '../lib/router';
import { MarkdownBody } from './MarkdownBody';
import { TagInput } from './TagInput';
import { ErrorText } from './ErrorText';

interface TaskBankPickerProps {
  examId: string;
  onClose: () => void;
  // Called after a task is added (duplicated) or a file imported, so the
  // parent can reload its own task list. Doesn't close the picker — a
  // teacher typically wants to add more than one task per visit.
  onAdded: () => void;
}

const SCOPE_LABEL: Record<TaskBankScope, string> = {
  all: 'すべて（担当＋公開）',
  editable: '担当する試験の問題（共同担当を含む）',
  mine: '自分が作成した試験の問題',
  public: '公開されている問題',
};

const SORT_LABEL: Record<TaskBankSort, string> = {
  newest: '新着順',
  title: 'タイトル順',
  points: '配点順',
};

// Modal: search across every task the caller can discover (their own +
// anything another teacher marked public — see server/src/routes/taskBank.ts)
// and add one or more into `examId` via the existing duplicate-into-exam
// endpoint, or import a previously exported JSON file. No separate "bank" data
// model — every task ever authored is itself a bank entry.

// Past use of a bank task: exam correct rate and practice solve count.
function TaskUsage({ stats, label }: { stats: TaskBankEntry['stats']; label?: string }) {
  const parts: string[] = [];
  if (stats.examSubmissions > 0) {
    const rate = Math.round((stats.examAccepted / stats.examSubmissions) * 100);
    parts.push(`試験: 正答率 ${rate}%（${stats.examAccepted}/${stats.examSubmissions} 件）`);
  }
  if (stats.practiceStudents > 0) {
    parts.push(`演習: ${stats.practiceStudents} 人中 ${stats.practiceSolvedStudents} 人が正解`);
  }
  return (
    <p className="mt-0.5 text-xs text-muted" title="これまでの利用状況（集計のみ）">
      {label}
      {parts.length > 0 ? parts.join(' ・ ') : '利用実績なし'}
    </p>
  );
}

// The versions together. A student who practiced two of them counts twice.
function totalStats(all: TaskBankEntry['stats'][]): TaskBankEntry['stats'] {
  const sum = (key: keyof TaskBankEntry['stats']) => all.reduce((n, s) => n + s[key], 0);
  return {
    examSubmissions: sum('examSubmissions'),
    examAccepted: sum('examAccepted'),
    practiceStudents: sum('practiceStudents'),
    practiceSolvedStudents: sum('practiceSolvedStudents'),
  };
}

export function TaskBankPicker({ examId, onClose, onAdded }: TaskBankPickerProps) {
  const [q, setQ] = useState('');
  const [language, setLanguage] = useState<Language | ''>('');
  const [tags, setTags] = useState<string[]>([]);
  const [tagMatch, setTagMatch] = useState<TaskBankTagMatch>('any');
  const [truncated, setTruncated] = useState(false);
  const [scope, setScope] = useState<TaskBankScope>('all');
  const [sort, setSort] = useState<TaskBankSort>('newest');
  const [availableTags, setAvailableTags] = useState<string[]>([]);
  const [tasks, setTasks] = useState<TaskBankEntry[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [bulkAdding, setBulkAdding] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [previewCache, setPreviewCache] = useState<Record<string, TaskDetail>>({});
  const [previewLoading, setPreviewLoading] = useState<Record<string, boolean>>({});
  const [previewError, setPreviewError] = useState<Record<string, string>>({});
  const [addedFlash, setAddedFlash] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [importWarn, setImportWarn] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  function fetchTasks(overrideSort?: TaskBankSort): Promise<void> {
    return searchTaskBank({
      q: q.trim() || undefined,
      language: language || undefined,
      tags,
      tagMatch,
      scope,
      sort: overrideSort ?? sort,
    })
      .then(({ tasks: found, truncated }) => {
        setTasks(found);
        setTruncated(truncated);
        const foundIds = new Set(found.map((t) => t.id));
        setSelectedIds((prev) => new Set([...prev].filter((id) => foundIds.has(id))));
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : '問題バンクの検索に失敗しました。'))
      .finally(() => setLoading(false));
  }

  function search(overrideSort?: TaskBankSort): Promise<void> {
    setLoading(true);
    setError(null);
    return fetchTasks(overrideSort);
  }

  useEffect(() => {
    void fetchTasks();
    getTaskBankTags()
      .then(({ tags }) => setAvailableTags(tags))
      .catch(() => setAvailableTags([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useDialogFocus(true, dialogRef, onClose, closeButtonRef);

  function handleSearchSubmit(e: FormEvent) {
    e.preventDefault();
    void search();
  }

  function toggleSelect(taskId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  }

  function toggleSelectAll() {
    if (!tasks || tasks.length === 0) return;
    if (selectedIds.size === tasks.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(tasks.map((t) => t.id)));
    }
  }

  async function togglePreview(taskId: string) {
    const willExpand = !expandedIds.has(taskId);
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (willExpand) next.add(taskId);
      else next.delete(taskId);
      return next;
    });

    if (!willExpand || previewCache[taskId] || previewLoading[taskId]) return;

    setPreviewLoading((prev) => ({ ...prev, [taskId]: true }));
    setPreviewError((prev) => {
      const next = { ...prev };
      delete next[taskId];
      return next;
    });
    try {
      const { task } = await getTask(taskId);
      setPreviewCache((prev) => ({ ...prev, [taskId]: task }));
    } catch (err) {
      setPreviewError((prev) => ({
        ...prev,
        [taskId]: err instanceof ApiError ? err.message : 'プレビューの取得に失敗しました。',
      }));
    } finally {
      setPreviewLoading((prev) => ({ ...prev, [taskId]: false }));
    }
  }

  async function handleAdd(task: Pick<TaskBankEntry, 'id' | 'title'>) {
    setAddingId(task.id);
    setError(null);
    setAddedFlash(null);
    try {
      await duplicateTask(task.id, examId);
      setAddedFlash(`「${task.title}」を追加しました。`);
      onAdded();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '問題の追加に失敗しました。');
    } finally {
      setAddingId(null);
    }
  }

  async function handleBulkAdd() {
    if (!tasks || selectedIds.size === 0 || bulkAdding) return;
    const targets = tasks.filter((t) => selectedIds.has(t.id));
    if (targets.length === 0) return;

    setBulkAdding(true);
    setError(null);
    setAddedFlash(null);
    let addedCount = 0;
    const failedTitles: string[] = [];
    const remainingSelected = new Set(selectedIds);

    for (const task of targets) {
      try {
        await duplicateTask(task.id, examId);
        addedCount += 1;
        remainingSelected.delete(task.id);
      } catch {
        failedTitles.push(task.title);
      }
    }

    setSelectedIds(remainingSelected);
    if (addedCount > 0) {
      setAddedFlash(`${addedCount}件の問題をまとめて追加しました。`);
      onAdded();
    }
    if (failedTitles.length > 0) {
      setError(`一部の問題の追加に失敗しました: ${failedTitles.join('、')}`);
    }
    setBulkAdding(false);
  }

  async function handleImportFile(file: File) {
    setImporting(true);
    setImportError(null);
    setImportMsg(null);
    setImportWarn(null);
    try {
      const text = await file.text();
      let payload: unknown;
      try {
        payload = JSON.parse(text);
      } catch {
        throw new Error('JSONとして読み込めませんでした。エクスポートしたファイルを指定してください。');
      }
      const { tasks: imported, missingImages } = await importTasksIntoExam(examId, payload);
      setImportMsg(`${imported.length}件の問題をインポートしました。`);
      setImportWarn(missingImagesMessage(missingImages));
      onAdded();
    } catch (err) {
      setImportError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'インポートに失敗しました。',
      );
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="dialog-backdrop">
      <button
        type="button"
        tabIndex={-1}
        aria-label="閉じる"
        onClick={onClose}
        className="absolute inset-0 bg-scrim"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="問題バンクから追加"
        className="card relative flex max-h-[85vh] w-full max-w-4xl flex-col shadow-xl"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-bold">問題バンクから追加</h2>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="rounded px-2 py-1 text-muted hover:bg-raised hover:text-default"
          >
            ✕
          </button>
        </div>

        <search aria-label="問題バンクの検索">
          <form onSubmit={handleSearchSubmit} className="mb-3 flex flex-wrap items-start gap-2">
            <div className="min-w-40 flex-1">
              <label className="field-label field-label--sm" htmlFor="bank-q">
                キーワード検索
              </label>
              <input
                id="bank-q"
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="タイトル・問題文"
                className="input input--sm w-full py-1.5"
              />
            </div>
          <div>
            <label className="field-label field-label--sm" htmlFor="bank-lang">
              言語
            </label>
            <select
              id="bank-lang"
              value={language}
              onChange={(e) => setLanguage(e.target.value as Language | '')}
              className="input input--sm py-1.5"
            >
              <option value="">すべて</option>
              {ALL_LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {LANGUAGE_LABEL[l]}
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-32">
            <label className="field-label field-label--sm" htmlFor="bank-tags">
              タグ
            </label>
            <TagInput
              id="bank-tags"
              compact
              value={tags}
              onChange={setTags}
              suggestions={availableTags}
              placeholder="選ぶか入力"
            />
          </div>
          {tags.length > 1 && (
            <div>
              <label className="field-label field-label--sm" htmlFor="bank-tag-match">
                タグの条件
              </label>
              <select
                id="bank-tag-match"
                value={tagMatch}
                onChange={(e) => setTagMatch(e.target.value as TaskBankTagMatch)}
                className="input input--sm py-1.5"
              >
                <option value="any">いずれかを含む</option>
                <option value="all">すべてを含む</option>
              </select>
            </div>
          )}
          <div>
            <label className="field-label field-label--sm" htmlFor="bank-scope">
              範囲
            </label>
            <select
              id="bank-scope"
              value={scope}
              onChange={(e) => setScope(e.target.value as TaskBankScope)}
              className="input input--sm py-1.5"
            >
              {(Object.keys(SCOPE_LABEL) as TaskBankScope[]).map((s) => (
                <option key={s} value={s}>
                  {SCOPE_LABEL[s]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="field-label field-label--sm" htmlFor="bank-sort">
              並び替え
            </label>
            <select
              id="bank-sort"
              value={sort}
              onChange={(e) => {
                const next = e.target.value as TaskBankSort;
                setSort(next);
                void search(next);
              }}
              className="input input--sm py-1.5"
            >
              {(Object.keys(SORT_LABEL) as TaskBankSort[]).map((s) => (
                <option key={s} value={s}>
                  {SORT_LABEL[s]}
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            disabled={loading}
            className="btn btn--primary self-end"
          >
            {loading ? '検索中...' : '検索'}
          </button>
          </form>
        </search>

        {error && (
          <p role="alert" className="mb-2 text-sm text-danger">
            {error}
          </p>
        )}
        {addedFlash && (
          <p role="status" className="mb-2 text-sm font-bold text-success">
            {addedFlash}
          </p>
        )}

        {tasks && tasks.length > 0 && (
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <label className="flex cursor-pointer items-center gap-1.5 text-muted">
              <input
                type="checkbox"
                checked={selectedIds.size === tasks.length}
                onChange={toggleSelectAll}
              />
              すべて選択（{selectedIds.size} / {tasks.length} 件）
            </label>
            <button
              type="button"
              onClick={() => void handleBulkAdd()}
              disabled={selectedIds.size === 0 || bulkAdding || addingId !== null}
              className="btn btn--primary btn--sm"
            >
              {bulkAdding
                ? '追加中...'
                : `選択した ${selectedIds.size} 件をまとめて追加`}
            </button>
          </div>
        )}

        {truncated && tasks && (
          <p role="status" className="mb-2 text-xs text-caution">
            先頭の {tasks.length} 件だけを表示しています。条件を加えて絞り込んでください。
          </p>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto rounded border border-default">
          {loading ? (
            <p className="p-4 text-sm text-muted">検索中...</p>
          ) : !tasks || tasks.length === 0 ? (
            <p className="p-4 text-sm text-muted">条件に一致する問題がありません。</p>
          ) : (
            <ul className="divide-y">
              {tasks.map((t) => {
                const isExpanded = expandedIds.has(t.id);
                const detail = previewCache[t.id];
                const isPreviewLoading = previewLoading[t.id] ?? false;
                const rowPreviewError = previewError[t.id];
                const sampleCount = detail?.testCases.filter((tc) => tc.isSample).length ?? 0;
                const solution = detail?.solutions.find((s) => s.language === t.language)?.code;
                return (
                  <li key={t.id} className="p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex min-w-0 flex-1 items-start gap-2.5">
                        <input
                          type="checkbox"
                          checked={selectedIds.has(t.id)}
                          onChange={() => toggleSelect(t.id)}
                          aria-label={`${t.title}を選択`}
                          className="mt-1 shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="font-bold">{t.title}</p>
                          <p className="text-xs text-muted">
                            {LANGUAGE_LABEL[t.language]} ・ {t.points}点 ・ テスト{t.testCaseCount}件 ・{' '}
                            {t.mine ? '自分' : t.ownerName}（{t.examTitle}）
                            {t.isPublic && (
                              <span className="ml-1 rounded bg-accent-soft px-1 text-accent">公開</span>
                            )}
                          </p>
                          <TaskUsage
                            stats={totalStats([t.stats, ...t.pastVersions.map((v) => v.stats)])}
                            label={t.pastVersions.length > 0 ? `全${t.pastVersions.length + 1}版の合計 ` : undefined}
                          />
                          {t.pastVersions.length > 0 && (
                            <details className="mt-1 text-xs">
                              <summary className="cursor-pointer text-muted">過去の版 {t.pastVersions.length} 件</summary>
                              <ul className="mt-1 space-y-1">
                                {[t, ...t.pastVersions].map((v, i) => (
                                  <li key={v.id} className="well p-2">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span>
                                        {new Date(v.createdAt).getFullYear()}年{i === 0 && '（最新）'} ・ {v.examTitle}
                                        {v.title !== t.title && `「${v.title}」`} ・ {v.ownerName}
                                      </span>
                                      {i > 0 && (
                                        <button
                                          type="button"
                                          onClick={() => void handleAdd(v)}
                                          disabled={addingId === v.id || bulkAdding}
                                          className="btn btn--sm"
                                        >
                                          この版を追加
                                        </button>
                                      )}
                                    </div>
                                    <TaskUsage stats={v.stats} />
                                  </li>
                                ))}
                              </ul>
                            </details>
                          )}
                          {!isExpanded && t.statementPreview && (
                            <p className="mt-1 truncate text-xs text-muted">
                              {t.statementPreview}
                            </p>
                          )}
                          {t.tags.length > 0 && (
                            <p className="mt-1 flex flex-wrap gap-1">
                              {t.tags.map((tag) => (
                                <button
                                  key={tag}
                                  type="button"
                                  disabled={tags.includes(tag)}
                                  title="このタグを検索条件に加える（「検索」で反映）"
                                  onClick={() => setTags([...tags, tag])}
                                  className="well px-1.5 py-0.5 text-xs text-muted"
                                >
                                  {tag}
                                </button>
                              ))}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void togglePreview(t.id)}
                          aria-expanded={isExpanded}
                          className="btn btn--sunken text-xs px-2.5"
                        >
                          {isExpanded ? 'プレビューを閉じる' : 'プレビュー'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleAdd(t)}
                          disabled={addingId === t.id || bulkAdding}
                          className="btn btn--sunken"
                        >
                          {addingId === t.id ? '追加中...' : 'この試験に追加'}
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="well mt-3 p-3 text-xs">
                        {isPreviewLoading ? (
                          <p className="text-muted">プレビューを読み込み中...</p>
                        ) : rowPreviewError ? (
                          <p className="text-danger">{rowPreviewError}</p>
                        ) : detail ? (
                          <div className="space-y-3">
                            <div>
                              <p className="mb-1 font-bold text-muted">問題文</p>
                              {detail.statementMarkdown.trim() ? (
                                <div className="markdown-body text-sm">
                                  <MarkdownBody headingOffset={2}>{detail.statementMarkdown}</MarkdownBody>
                                </div>
                              ) : (
                                <p className="text-muted">（問題文は未入力です）</p>
                              )}
                            </div>

                            {detail.testCases.length > 0 && (
                              <div>
                                <p className="mb-1 font-bold text-muted">
                                  テストケース（{detail.testCases.length}件、うちサンプル {sampleCount}件）
                                </p>
                                <div className="space-y-2">
                                  {detail.testCases.map((tc, idx) => (
                                    <div
                                      key={tc.id}
                                      className="well well--surface grid gap-2 p-2 sm:grid-cols-2"
                                    >
                                      <div>
                                        <p className="mb-0.5 text-2xs text-muted">
                                          入力 {idx + 1}（{tc.isSample ? 'サンプル' : '非公開'}）
                                        </p>
                                        <pre className="max-h-24 overflow-auto whitespace-pre-wrap font-mono text-xs">
                                          {withFiles(tc.input, tc.files) || '（空）'}
                                        </pre>
                                      </div>
                                      <div>
                                        <p className="mb-0.5 text-2xs text-muted">期待される出力 {idx + 1}</p>
                                        <pre className="max-h-24 overflow-auto whitespace-pre-wrap font-mono text-xs">
                                          {withFiles(tc.expectedOutput, tc.expectedFiles) || '（空）'}
                                        </pre>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}

                            {detail.starterCode && detail.starterCode.trim() !== '' && (
                              <div>
                                <p className="mb-1 font-bold text-muted">初期テンプレート</p>
                                <pre className="well well--surface max-h-36 overflow-auto whitespace-pre p-2 font-mono text-xs">
                                  {detail.starterCode}
                                </pre>
                              </div>
                            )}
                            <div>
                              <p className="mb-1 font-bold text-muted">解答例</p>
                              {solution?.trim() ? (
                                <pre className="well well--surface max-h-36 overflow-auto whitespace-pre p-2 font-mono text-xs">
                                  {solution}
                                </pre>
                              ) : (
                                <p className="text-muted">（登録されていません）</p>
                              )}
                            </div>
                            <p>
                              <Link
                                to={`/teacher/exams/${t.examId}/tasks/${t.id}`}
                                target="_blank"
                                className="link"
                              >
                                元の問題を新しいタブで開く
                              </Link>
                            </p>
                          </div>
                        ) : null}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="mt-3 border-t border-default pt-3">
          <label className="inline-block cursor-pointer rounded text-sm font-bold text-accent hover:opacity-80 focus-within:outline-2 focus-within:outline-accent focus-within:outline-offset-2">
            {importing ? 'インポート中...' : 'JSONファイルからインポート'}
            <input
              type="file"
              accept="application/json"
              className="sr-only"
              disabled={importing}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void handleImportFile(file);
              }}
            />
          </label>
          <p className="text-xs text-muted">
            問題編集画面の「エクスポート」で書き出したJSONファイルをこの試験に取り込みます。
          </p>
          {importMsg && <p className="mt-1 text-sm font-bold text-success">{importMsg}</p>}
          {importWarn && <p className="mt-1 text-sm text-caution">{importWarn}</p>}
          <ErrorText className="mt-1 text-sm">{importError}</ErrorText>
        </div>
      </div>
    </div>
  );
}
