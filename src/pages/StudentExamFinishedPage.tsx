import { useCallback, useEffect, useRef, useState } from 'react';
import { deviceDeadline } from '../lib/serverClock';
import { useNavigate, useParams } from '../lib/routerContext';
import { Link } from '../lib/router';
import {
  getStudentExamResult,
  getSubmitPayload,
  submitExam,
} from '../api/student';
import { ApiError } from '../api/client';
import type {
  ExamResultPerTask,
  StudentExamResult,
  AttemptReview,
} from '../types/student';
import { UserDrawer } from '../components/UserDrawer';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { TaskLoadError } from '../components/TaskLoadError';
import { PageSkeleton } from '../components/Skeleton';
import { statusLabel, statusTextColor } from '../lib/status';
import { useLoadRetry } from '../hooks/useLoadRetry';
import { markReturnedSeen } from '../lib/returnedSeen';
import { useAuth } from '../contexts/useAuth';
import {
  clearBackup,
  clearBackups,
  examAttemptBackupPrefix,
  examBackupKey,
  readBackup,
} from '../lib/localBackup';
import { readLastTask } from '../lib/examLastTask';
import { RemainingTime } from '../components/RemainingTime';
import { UnsentCodeNotice } from '../components/student/UnsentCodeNotice';
import { useNow } from '../hooks/useNow';
import { useExamLive } from '../hooks/useExamLive';
import { ExamNotices } from '../components/student/ExamNotices';
import { formatTime } from '../lib/datetime';
import type { ExamNotice } from '../types/exam';

const HELD_POLL_MS = 10_000;

type Mode = 'loading' | 'review' | 'result';

// Backoff steps while polling grading status: 2s -> 3s -> 5s cap with ±20% jitter.
const GRADING_POLL_STEPS_MS = [2000, 3000, 5000] as const;

function nextGradingPollMs(step: number): number {
  const base = GRADING_POLL_STEPS_MS[Math.min(step, GRADING_POLL_STEPS_MS.length - 1)];
  return Math.round(base * (0.8 + Math.random() * 0.4));
}

function formatGradingQueueText(
  queuePosition?: number | null,
  gradingTotal?: number | null,
): string {
  if (queuePosition === 0) return '採点処理中...';
  if (typeof queuePosition === 'number' && queuePosition > 0) {
    if (typeof gradingTotal === 'number' && gradingTotal > 0) {
      return `採点待ち: ${queuePosition} 番目 / 全 ${gradingTotal} 件`;
    }
    return `採点待ち: ${queuePosition} 番目`;
  }
  return '採点中です…';
}

export function StudentExamFinishedPage() {
  const { examId } = useParams<{ examId: string }>();
  const navigate = useNavigate();
  const { profile } = useAuth();

  const [mode, setMode] = useState<Mode>('loading');
  const [payload, setPayload] = useState<AttemptReview | null>(null);
  const [result, setResult] = useState<StudentExamResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const { loadCount, retryNow, loadFailed } = useLoadRetry();
  const [submitStage, setSubmitStage] = useState<'none' | 'undrafted' | 'final'>('none');
  const [notices, setNotices] = useState<ExamNotice[]>([]);
  const autoSubmittedRef = useRef(false);
  const pollStepRef = useRef(0);
  // The attempt's deadline on this device's clock (lib/serverClock), set
  // with the payload; `deadlineReached`: it had passed by then.
  const [localDeadline, setLocalDeadline] = useState<number | null>(null);
  const [deadlineReached, setDeadlineReached] = useState(false);

  const profileId = profile?.id;
  const now = useNow(1000);

  const loadResult = useCallback(async () => {
    if (!examId) return;
    const data = await getStudentExamResult(examId);
    setResult(data);
    setMode('result');
    if (profileId && data.returnedAt) markReturnedSeen(profileId, examId, data.returnedAt);
  }, [examId, profileId]);

  // While the latest attempt is being graded on the judge, poll its result
  // with jittered backoff (2s -> 3s -> 5s cap, ±20% jitter), pausing while
  // the tab is hidden and resetting on visibility return.
  const isGrading = mode === 'result' && Boolean(result?.grading);
  useEffect(() => {
    if (!isGrading) {
      pollStepRef.current = 0;
      return;
    }

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const clearTimer = () => {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
    };

    const scheduleNext = () => {
      clearTimer();
      if (cancelled || document.hidden) return;
      const delay = nextGradingPollMs(pollStepRef.current);
      timerId = setTimeout(() => {
        timerId = null;
        if (cancelled || document.hidden) return;
        pollStepRef.current = Math.min(pollStepRef.current + 1, GRADING_POLL_STEPS_MS.length - 1);
        loadResult()
          .catch(() => {})
          .finally(() => {
            if (!cancelled) scheduleNext();
          });
      }, delay);
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        clearTimer();
      } else {
        pollStepRef.current = 0;
        clearTimer();
        loadResult()
          .catch(() => {})
          .finally(() => {
            if (!cancelled) scheduleNext();
          });
      }
    };

    scheduleNext();
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      cancelled = true;
      clearTimer();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isGrading, loadResult]);

  const handleSubmit = useCallback(
    async () => {
      if (!examId || !payload || submitting) return;
      setSubmitting(true);
      setError(null);
      try {
        // The judge grades every saved draft after the submit; nothing runs
        // in the browser here.
        await submitExam(examId);
        // Submitted by the student, who was told about edits not saved: the
        // attempt's backups are moot. At time-up nobody chose to leave them
        // out, so they stay for the result view (UnsentCodeNotice).
        if (profile && !deadlineReached && !payload.heldUntil) clearBackups(examAttemptBackupPrefix(profile.id, payload.attempt.id));
        await loadResult();
      } catch (err) {
        // 409: the deadline passed first and the server finalized the
        // attempt at the deadline itself — show that result.
        if (err instanceof ApiError && err.status === 409) {
          try {
            await loadResult();
            return;
          } catch {
            // fall through to the error below
          }
        }
        setError(
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : '提出に失敗しました。',
        );
      } finally {
        setSubmitting(false);
      }
    },
    [examId, payload, submitting, loadResult, profile, deadlineReached],
  );

  useEffect(() => {
    if (!examId) return;
    let cancelled = false;
    const fail = (err: unknown) => {
      if (cancelled) return;
      setError(err instanceof ApiError ? err.message : '結果の取得に失敗しました。');
      loadFailed(err);
    };
    getSubmitPayload(examId)
      .then((p) => {
        if (cancelled) return;
        setError(null);
        setPayload(p);
        // A copy the server already has isn't unsaved work.
        if (profileId) {
          for (const t of p.tasks) {
            const key = examBackupKey(profileId, p.attempt.id, t.id);
            if (readBackup(key)?.code === t.draftCode) clearBackup(key);
          }
        }
        const deadline = deviceDeadline(p.attempt.deadline, p.serverNow);
        setLocalDeadline(deadline);
        setDeadlineReached(Date.now() >= deadline && !p.heldUntil);
        setMode('review');
      })
      .catch(async (err) => {
        if (cancelled) return;
        // 404 = no attempt in progress; 409 = the deadline passed and the
        // server just auto-finalized it. Either way, show the result.
        if (err instanceof ApiError && (err.status === 404 || err.status === 409)) {
          try {
            await loadResult();
            if (!cancelled) setError(null);
          } catch (e) {
            fail(e);
          }
          return;
        }
        fail(err);
      });
    return () => {
      cancelled = true;
    };
  }, [examId, profileId, loadResult, loadCount, loadFailed]);

  // The deadline passed while waiting here: ask the server again. It has
  // finalized the attempt (→ the result), or the teacher extended the time
  // meanwhile (→ the new deadline).
  const ranOut = mode === 'review' && localDeadline !== null && !deadlineReached && now >= localDeadline;
  useEffect(() => {
    if (!ranOut) return;
    const id = setTimeout(() => retryNow(), 0);
    return () => clearTimeout(id);
  }, [ranOut, retryNow]);

  // Time ran out while the server was down: it waits a little before the
  // auto-submit, for a teacher to extend the time. Ask until either happened.
  const held = mode === 'review' && Boolean(payload?.heldUntil);
  useEffect(() => {
    if (!held) return;
    const id = setInterval(retryNow, HELD_POLL_MS);
    return () => clearInterval(id);
  }, [held, retryNow]);

  useExamLive(examId && mode === 'review' && !ranOut && !deadlineReached ? examId : null, (live) => {
    setNotices(live.notices);
    if (payload && live.deadline !== payload.attempt.deadline) retryNow();
  });

  // Auto-submit an attempt whose deadline had passed when the page loaded.
  useEffect(() => {
    if (mode !== 'review' || !payload || autoSubmittedRef.current || !deadlineReached) return;
    autoSubmittedRef.current = true;
    void handleSubmit();
  }, [mode, payload, handleSubmit, deadlineReached]);

  if (mode === 'loading') {
    if (!error) return <PageSkeleton />;
    return (
      <div className="page flex items-center justify-center">
        <div className="card card--flush w-full max-w-lg p-6">
          <h1 className="page-title mb-3">読み込めませんでした</h1>
          <p role="alert" className="mb-3 text-sm text-danger">
            {error}
          </p>
          <p className="mb-4 text-sm text-muted">
            保存済みの下書きはサーバーに残っています。制限時間を過ぎた受験は、保存済みの下書きが自動で提出されます。接続できない場合は、自動で読み込み直します。
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={() => navigate('/student')} className="btn btn--lg flex-1">
              試験一覧に戻る
            </button>
            <button
              type="button"
              onClick={() => {
                setError(null);
                retryNow();
              }}
              className="btn btn--primary btn--lg flex-1"
            >
              再試行
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ---- review (confirm + final submit) ----
  if (mode === 'review' && payload) {
    const pastDeadline = deadlineReached || ranOut;
    const taskPath = (id: string) => `/student/exams/${payload.exam.id}/tasks/${id}`;
    const lastTaskId = readLastTask(payload.attempt.id);
    const backTask = payload.tasks.find((t) => t.id === lastTaskId) ?? payload.tasks[0];
    const attemptsLeft = payload.attemptsLeftAfter;
    // Whether this is the last chance, or how often the exam can be taken again.
    const retakeNote =
      attemptsLeft === 0
        ? '提出後の修正・再提出はできません。'
        : attemptsLeft === null
          ? '提出したあとにこの回の答えは直せません。受験し直すと、また最初からになります。'
          : `提出したあとにこの回の答えは直せません。この試験は、あと${attemptsLeft}回受験できます。`;
    // Tasks with edits left in this browser that never reached the server draft
    // (e.g. after a crash) — only the saved draft gets submitted.
    const unsavedTaskIds = new Set(
      profile
        ? payload.tasks
            .filter((t) => {
              const b = readBackup(examBackupKey(profile.id, payload.attempt.id, t.id));
              return b !== null && b.code !== (t.draftCode ?? '');
            })
            .map((t) => t.id)
        : [],
    );
    return (
      <div className="page flex items-center justify-center">
        <div className="card card--flush w-full max-w-lg p-6">
          <div className="mb-1 flex items-center justify-between">
            <h1 className="page-title">提出前の確認</h1>
            <UserDrawer />
          </div>
          <p className="mb-4 text-center text-muted">
            {payload.exam.title}（{payload.attempt.attemptNumber} 回目）
          </p>

          {!pastDeadline && localDeadline !== null && (
            <p className="mb-3 text-center">
              <RemainingTime remainingMs={localDeadline - now} />
            </p>
          )}

          <ExamNotices key={payload.attempt.id} attemptId={payload.attempt.id} notices={notices} />

          {payload.heldUntil && (
            <p role="status" className="callout callout--warning mb-3 px-3 py-2 text-sm">
              サーバーが止まっていた間に制限時間が終わりました。先生が時間を延長する場合に備えて、
              {formatTime(payload.heldUntil)}ごろまで自動提出を待っています。延長されると、この画面から受験に戻れます。
            </p>
          )}

          {pastDeadline && !payload.heldUntil && (
            <p className="mb-3 rounded bg-danger px-3 py-2 text-center text-sm font-bold text-on-accent">
              制限時間が終了しました。現在の下書きを自動提出します。
            </p>
          )}

          <table className="mb-4 w-full text-sm">
            <thead>
              <tr className="border-b border-default text-left text-muted">
                <th className="py-2">問題</th>
                <th className="py-2">配点</th>
                <th className="py-2 text-right">下書き</th>
              </tr>
            </thead>
            <tbody>
              {payload.tasks.map((t) => (
                <tr key={t.id} className="border-b border-faint">
                  <td className="py-2">
                    {pastDeadline ? (
                      `${t.order + 1}. ${t.title}`
                    ) : (
                      <Link to={taskPath(t.id)} className="link">
                        {t.order + 1}. {t.title}
                      </Link>
                    )}
                  </td>
                  <td className="py-2">{t.points}</td>
                  <td
                    className={`py-2 text-right font-bold ${
                      t.hasDraft ? 'text-success' : 'text-muted'
                    }`}
                  >
                    {t.hasDraft ? '保存済み' : '未保存'}
                    {unsavedTaskIds.has(t.id) && (
                      <span className="block text-xs font-normal text-warning">
                        保存していない編集あり
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {unsavedTaskIds.size > 0 && !pastDeadline && (
            <p className="callout callout--warning mb-3 px-3 py-2 text-xs text-warning">
              「保存していない編集あり」の問題は、このブラウザに下書きとして保存されていない編集が残っています。提出されるのは保存済みの下書きだけです。反映したい場合は、上の一覧からその問題を開き、「復元する」を押してください（復元した内容は自動で下書きに保存されます）。
            </p>
          )}

          <p className="mb-4 text-xs text-muted">
            「最終提出する」を押すと、下書きが採点され成績が確定します。{retakeNote}下書きのない問題は未提出（0点）扱いになります。
          </p>

          {error && (
            <p role="alert" className="mb-3 text-sm text-danger">
              {error}
            </p>
          )}
          {submitting && <p className="mb-3 text-sm text-accent">提出しています...</p>}

          <div className="flex gap-2">
            {!pastDeadline && backTask && (
              <button
                onClick={() => navigate(taskPath(backTask.id))}
                disabled={submitting}
                className="btn btn--lg flex-1"
              >
                受験に戻る
              </button>
            )}
            <button
              onClick={() => {
                const undrafted = payload?.tasks.filter((t) => !t.hasDraft) ?? [];
                setSubmitStage(undrafted.length > 0 ? 'undrafted' : 'final');
              }}
              disabled={submitting}
              className="btn btn--highlight btn--lg flex-1"
            >
              {submitting ? '提出中...' : '最終提出する'}
            </button>
          </div>
        </div>

        <ConfirmDialog
          open={submitStage === 'undrafted'}
          title="下書き未保存の問題があります"
          message={`${payload?.tasks.filter((t) => !t.hasDraft).length ?? 0} 問が下書き未保存です。このまま提出すると未提出（0点）として扱われます。よろしいですか？`}
          confirmLabel="続ける"
          onConfirm={() => setSubmitStage('final')}
          onCancel={() => setSubmitStage('none')}
        />
        <ConfirmDialog
          open={submitStage === 'final'}
          title="最終提出"
          message={`この内容で最終提出します。${retakeNote}よろしいですか？`}
          confirmLabel="提出する"
          onConfirm={() => {
            setSubmitStage('none');
            void handleSubmit();
          }}
          onCancel={() => setSubmitStage('none')}
        />
      </div>
    );
  }

  // ---- result ----
  if (mode === 'result' && result) {
    const { exam, attempt, perTask, canRetake } = result;
    const perTaskById = new Map<string, ExamResultPerTask>(perTask.map((p) => [p.taskId, p]));

    return (
      <div className="page flex items-center justify-center">
        <div className="card card--flush w-full max-w-lg p-6">
          <div className="mb-1 flex items-center justify-between">
            <h1 className="page-title">
              {result.grading ? '提出しました' : attempt ? '提出完了' : '未受験'}
            </h1>
            <UserDrawer />
          </div>
          <p className="mb-6 text-center text-muted">
            {exam.title}
            {attempt ? `（${attempt.attemptNumber} 回目${result.scoresHeld ? '' : 'の結果'}）` : ''}
          </p>

          {error && (
            <p role="alert" className="mb-3 text-sm text-danger">
              {error}
            </p>
          )}

          {profile && attempt && (
            <UnsentCodeNotice
              examId={exam.id}
              userId={profile.id}
              attemptId={attempt.id}
              tasks={exam.tasks}
              claims={result.claims}
              canClaim={result.canClaim}
              onClaimed={() => void loadResult().catch(() => {})}
            />
          )}

          <div role="status" aria-live="polite">
            {result.grading ? (
              <div className="callout callout--accent mb-6 p-4 text-center">
                <p className="mb-1 font-bold text-accent">
                  {formatGradingQueueText(result.queuePosition, result.gradingTotal)}
                </p>
                <p className="text-sm text-muted">
                  提出は受け付けられています（このページを閉じても取り消されません）。
                  サーバーで採点が終わると、ここに結果が表示されます。
                </p>
              </div>
            ) : attempt && !result.scoresHeld ? (
              <p className="sr-only">
                採点が完了しました。合計 {attempt.score ?? 0} / {exam.totalPoints} 点
              </p>
            ) : null}
          </div>

          {!result.grading &&
            (attempt && result.scoresHeld ? (
              <p className="callout callout--accent mb-6 p-4 text-center text-sm">
                提出済み・返却待ちです。先生が確認してから、得点と結果が返却されます。
              </p>
            ) : attempt ? (
              <>
                <table className="mb-4 w-full text-sm">
                  <thead>
                    <tr className="border-b border-default text-left text-muted">
                      <th className="py-2">問題</th>
                      <th className="py-2">結果</th>
                      <th className="py-2 text-right">得点</th>
                      {result.resultsReleased && <th className="py-2 text-right">詳細</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {exam.tasks.map((task) => {
                      const cell = perTaskById.get(task.id);
                      return (
                        <tr key={task.id} className="border-b border-faint align-top">
                          <td className="py-2">
                            {task.order + 1}. {task.title}
                            {cell?.feedback && (
                              <span className="mt-1 block whitespace-pre-wrap text-xs text-accent">
                                先生からのコメント: {cell.feedback}
                              </span>
                            )}
                          </td>
                          <td
                            className={`py-2 font-bold ${
                              cell?.status ? statusTextColor(cell.status) : 'text-muted'
                            }`}
                          >
                            {cell?.status
                              ? statusLabel(cell.status)
                              : '未提出'}
                          </td>
                          <td className="py-2 text-right">
                            {cell?.score ?? 0} / {task.points}
                          </td>
                          {result.resultsReleased && (
                            <td className="py-2 text-right">
                              <Link
                                to={`/student/exams/${exam.id}/result/tasks/${task.id}`}
                                className="link"
                                aria-label={`${task.title} の詳細を見る`}
                              >
                                見る
                              </Link>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                <p className="mb-6 text-right text-lg font-bold">
                  合計: {attempt.score ?? 0} / {exam.totalPoints} 点
                </p>
                {attempt.feedback && (
                  <p className="well mb-6 whitespace-pre-wrap p-3 text-sm">
                    <span className="mb-1 block text-xs font-bold text-muted">先生からの講評</span>
                    {attempt.feedback}
                  </p>
                )}
                {result.pastFeedback.length > 0 && (
                  <details className="mb-6 text-sm">
                    <summary className="cursor-pointer font-bold">過去の回への先生からのコメント</summary>
                    <ul className="mt-2 space-y-3">
                      {result.pastFeedback.map((past) => (
                        <li key={past.attemptNumber} className="well space-y-1 p-3">
                          <p className="text-xs font-bold text-muted">{past.attemptNumber}回目</p>
                          {past.feedback && <p className="whitespace-pre-wrap">講評: {past.feedback}</p>}
                          {past.items.map((item, i) => (
                            <p key={i} className="whitespace-pre-wrap">
                              {item.taskOrder + 1}. {item.taskTitle}
                              {item.kind === 'reply' ? '（申告への返事）' : ''}: {item.text}
                            </p>
                          ))}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                {!result.resultsReleased && (
                  <p className="mb-6 text-xs text-muted">
                    先生が結果を公開すると、問題ごとに自分のコードやテストケースの判定を見られるようになります。
                  </p>
                )}
              </>
            ) : (
              <p className="mb-6 text-center text-muted">この試験はまだ受験していません。</p>
            ))}

          <div className="flex flex-col gap-2">
            {canRetake && (
              <button
                // Attempts start only from the exam list, whose dialog shows
                // the conditions and which waits for the browser runtimes.
                onClick={() => navigate('/student/exams')}
                className="btn btn--primary btn--lg text-center"
              >
                {attempt ? '試験一覧からもう一度受験する' : '試験一覧から受験する'}
              </button>
            )}
            <button
              onClick={() => navigate('/student')}
              className="btn btn--lg text-center"
            >
              試験一覧に戻る
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <TaskLoadError
      message={error ?? '結果の取得に失敗しました。'}
      backTo="/student/exams"
      backLabel="試験一覧に戻る"
    />
  );
}
