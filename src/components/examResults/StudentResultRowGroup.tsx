import { Fragment, useState } from 'react';
import { getSubmissionDetail, setExtraAttempts, setTimeExtension } from '../../api/exams';
import { ApiError } from '../../api/client';
import type { StudentResultRow, SubmissionDetail, TaskResultColumn } from '../../types/exam';
import { statusGlyph } from '../../lib/status';
import { STATUS_COLOR, formatDateTime, formatDuration } from './format';
import { SubmissionDetailView } from './SubmissionDetailView';

// One student's row in ExamResultsPage, with the accordion (per-task
// results, time extension, extra attempts, 差し戻し, submitted code).
function NumberSettingCell({
  value,
  max,
  unit,
  title,
  onCommit,
}: {
  value: number;
  max: number;
  unit: string;
  title: string;
  onCommit: (n: number) => Promise<unknown>;
}) {
  const [text, setText] = useState(String(value));
  const [saved, setSaved] = useState(value);
  const [saving, setSaving] = useState(false);
  const [flash, setFlash] = useState(false);
  const [failed, setFailed] = useState(false);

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
        className="w-14 rounded border border-mp-border bg-mp-bg px-1 py-0.5 text-xs text-mp-fg"
        title={title}
      />
      <span className={`text-xs ${failed ? 'text-mp-red' : 'text-mp-muted'}`}>
        {unit}
        {flash ? ' ✓' : failed ? ' 保存失敗' : ''}
      </span>
    </span>
  );
}

interface StudentResultRowGroupProps {
  examId: string;
  student: StudentResultRow;
  tasks: TaskResultColumn[];
  maxAttempts: number | null;
  expanded: boolean;
  onToggle: () => void;
  onRevert: () => void;
  reverting: boolean;
  // The caller may only view this exam: accommodations and 差し戻し are shown,
  // not changeable.
  readOnly: boolean;
}

export function StudentResultRowGroup({
  examId,
  student,
  tasks,
  maxAttempts,
  expanded,
  onToggle,
  onRevert,
  reverting,
  readOnly,
}: StudentResultRowGroupProps) {
  const [extraAttempts, setExtraAttemptsState] = useState(student.extraAttempts);
  const [detail, setDetail] = useState<SubmissionDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  async function loadDetail(attemptNumber?: number) {
    if (loadingDetail) return;
    setLoadingDetail(true);
    setDetailError(null);
    try {
      setDetail(await getSubmissionDetail(examId, student.id, attemptNumber));
    } catch (err) {
      setDetailError(err instanceof ApiError ? err.message : '提出内容の取得に失敗しました。');
    } finally {
      setLoadingDetail(false);
    }
  }

  return (
    <Fragment>
      <tr
        onClick={onToggle}
        className="cursor-pointer border-t border-mp-border even:bg-mp-surface/50 hover:bg-mp-surface-hover"
      >
        <td className="px-1 py-2 text-center">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggle();
            }}
            aria-expanded={expanded}
            aria-label={`${student.displayName}の設問別の詳細を${expanded ? '閉じる' : '開く'}`}
            className="px-2 text-mp-muted hover:text-mp-fg"
          >
            {expanded ? '▼' : '▶'}
          </button>
        </td>
        <th scope="row" className="whitespace-nowrap px-3 py-2 text-left font-normal">
          {student.studentNumber}
        </th>
        <td className="whitespace-nowrap px-3 py-2">{student.displayName}</td>
        <td className="whitespace-nowrap px-3 py-2 font-bold">
          {student.totalScore}
          {student.grading && (
            <span
              className="ml-1 rounded bg-mp-purple px-1.5 py-0.5 text-xs font-bold text-mp-btn-fg"
              title="最新の提出をサーバーで採点中です（通常は数秒）。完了するまでは前回までの結果を表示しています。再読み込みで更新されます。"
            >
              採点中
            </span>
          )}
        </td>
        <td className="whitespace-nowrap px-3 py-2 text-mp-muted">
          {student.attemptCount > 0 ? `${student.attemptCount}回` : '-'}
          {maxAttempts !== null && (
            <span title="この生徒の受験可能回数（追加分を含む）"> / {maxAttempts + extraAttempts}</span>
          )}
        </td>
        <td className="whitespace-nowrap px-3 py-2" onClick={(e) => e.stopPropagation()}>
          {readOnly ? (
            <span className="text-mp-muted">{student.extraMinutes > 0 ? `${student.extraMinutes}分` : '—'}</span>
          ) : (
          <NumberSettingCell
            value={student.extraMinutes}
            max={600}
            unit="分"
            title="時間延長（分）— 0で解除"
            onCommit={(n) => setTimeExtension(examId, student.id, n)}
          />
          )}
        </td>
        <td className="whitespace-nowrap px-3 py-2" onClick={(e) => e.stopPropagation()}>
          {maxAttempts === null ? (
            <span className="text-xs text-mp-muted" title="この試験は受験回数が無制限です">
              無制限
            </span>
          ) : readOnly ? (
            <span className="text-mp-muted">{student.extraAttempts > 0 ? `${student.extraAttempts}回` : '—'}</span>
          ) : (
            <NumberSettingCell
              value={student.extraAttempts}
              max={100}
              unit="回"
              title="この生徒だけに追加で認める受験回数 — 0で解除。差し戻しと違い、これまでの提出は残ります。"
              onCommit={async (n) => {
                await setExtraAttempts(examId, student.id, n);
                setExtraAttemptsState(n);
              }}
            />
          )}
        </td>
        <td
          className="whitespace-nowrap px-3 py-2 text-mp-muted"
          title={student.startedAt ? `開始: ${formatDateTime(student.startedAt)}` : undefined}
        >
          {formatDuration(student.elapsedSeconds)}
        </td>
        <td className="whitespace-nowrap px-3 py-2 text-mp-muted">
          {formatDateTime(student.lastSubmittedAt)}
        </td>
        <td className="whitespace-nowrap px-3 py-2">
          {readOnly ? (
            <span className="text-xs text-mp-muted">閲覧のみ</span>
          ) : (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onRevert();
            }}
            disabled={!student.lastSubmittedAt || reverting}
            title="この生徒の受験結果をすべて削除し、受験をなかったことにします。"
            className="rounded border border-mp-red/50 px-3 py-1 text-sm text-mp-red hover:bg-mp-red hover:text-mp-btn-fg disabled:opacity-50"
          >
            {reverting ? '削除中...' : '差し戻し'}
          </button>
          )}
        </td>
      </tr>
      {expanded && (
        <tr className="border-t border-mp-border bg-mp-bg">
          <td colSpan={10} className="px-3 py-3">
            <table className="w-full min-w-max text-xs">
              <caption className="sr-only">{student.displayName}の設問別結果</caption>
              <thead className="text-mp-muted">
                <tr>
                  <th scope="col" className="whitespace-nowrap px-2 py-1 text-left">設問</th>
                  <th scope="col" className="whitespace-nowrap px-2 py-1 text-left">結果</th>
                  <th scope="col" className="whitespace-nowrap px-2 py-1 text-left">打鍵数</th>
                  <th scope="col" className="whitespace-nowrap px-2 py-1 text-left">解答時間</th>
                </tr>
              </thead>
              <tbody>
                {tasks.map((task) => {
                  const cell = student.results.find((r) => r.taskId === task.id);
                  return (
                    <tr key={task.id} className="border-t border-mp-border/50">
                      <th scope="row" className="whitespace-nowrap px-2 py-1.5 text-left font-normal">
                        {task.title}（{task.points}点）
                      </th>
                      <td className="whitespace-nowrap px-2 py-1.5">
                        {cell?.status ? (
                          <span className={`font-bold ${STATUS_COLOR[cell.status]}`}>
                            {statusGlyph(cell.status)} {cell.status}
                          </span>
                        ) : (
                          <span className="text-mp-muted">未提出</span>
                        )}{' '}
                        <span className="text-mp-muted">({cell?.score ?? 0})</span>
                        {cell?.pasteCount !== null && cell?.pasteCount !== undefined && cell.pasteCount > 0 && (
                          <span
                            title={`打鍵数: ${cell.keystrokeCount} / 貼り付け回数: ${cell.pasteCount} / 貼り付け文字数: ${cell.pastedCharCount}`}
                            className="ml-1 rounded border border-mp-orange/40 bg-mp-orange/15 px-1 text-xs font-bold text-mp-fg"
                          >
                            <span aria-hidden="true">📋</span>
                            <span className="sr-only">貼り付け </span>
                            {cell.pasteCount}
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-mp-muted">
                        {cell?.keystrokeCount ?? '-'}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-mp-muted">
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
                    className="rounded border border-mp-border bg-mp-surface px-3 py-1 text-xs font-bold hover:bg-mp-surface-hover disabled:opacity-50"
                  >
                    {loadingDetail ? '読み込み中...' : '提出コードと結果を表示'}
                  </button>
                )}
                {detailError && <p className="mt-1 text-xs text-mp-red">{detailError}</p>}
                {detail && (
                  <SubmissionDetailView
                    detail={detail}
                    loading={loadingDetail}
                    onSelectAttempt={(n) => void loadDetail(n)}
                  />
                )}
              </div>
            )}
          </td>
        </tr>
      )}
    </Fragment>
  );
}
