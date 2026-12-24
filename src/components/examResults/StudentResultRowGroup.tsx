import { useEffect, useState } from 'react';
import { useLatestRef } from '../../hooks/useLatestRef';
import { getSubmissionDetail, setExtraAttempts, setLateAccess, setTimeExtension } from '../../api/exams';
import { ApiError } from '../../api/client';
import type { ExamResults, StudentResultRow, StudentTaskCell, SubmissionDetail, TaskResultColumn } from '../../types/exam';
import { formatDateTime, formatDateTimeSeconds, formatDuration } from './format';
import { statusGlyph, statusTextColor } from '../../lib/status';
import { SubmissionDetailView } from './SubmissionDetailView';
import { useNow } from '../../hooks/useNow';
import { useOnChange } from '../../hooks/useOnChange';
import { datetimeLocalToIso, formatDayTime, toDatetimeLocalValue } from '../../lib/datetime';
import type { FeedbackDrafts } from '../../hooks/useFeedbackDrafts';
import { ActivityCompact } from '../ActivityLogView';
import { NO_VALUE } from '../../lib/noValue';
import { AttemptDevices } from './AttemptDevices';
import { SignalBadges, SignalPanel } from '../AttemptSignals';
import { ErrorText } from '../ErrorText';
import { NAME_LEFT, NUMBER_WIDTH, pinStyle, TOGGLE_WIDTH } from './pinnedColumns';

// One student's row in ExamResultsPage: the row shows the scores and a
// summary of any accommodation; the accordion holds the accommodations
// (time extension, extra attempts, 差し戻し), per-task results and code.
function accommodationSummary(extraMinutes: number, extraAttempts: number, lateClosesAt: string | null): string {
  return [
    extraMinutes > 0 && `延長 ${extraMinutes}分`,
    extraAttempts > 0 && `追加 ${extraAttempts}回`,
    lateClosesAt && `受付 ${formatDayTime(lateClosesAt)}まで`,
  ]
    .filter(Boolean)
    .join('・');
}

// この生徒の受付終了: a make-up exam after the exam closed for the others.
function LateAccessCell({
  exam,
  student,
  attemptsLeft,
  readOnly,
  onChange,
}: {
  exam: ExamResults['exam'];
  student: StudentResultRow;
  attemptsLeft: boolean;
  readOnly: boolean;
  onChange: () => void;
}) {
  const saved = toDatetimeLocalValue(student.lateClosesAt);
  const [text, setText] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const now = useNow(30_000);
  useOnChange(saved, setText);
  if (!exam.closesAt) return null;
  const examClosed = now >= Date.parse(exam.closesAt);
  const mayStart = !examClosed || (student.lateClosesAt !== null && now < Date.parse(student.lateClosesAt));

  async function save(value: string) {
    setSaving(true);
    setError(null);
    try {
      await setLateAccess(exam.id, student.id, datetimeLocalToIso(value));
      onChange();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '保存に失敗しました。');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <p className="field-label field-label--sm">この生徒の受付終了</p>
      {readOnly ? (
        <span className="text-sm">{student.lateClosesAt ? formatDayTime(student.lateClosesAt) : '試験と同じ'}</span>
      ) : (
        <span className="flex items-center gap-1">
          <input
            type="datetime-local"
            value={text}
            disabled={saving}
            onChange={(e) => setText(e.target.value)}
            aria-label={`${student.displayName}の受付終了日時`}
            title="試験の受付が終わった後も、この日時まではこの生徒だけ受験できます（追試など）。"
            className="input input--xs"
          />
          <button type="button" className="btn btn--sm" disabled={saving || !text || text === saved} onClick={() => void save(text)}>
            保存
          </button>
          {student.lateClosesAt && (
            <button type="button" className="btn btn--sm" disabled={saving} onClick={() => void save('')}>
              解除
            </button>
          )}
        </span>
      )}
      <ErrorText className="mt-1 text-xs">{error}</ErrorText>
      {!readOnly && student.state !== 'IN_PROGRESS' && examClosed && !mayStart && attemptsLeft && (
        <p className="mt-1 text-xs text-muted">受付が終了しています。受けさせるには、この生徒の受付終了を入れます。</p>
      )}
      {!readOnly && student.lateClosesAt && mayStart && !attemptsLeft && (
        <p className="mt-1 text-xs text-warning">受験回数が残っていません。「追加受験」も入れてください。</p>
      )}
      {!readOnly && student.lateClosesAt && exam.solutionsReleased && (
        <p className="mt-1 text-xs text-warning">
          この試験は解答例を公開しています。ほかの生徒はすでに見られるため、追試には別の問題を使うか、公開を止めてください。
        </p>
      )}
    </div>
  );
}

function NumberSettingCell({
  value,
  max,
  unit,
  label,
  title,
  onCommit,
}: {
  value: number;
  max: number;
  unit: string;
  label: string;
  title: string;
  onCommit: (n: number) => Promise<unknown>;
}) {
  const [text, setText] = useState(String(value));
  const [saved, setSaved] = useState(value);
  const [saving, setSaving] = useState(false);
  const [flash, setFlash] = useState(false);
  const [failed, setFailed] = useState(false);
  // Changed elsewhere, seen on a refresh.
  useOnChange(value, (v) => {
    setText(String(v));
    setSaved(v);
  });

  async function commit() {
    const n = Math.max(0, Math.min(max, Math.floor(Number(text) || 0)));
    setText(String(n));
    if (n === saved) return;
    setSaving(true);
    setFailed(false);
    try {
      await onCommit(n);
      setSaved(n);
      setFlash(true);
      setTimeout(() => setFlash(false), 1500);
    } catch {
      setText(String(saved));
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <span className="flex items-center gap-1">
      <input
        type="number"
        min={0}
        max={max}
        value={text}
        disabled={saving}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
        className="input input--xs w-14"
        aria-label={label}
        title={title}
      />
      <span className={`text-xs ${failed ? 'text-danger' : 'text-muted'}`}>
        {unit}
        {flash ? ' ✓' : failed ? ' 保存失敗' : ''}
      </span>
    </span>
  );
}

function inProgressText(p: NonNullable<StudentResultRow['inProgress']>, taskCount: number): string {
  return [
    `開始 ${formatDateTime(p.startedAt)}`,
    p.deadline && `締切 ${formatDateTime(p.deadline)}`,
    `下書きあり ${p.draftedTasks} / ${taskCount} 問`,
    p.lastSavedAt ? `最後の保存 ${formatDateTime(p.lastSavedAt)}` : 'まだ保存がありません',
  ]
    .filter(Boolean)
    .join(' ・ ');
}

// A task's score and verdict in the student's row.
function TaskCell({ cell, handedIn }: { cell: StudentTaskCell | undefined; handedIn: boolean }) {
  if (!cell?.status) {
    return <td className="whitespace-nowrap px-3 py-2 text-xs text-muted">{handedIn ? '未提出' : NO_VALUE}</td>;
  }
  return (
    <td className="whitespace-nowrap px-3 py-2">
      {cell.score}{' '}
      <span className={`text-xs font-bold ${statusTextColor(cell.status)}`}>
        {statusGlyph(cell.status)} {cell.status}
      </span>
      {cell.hasFeedback && (
        <span className="ml-1 text-xs" title="コメント済み">
          <span aria-hidden="true">💬</span>
          <span className="sr-only">コメント済み</span>
        </span>
      )}
    </td>
  );
}

interface StudentResultRowGroupProps {
  exam: ExamResults['exam'];
  student: StudentResultRow;
  tasks: TaskResultColumn[];
  // An accommodation that other parts of the page show was saved.
  onChanged: () => Promise<void> | void;
  expanded: boolean;
  onToggle: () => void;
  onRevert: () => void;
  reverting: boolean;
  // The caller may only view this exam: accommodations and 差し戻し are shown,
  // not changeable.
  readOnly: boolean;
  // One column per task (score + verdict) in the row itself.
  showTasks: boolean;
  feedback: FeedbackDrafts;
  // How many regrades ended since the page was opened.
  regradeCount: number;
  // Load the submitted code with the page (a link to this one student).
  loadAtOnce?: boolean;
}

export function StudentResultRowGroup({
  exam,
  student,
  tasks,
  onChanged,
  expanded,
  onToggle,
  onRevert,
  reverting,
  readOnly,
  showTasks,
  feedback,
  regradeCount,
  loadAtOnce = false,
}: StudentResultRowGroupProps) {
  const { id: examId, maxAttempts } = exam;
  const [extraAttempts, setExtraAttemptsState] = useState(student.extraAttempts);
  const [extraMinutes, setExtraMinutes] = useState(student.extraMinutes);
  useOnChange(student.extraAttempts, setExtraAttemptsState);
  useOnChange(student.extraMinutes, setExtraMinutes);
  // What `detail` was loaded for: a new submission or a regrade outdates it.
  const resultsKey = `${student.lastSubmittedAt}|${regradeCount}`;
  const [detailOf, setDetailOf] = useState<string | null>(null);
  const [detail, setDetail] = useState<SubmissionDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  async function loadDetail(attemptNumber?: number) {
    if (loadingDetail) return;
    setLoadingDetail(true);
    setDetailError(null);
    try {
      setDetail(await getSubmissionDetail(examId, student.id, attemptNumber));
      setDetailOf(resultsKey);
    } catch (err) {
      setDetailError(err instanceof ApiError ? err.message : '提出内容の取得に失敗しました。');
    } finally {
      setLoadingDetail(false);
    }
  }

  const loadDetailRef = useLatestRef(loadDetail);
  const loadNow = loadAtOnce && student.lastSubmittedAt !== null;
  useEffect(() => {
    if (!loadNow) return;
    const id = setTimeout(() => void loadDetailRef.current(), 0);
    return () => clearTimeout(id);
  }, [loadNow, loadDetailRef]);

  const hasUnsaved = [`signals:${student.gradedAttemptId}`, ...(detail?.tasks ?? []).map((t) => t.submissionId), ...(detail?.attempts ?? []).map((a) => a.id)].some(
    (id) => id !== null && id in feedback.drafts,
  );

  return (
    <tbody>
      <tr
        onClick={onToggle}
        className="data-table__row data-table__row--action"
      >
        <td className="data-table__pin px-1 py-2 text-center" style={pinStyle('0', TOGGLE_WIDTH)}>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggle();
            }}
            aria-expanded={expanded}
            aria-label={`${student.displayName}の詳細を${expanded ? '閉じる' : '開く'}`}
            className="px-2 text-muted hover:text-default"
          >
            {expanded ? '▼' : '▶'}
          </button>
        </td>
        <th
          scope="row"
          className="data-table__pin truncate px-3 py-2 text-left font-normal"
          style={pinStyle(TOGGLE_WIDTH, NUMBER_WIDTH)}
          title={student.studentNumber}
        >
          {student.studentNumber}
        </th>
        <td className="data-table__pin whitespace-nowrap px-3 py-2" style={pinStyle(NAME_LEFT)}>
          {student.displayName}
          {!student.enrolled && (
            <span className="badge ml-1 text-xs" title="今はこの試験のクラスに入っていません。平均などの集計には含めていません。">
              履修外
            </span>
          )}
          {hasUnsaved && <span className="ml-2 text-xs font-bold text-warning">● 未保存のコメント</span>}
        </td>
        <td className="whitespace-nowrap px-3 py-2 text-right font-bold tabular-nums">
          {student.lastSubmittedAt ? student.totalScore : <span className="font-normal text-muted">{NO_VALUE}</span>}
          {student.grading && (
            <span
              className="badge badge--highlight badge--solid ml-1 text-xs"
              title="最新の提出をサーバーで採点中です（通常は数秒）。完了するまでは前回までの結果を表示しています。自動で更新されます。"
            >
              採点中
            </span>
          )}
        </td>
        {showTasks &&
          tasks.map((task) => (
            <TaskCell key={task.id} cell={student.results.find((r) => r.taskId === task.id)} handedIn={student.lastSubmittedAt !== null} />
          ))}
        <td className="whitespace-nowrap px-3 py-2 text-muted">
          {student.attemptCount > 0 ? `${student.attemptCount}回` : NO_VALUE}
          {maxAttempts !== null && (
            <span title="この生徒の受験可能回数（追加分を含む）"> / {maxAttempts + extraAttempts}</span>
          )}
          {student.inProgress && (
            <span className="badge badge--accent ml-1 text-xs" title={inProgressText(student.inProgress, tasks.length)}>
              受験中 {student.inProgress.draftedTasks}/{tasks.length}問
            </span>
          )}
        </td>
        <td className="whitespace-nowrap px-3 py-2 text-muted">
          {accommodationSummary(extraMinutes, maxAttempts === null ? 0 : extraAttempts, student.lateClosesAt) || NO_VALUE}
        </td>
        <td
          className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-muted"
          title={student.startedAt ? `開始: ${formatDateTime(student.startedAt)}` : undefined}
        >
          {formatDuration(student.elapsedSeconds)}
        </td>
        <td className="whitespace-nowrap px-3 py-2">
          {student.signals.length > 0 ? <SignalBadges signals={student.signals} /> : <span className="text-muted">{NO_VALUE}</span>}
        </td>
        <td className="px-3 py-2 text-xs">
          {student.activity ? <ActivityCompact activity={student.activity} /> : <span className="text-muted">{NO_VALUE}</span>}
        </td>
        <td
          className="whitespace-nowrap px-3 py-2 tabular-nums text-muted"
          title={student.lastSubmittedAt ? formatDateTimeSeconds(student.lastSubmittedAt) : undefined}
        >
          {formatDateTime(student.lastSubmittedAt)}
        </td>
      </tr>
      {expanded && (
        <tr className="border-t border-default bg-base">
          <td colSpan={10 + (showTasks ? tasks.length : 0)} className="px-3 py-3">
            {student.inProgress && (
              <p className="mb-3 text-sm">
                <span className="font-bold">受験中</span>（{student.inProgress.attemptNumber}回目） ・{' '}
                {inProgressText(student.inProgress, tasks.length)}
              </p>
            )}
            <SignalPanel
              examId={examId}
              student={student}
              attemptId={student.gradedAttemptId}
              feedback={feedback}
              readOnly={readOnly}
              onChanged={onChanged}
            />
            {student.taskNumbers && (
              <p className="mb-4 text-xs">
                <span className="font-bold">この生徒の画面での問題の順番</span>：
                {student.taskNumbers.map((n, i) => `問題${i + 1}＝${tasks.find((t) => t.order === n - 1)?.title ?? n}`).join('、')}
              </p>
            )}
            <AttemptDevices student={student} />
            <section aria-label={`${student.displayName}の個別対応`} className="mb-4 flex flex-wrap items-end gap-x-6 gap-y-3">
              <div>
                <p className="field-label field-label--sm">時間延長</p>
                {readOnly ? (
                  <span className="text-sm">{extraMinutes > 0 ? `${extraMinutes}分` : 'なし'}</span>
                ) : (
                  <NumberSettingCell
                    value={student.extraMinutes}
                    max={600}
                    unit="分"
                    label={`${student.displayName}の時間延長（分）`}
                    title="時間延長（分）— 0で解除"
                    onCommit={async (n) => {
                      await setTimeExtension(examId, student.id, n);
                      setExtraMinutes(n);
                    }}
                  />
                )}
              </div>
              <div>
                <p className="field-label field-label--sm">追加受験</p>
                {maxAttempts === null ? (
                  <span className="text-sm text-muted">無制限の試験</span>
                ) : readOnly ? (
                  <span className="text-sm">{extraAttempts > 0 ? `${extraAttempts}回` : 'なし'}</span>
                ) : (
                  <NumberSettingCell
                    value={student.extraAttempts}
                    max={100}
                    unit="回"
                    label={`${student.displayName}の追加受験回数`}
                    title="この生徒だけに追加で認める受験回数 — 0で解除。差し戻しと違い、これまでの提出は残ります。"
                    onCommit={async (n) => {
                      await setExtraAttempts(examId, student.id, n);
                      setExtraAttemptsState(n);
                    }}
                  />
                )}
              </div>
              <LateAccessCell
                exam={exam}
                student={student}
                attemptsLeft={maxAttempts === null || student.attemptCount < maxAttempts + extraAttempts}
                readOnly={readOnly}
                onChange={onChanged}
              />
              {!readOnly && (
                <div className="ml-auto">
                  <button
                    type="button"
                    onClick={onRevert}
                    disabled={student.state === 'NOT_STARTED' || reverting}
                    title="この生徒の受験結果をすべて削除し、受験をなかったことにします。"
                    className="btn btn--danger btn--outline btn--sm"
                  >
                    {reverting ? '削除中...' : '差し戻し'}
                  </button>
                </div>
              )}
            </section>
            <table className="w-full min-w-max text-xs">
              <caption className="sr-only">{student.displayName}の問題別結果</caption>
              <thead className="text-muted">
                <tr>
                  <th scope="col" className="whitespace-nowrap px-2 py-1 text-left">問題</th>
                  <th scope="col" className="whitespace-nowrap px-2 py-1 text-left">結果</th>
                  <th scope="col" className="whitespace-nowrap px-2 py-1 text-left">打鍵数</th>
                  <th scope="col" className="whitespace-nowrap px-2 py-1 text-left">解答時間</th>
                </tr>
              </thead>
              <tbody>
                {tasks.map((task) => {
                  const cell = student.results.find((r) => r.taskId === task.id);
                  return (
                    <tr key={task.id} className="border-t border-faint">
                      <th scope="row" className="whitespace-nowrap px-2 py-1.5 text-left font-normal">
                        {task.title}（{task.points}点）
                      </th>
                      <td className="whitespace-nowrap px-2 py-1.5">
                        {cell?.status ? (
                          <span className={`font-bold ${statusTextColor(cell.status)}`}>
                            {statusGlyph(cell.status)} {cell.status}
                          </span>
                        ) : (
                          <span className="text-muted">未提出</span>
                        )}{' '}
                        <span className="text-muted">({cell?.score ?? 0})</span>
                        {cell?.pasteCount !== null && cell?.pasteCount !== undefined && cell.pasteCount > 0 && (
                          <span
                            title={`打鍵数: ${cell.keystrokeCount} / 貼り付け回数: ${cell.pasteCount} / 貼り付け文字数: ${cell.pastedCharCount}`}
                            className="callout callout--warning ml-1 px-1 text-xs font-bold text-default"
                          >
                                            貼付{' '}
                            {cell.pasteCount}
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-muted">
                        {cell?.keystrokeCount ?? NO_VALUE}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-muted">
                        {formatDuration(cell?.timeSpentSeconds ?? null)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {student.lastSubmittedAt && (
              <div className="mt-3">
                {!detail && (
                  <button
                    onClick={() => void loadDetail()}
                    disabled={loadingDetail}
                    className="btn btn--sm"
                  >
                    {loadingDetail ? '読み込み中...' : '提出コードと結果を表示'}
                  </button>
                )}
                {detail && detailOf !== resultsKey && (
                  <p className="mb-2 text-xs">
                    この表示のあとに、結果が更新されました。
                    <button type="button" className="link ml-1" disabled={loadingDetail} onClick={() => void loadDetail()}>
                      読み込む
                    </button>
                  </p>
                )}
                <ErrorText className="mt-1 text-xs">{detailError}</ErrorText>
                {detail && (
                  <SubmissionDetailView
                    examId={examId}
                    readOnly={readOnly}
                    feedback={feedback}
                    detail={detail}
                    loading={loadingDetail}
                    onSelectAttempt={(n) => void loadDetail(n)}
                    onAttemptFeedbackSaved={(attemptId, comment) =>
                      setDetail(
                        (prev) =>
                          prev && {
                            ...prev,
                            attempts: prev.attempts.map((a) => (a.id === attemptId ? { ...a, feedback: comment } : a)),
                          },
                      )
                    }
                    onFeedbackSaved={(submissionId, comment) =>
                      setDetail(
                        (prev) =>
                          prev && {
                            ...prev,
                            tasks: prev.tasks.map((t) => (t.submissionId === submissionId ? { ...t, feedback: comment } : t)),
                          },
                      )
                    }
                  />
                )}
              </div>
            )}
          </td>
        </tr>
      )}
    </tbody>
  );
}
