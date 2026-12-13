import { useCallback, useEffect, useRef, useState } from 'react';
import { deviceDeadline } from '../lib/serverClock';
import { useNavigate, useParams } from '../lib/routerContext';
import {
  getStudentExamResult,
  getSubmitPayload,
  startAttempt,
  submitExam,
} from '../api/student';
import { ApiError } from '../api/client';
import type {
  ExamResultPerTask,
  StudentExamResult,
  SubmitPayload,
} from '../types/student';
import { UserDrawer } from '../components/UserDrawer';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PageSkeleton } from '../components/Skeleton';
import { statusGlyph } from '../lib/status';
import { useAuth } from '../contexts/useAuth';
import {
  clearBackups,
  examAttemptBackupPrefix,
  examBackupKey,
  readBackup,
} from '../lib/localBackup';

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

const STATUS_COLOR: Record<'AC' | 'WA' | 'CE' | 'TLE' | 'MLE', string> = {
  AC: 'text-mp-green',
  WA: 'text-mp-red',
  CE: 'text-mp-yellow',
  TLE: 'text-mp-orange',
  MLE: 'text-mp-orange',
};

export function StudentExamFinishedPage() {
  const { examId } = useParams<{ examId: string }>();
  const navigate = useNavigate();
  const { profile } = useAuth();

  const [mode, setMode] = useState<Mode>('loading');
  const [payload, setPayload] = useState<SubmitPayload | null>(null);
  const [result, setResult] = useState<StudentExamResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [retaking, setRetaking] = useState(false);
  const [submitStage, setSubmitStage] = useState<'none' | 'undrafted' | 'final'>('none');
  const autoSubmittedRef = useRef(false);
  const pollStepRef = useRef(0);
  // The attempt's deadline on this device's clock (lib/serverClock), set
  // with the payload; `deadlineReached` flips when it passes while the
  // student is still on this page.
  const [localDeadline, setLocalDeadline] = useState<number | null>(null);
  const [deadlineReached, setDeadlineReached] = useState(false);

  const loadResult = useCallback(async () => {
    if (!examId) return;
    const data = await getStudentExamResult(examId);
    setResult(data);
    setMode('result');
  }, [examId]);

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
        // The attempt is final now — its unsaved-edit backups are moot.
        if (profile) clearBackups(examAttemptBackupPrefix(profile.id, payload.attempt.id));
        await loadResult();
      } catch (err) {
        // 409: the deadline passed first and the server finalized the
        // attempt at the deadline itself — show that result.
        if (err instanceof ApiError && err.status === 409) {
          if (profile) clearBackups(examAttemptBackupPrefix(profile.id, payload.attempt.id));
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
    [examId, payload, submitting, loadResult, profile],
  );

  useEffect(() => {
    if (!examId) return;
    let cancelled = false;
    getSubmitPayload(examId)
      .then((p) => {
        if (cancelled) return;
        setPayload(p);
        const deadline = deviceDeadline(p.attempt.deadline, p.serverNow);
        setLocalDeadline(deadline);
        setDeadlineReached(Date.now() >= deadline);
        setMode('review');
      })
      .catch(async (err) => {
        if (cancelled) return;
        // 404 = no attempt in progress; 409 = the deadline passed and the
        // server just auto-finalized it. Either way, show the result.
        if (err instanceof ApiError && (err.status === 404 || err.status === 409)) {
          try {
            await loadResult();
          } catch (e) {
            setError(e instanceof ApiError ? e.message : '結果の取得に失敗しました。');
          }
          return;
        }
        setError(err instanceof ApiError ? err.message : '結果の取得に失敗しました。');
      });
    return () => {
      cancelled = true;
    };
  }, [examId, loadResult]);

  // Flip deadlineReached when the deadline passes while the page is open.
  useEffect(() => {
    if (mode !== 'review' || localDeadline === null || deadlineReached) return;
    // Checked every second rather than one long setTimeout (whose delay
    // overflows past ~24 days and fires at once).
    const id = setInterval(() => {
      if (Date.now() >= localDeadline) setDeadlineReached(true);
    }, 1000);
    return () => clearInterval(id);
  }, [mode, localDeadline, deadlineReached]);

  // Auto-submit once the deadline has passed (on load, or while waiting here).
  useEffect(() => {
    if (mode !== 'review' || !payload || autoSubmittedRef.current || !deadlineReached) return;
    autoSubmittedRef.current = true;
    void handleSubmit();
  }, [mode, payload, handleSubmit, deadlineReached]);

  async function handleRetake(firstTaskId: string | undefined) {
    if (!examId) return;
    setRetaking(true);
    setError(null);
    try {
      await startAttempt(examId);
      navigate(
        firstTaskId
          ? `/student/exams/${examId}/tasks/${firstTaskId}`
          : `/student/exams/${examId}/finished`,
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '受験の開始に失敗しました。');
      setRetaking(false);
    }
  }

  if (mode === 'loading') {
    return <PageSkeleton />;
  }

  // ---- review (confirm + final submit) ----
  if (mode === 'review' && payload) {
    const pastDeadline = deadlineReached;
    // Tasks with edits left in this browser that were never 下書き保存'd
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
      <div className="flex min-h-screen items-center justify-center bg-mp-bg p-6 text-mp-fg">
        <div className="w-full max-w-lg rounded-lg border border-mp-border bg-mp-surface p-6">
          <div className="mb-1 flex items-center justify-between">
            <h1 className="text-xl font-bold text-mp-cyan">提出前の確認</h1>
            <UserDrawer />
          </div>
          <p className="mb-4 text-center text-mp-muted">
            {payload.exam.title}（{payload.attempt.attemptNumber} 回目）
          </p>

          {pastDeadline && (
            <p className="mb-3 rounded bg-mp-red px-3 py-2 text-center text-sm font-bold text-mp-btn-fg">
              制限時間が終了しました。現在の下書きを自動提出します。
            </p>
          )}

          <table className="mb-4 w-full text-sm">
            <thead>
              <tr className="border-b border-mp-border text-left text-mp-muted">
                <th className="py-2">問題</th>
                <th className="py-2">配点</th>
                <th className="py-2 text-right">下書き</th>
              </tr>
            </thead>
            <tbody>
              {payload.tasks.map((t) => (
                <tr key={t.id} className="border-b border-mp-border/50">
                  <td className="py-2">
                    {t.order + 1}. {t.title}
                  </td>
                  <td className="py-2">{t.points}</td>
                  <td
                    className={`py-2 text-right font-bold ${
                      t.hasDraft ? 'text-mp-green' : 'text-mp-muted'
                    }`}
                  >
                    {t.hasDraft ? '保存済み' : '未保存'}
                    {unsavedTaskIds.has(t.id) && (
                      <span className="block text-xs font-normal text-mp-orange">
                        保存していない編集あり
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {unsavedTaskIds.size > 0 && !pastDeadline && (
            <p className="mb-3 rounded border border-mp-orange bg-mp-orange/10 px-3 py-2 text-xs text-mp-orange">
              「保存していない編集あり」の問題は、このブラウザに下書き保存されていない編集が残っています。提出されるのは下書き保存済みの内容だけです。反映したい場合は「受験に戻る」でその問題を開き、復元して下書き保存してください。
            </p>
          )}

          <p className="mb-4 text-xs text-mp-muted">
            「最終提出する」を押すと、下書きが採点され成績が確定します。提出後の修正・再提出はできません。下書きのない問題は未提出（0点）扱いになります。
          </p>

          {error && <p className="mb-3 text-sm text-mp-red">{error}</p>}
          {submitting && <p className="mb-3 text-sm text-mp-cyan">提出しています...</p>}

          <div className="flex gap-2">
            {!pastDeadline && (
              <button
                onClick={() => navigate(-1)}
                disabled={submitting}
                className="flex-1 rounded border border-mp-border bg-mp-surface px-4 py-2 font-bold hover:bg-mp-surface-hover disabled:opacity-50"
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
              className="flex-1 rounded bg-mp-purple px-4 py-2 font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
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
          message="この内容で最終提出します。提出後は再提出できません。よろしいですか？"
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
    const firstTaskId = exam.tasks[0]?.id;

    return (
      <div className="flex min-h-screen items-center justify-center bg-mp-bg p-6 text-mp-fg">
        <div className="w-full max-w-lg rounded-lg border border-mp-border bg-mp-surface p-6">
          <div className="mb-1 flex items-center justify-between">
            <h1 className="text-xl font-bold text-mp-cyan">
              {result.grading ? '📨 提出しました' : attempt ? '🎉 提出完了' : '未受験'}
            </h1>
            <UserDrawer />
          </div>
          <p className="mb-6 text-center text-mp-muted">
            {exam.title}
            {attempt ? `（${attempt.attemptNumber} 回目の結果）` : ''}
          </p>

          {error && <p className="mb-3 text-sm text-mp-red">{error}</p>}

          <div role="status" aria-live="polite">
            {result.grading ? (
              <div className="mb-6 rounded border border-mp-cyan/50 bg-mp-cyan/10 p-4 text-center">
                <p className="mb-1 font-bold text-mp-cyan">
                  {formatGradingQueueText(result.queuePosition, result.gradingTotal)}
                </p>
                <p className="text-sm text-mp-muted">
                  提出は受け付けられています（このページを閉じても取り消されません）。
                  サーバーで採点が終わると、ここに結果が表示されます。
                </p>
              </div>
            ) : attempt ? (
              <p className="sr-only">
                採点が完了しました。合計 {attempt.score ?? 0} / {exam.totalPoints} 点
              </p>
            ) : null}
          </div>

          {!result.grading &&
            (attempt ? (
              <>
                <table className="mb-4 w-full text-sm">
                  <thead>
                    <tr className="border-b border-mp-border text-left text-mp-muted">
                      <th className="py-2">問題</th>
                      <th className="py-2">結果</th>
                      <th className="py-2 text-right">得点</th>
                    </tr>
                  </thead>
                  <tbody>
                    {exam.tasks.map((task) => {
                      const cell = perTaskById.get(task.id);
                      return (
                        <tr key={task.id} className="border-b border-mp-border/50">
                          <td className="py-2">
                            {task.order + 1}. {task.title}
                          </td>
                          <td
                            className={`py-2 font-bold ${
                              cell?.status ? STATUS_COLOR[cell.status] : 'text-mp-muted'
                            }`}
                          >
                            {cell?.status
                              ? `${statusGlyph(cell.status)} ${cell.status}`
                              : '未提出'}
                          </td>
                          <td className="py-2 text-right">
                            {cell?.score ?? 0} / {task.points}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                <p className="mb-6 text-right text-lg font-bold">
                  合計: {attempt.score ?? 0} / {exam.totalPoints} 点
                </p>
              </>
            ) : (
              <p className="mb-6 text-center text-mp-muted">この試験はまだ受験していません。</p>
            ))}

          <div className="flex flex-col gap-2">
            {canRetake && (
              <button
                onClick={() => handleRetake(firstTaskId)}
                disabled={retaking}
                className="rounded bg-mp-cyan px-4 py-2 text-center font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
              >
                {retaking ? '準備中...' : attempt ? 'もう一度受験する' : '受験する'}
              </button>
            )}
            <button
              onClick={() => navigate('/student')}
              className="rounded border border-mp-border bg-mp-surface px-4 py-2 text-center font-bold hover:bg-mp-surface-hover"
            >
              試験一覧に戻る
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-mp-bg p-6 text-mp-red">
      {error ?? '結果の取得に失敗しました。'}
    </div>
  );
}
