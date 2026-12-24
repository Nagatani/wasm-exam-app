import { readLastTask } from '../../lib/examLastTask';
import { useState } from 'react';
import { useNow } from '../../hooks/useNow';
import { useNavigate } from '../../lib/routerContext';
import { getStudentExam, startAttempt } from '../../api/student';
import { ApiError } from '../../api/client';
import { StartExamDialog } from '../StartExamDialog';
import { scheduleLabel, sortExamsBySchedule } from '../../lib/examSchedule';
import { prewarmClientRunner } from '../../runner/clientRunner';
import { LANGUAGE_LABEL } from '../../lib/language';
import { formatDayTime } from '../../lib/datetime';
import { missingRuntimes, type Readiness } from '../../hooks/useStudentOverview';
import { useAuth } from '../../contexts/useAuth';
import { hasNewReturn, readReturnedSeen } from '../../lib/returnedSeen';
import type { StudentExamSummary } from '../../types/student';

function attemptLimitLabel(exam: StudentExamSummary): string {
  if (exam.maxAttempts === null) return '受験回数: 無制限';
  return `受験回数: ${exam.attemptsUsed}/${exam.maxAttempts}`;
}

/**
 * The student's exams, nearest deadline first (examSchedule.ts), with their
 * countdowns and the 受験する / 受験を再開する / 結果を見る buttons. 受験する
 * opens StartExamDialog first; the attempt starts only from its 開始する. A
 * fresh start waits for the exam's browser runtimes (never a resume: that
 * attempt's clock is already running). Used by the dashboard (the exams that
 * need doing) and the 試験 page (all of them).
 */
export function StudentExamList({ exams, ready }: { exams: StudentExamSummary[]; ready: Readiness }) {
  const navigate = useNavigate();
  const { profile } = useAuth();
  const [seen] = useState(() => (profile ? readReturnedSeen(profile.id) : {}));
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [confirmStart, setConfirmStart] = useState<StudentExamSummary | null>(null);
  // For the countdowns; ticks once a minute (they show minutes at most).
  const now = useNow(60_000);

  async function enterFirstTask(examId: string) {
    const state = await getStudentExam(examId);
    if (state.exam.tasks.length === 0) {
      setError('この試験にはまだ問題が登録されていません。');
      return;
    }
    const drafted = state.attempt?.draftedTaskIds ?? [];
    // Back to the task they had open; on another computer, the first without a draft.
    const last = state.attempt && readLastTask(state.attempt.id);
    const next =
      state.exam.tasks.find((t) => t.id === last) ??
      state.exam.tasks.find((t) => !drafted.includes(t.id)) ??
      state.exam.tasks[0];
    navigate(`/student/exams/${examId}/tasks/${next.id}`);
  }

  async function handleResume(examId: string) {
    setBusyId(examId);
    setError(null);
    try {
      await enterFirstTask(examId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '試験の再開に失敗しました。');
    } finally {
      setBusyId(null);
    }
  }

  async function handleStartNew(examId: string, startCode: string) {
    setBusyId(examId);
    setError(null);
    try {
      setStartError(null);
      await startAttempt(examId, startCode);
      await enterFirstTask(examId);
    } catch (err) {
      // A wrong 合言葉: another try in the same dialog.
      if (confirmStart?.needsStartCode && err instanceof ApiError && [403, 429].includes(err.status)) {
        setStartError(err.message);
        return;
      }
      setError(err instanceof ApiError ? err.message : '試験の開始に失敗しました。');
      setConfirmStart(null);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      {error && (
        <p role="alert" className="mb-4 text-sm text-danger">
          {error}
        </p>
      )}
      <ul className="card card--flush card--divided">
        {sortExamsBySchedule(exams).map((exam) => {
          const busy = busyId === exam.id;
          const schedule = scheduleLabel(exam, now);
          // Only gate a *fresh* start — an attempt already in progress has
          // its clock running, so blocking resume would just burn more of
          // the student's exam time waiting instead of less.
          const missing = exam.hasInProgress ? [] : missingRuntimes(exam.languages, ready);
          const blockedByRuntime = missing.length > 0;
          return (
            <li
              key={exam.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
            >
              <div>
                <p className="font-bold">
                  {exam.title}
                  {exam.courseName && (
                    <span className="well ml-2 px-1.5 py-0.5 text-xs font-normal text-muted">
                      {exam.courseName}
                    </span>
                  )}
                  {exam.isNew && <span className="badge badge--highlight ml-2 text-xs">新着</span>}
                  {exam.isTrial && (
                    <span
                      className="badge badge--neutral ml-2 text-xs"
                      title="操作に慣れるための試験です。成績の平均には含まれません。"
                    >
                      お試し
                    </span>
                  )}
                  {exam.hasInProgress && (
                    <span className="badge badge--accent badge--solid ml-2 text-xs">
                      受験中
                    </span>
                  )}
                  {hasNewReturn(exam, seen) && (
                    <span
                      className="badge badge--success badge--solid ml-2 text-xs"
                      title="得点・結果の詳細・先生からのコメントのどれかが、前に見たときより新しくなっています。"
                    >
                      返却あり
                    </span>
                  )}
                  {exam.scoresHeld && exam.attemptsUsed > 0 && !exam.hasInProgress && !exam.grading && (
                    <span className="badge badge--neutral ml-2 text-xs" title="先生が確認してから、得点を返却します。">
                      提出済み・返却待ち
                    </span>
                  )}
                  {exam.grading && (
                    <span className="badge badge--highlight badge--solid ml-2 text-xs">
                      採点中
                    </span>
                  )}
                </p>
                {exam.description && (
                  <p className="whitespace-pre-wrap text-sm text-muted">{exam.description}</p>
                )}
                <p className="text-sm text-muted">
                  問題数: {exam.taskCount} ・ 制限時間: {exam.timeLimitMinutes}分 ・{' '}
                  {attemptLimitLabel(exam)}
                  {exam.latestScore !== null &&
                    ` ・ 前回: ${exam.latestScore}/${exam.totalPoints}点`}
                </p>
                {schedule && (
                  <p
                    className={`text-sm font-bold ${
                      schedule.tone === 'danger'
                        ? 'text-danger'
                        : schedule.tone === 'warning'
                          ? 'text-warning'
                          : 'text-muted'
                    }`}
                  >
                    {schedule.text}
                  </p>
                )}
                {!exam.notYetOpen && exam.closed && (
                  <p className="text-sm font-bold text-danger">
                    受付終了{exam.closesAt && `（${formatDayTime(exam.closesAt)}）`}
                  </p>
                )}
                {!schedule && !exam.notYetOpen && !exam.closed && exam.closesAt && (
                  <p className="text-sm text-muted">締切 {formatDayTime(exam.closesAt)}</p>
                )}
              </div>
              <div className="flex gap-2">
                {exam.attemptsUsed > 0 && !exam.hasInProgress && (
                  <button
                    type="button"
                    onClick={() => navigate(`/student/exams/${exam.id}/finished`)}
                    className="btn btn--lg"
                  >
                    結果を見る
                  </button>
                )}
                {exam.hasInProgress ? (
                  <button
                    type="button"
                    onClick={() => handleResume(exam.id)}
                    disabled={busy}
                    className="btn btn--primary btn--lg"
                  >
                    {busy ? '読み込み中...' : '受験を再開する'}
                  </button>
                ) : exam.canStart ? (
                  <div className="flex flex-col items-end gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setStartError(null);
                        setConfirmStart(exam);
                      }}
                      disabled={busy || blockedByRuntime}
                      title={
                        blockedByRuntime
                          ? `${missing.map((l) => LANGUAGE_LABEL[l]).join('・')} の実行環境の準備が完了するまで開始できません（試験時間の浪費を防ぐため）。`
                          : undefined
                      }
                      className="btn btn--primary btn--lg"
                    >
                      {busy
                        ? '読み込み中...'
                        : blockedByRuntime
                          ? '準備中...'
                          : exam.attemptsUsed > 0
                            ? 'もう一度受験する'
                            : '受験する'}
                    </button>
                    {blockedByRuntime && (
                      <button
                        type="button"
                        onClick={() => missing.forEach((l) => prewarmClientRunner(l))}
                        className="text-xs font-bold text-accent underline hover:opacity-80"
                      >
                        今すぐ準備する（{missing.map((l) => LANGUAGE_LABEL[l]).join('・')}）
                      </button>
                    )}
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      <StartExamDialog
        exam={confirmStart}
        starting={confirmStart !== null && busyId === confirmStart.id}
        error={startError}
        onStart={(startCode) => confirmStart && void handleStartNew(confirmStart.id, startCode)}
        onCancel={() => setConfirmStart(null)}
      />
    </>
  );
}
