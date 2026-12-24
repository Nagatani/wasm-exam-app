import type { Task, TestCase } from './dbTypes.ts';
import { sql } from './db.ts';
import { loadGradingAttempt, saveGradedAttempt, type NewSubmission } from './gradingStore.ts';
import { judgeSubmission, type JudgeVerdict } from './judge.ts';
import { isJudgeConfigured, JudgeRejectedError, runOnJudge } from './judgeClient.ts';
import { config } from '../config.ts';
import { withJudgeCapacity } from './executionQueue.ts';
import { judgeInputFromContainer } from './judgeInput.ts';

// Grading of finished exam attempts. An attempt's final submit — by the
// student or automatically at the deadline — locks it as GRADING right away
// (so the submit time is the click / the deadline, whatever the queue looks
// like), and a background job runs every drafted task's saved code through the
// judge — for all five languages, with the same runtimes and limits as the
// browser preview (judge/Judge.java, judge/runner/shared/) — then writes the
// immutable Submission rows and flips the attempt to SUBMITTED with its score.
// The verdict itself is judgeSubmission()'s plain output comparison.
//
// The queue is in-process (like executionQueue.ts): single server instance.
// Nothing is lost on a restart or a judge outage: the drafts stay, and
// GRADING attempts are re-queued at startup and by the sweeper
// (lib/gradingSweeper.ts) once the judge answers again. One the judge refuses
// (JudgeRejectedError) would be refused every time: it stays GRADING, without
// retries, until a teacher changes that task, resets the attempt or tries
// again by hand — never a verdict the student didn't earn.

const BASE_RETRY_DELAY_MS = config.gradingRetryMs();
const MAX_RETRY_DELAY_MS = Math.max(BASE_RETRY_DELAY_MS, 60_000);
const MAX_RETRIES = config.gradingMaxRetries();

// Exponential backoff with ±20% jitter, capped at `maxDelayMs`.
// `retryIndex` is 0-based (0 for the first retry after the initial failure).
export function computeRetryDelayMs(
  retryIndex: number,
  baseDelayMs = BASE_RETRY_DELAY_MS,
  maxDelayMs = MAX_RETRY_DELAY_MS,
  random: () => number = Math.random,
): number {
  const safeIndex = Math.max(0, Math.floor(retryIndex));
  const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** safeIndex);
  const jittered = exp * (0.8 + random() * 0.4);
  return Math.max(1, Math.min(maxDelayMs, Math.round(jittered)));
}
const CONCURRENCY = config.gradingConcurrency();

// Run one task's code through the judge and derive the verdict exactly like
// every other path (judgeSubmission).
export async function gradeCodeOnJudge(
  task: Pick<Task, 'language' | 'points' | 'comparisonMode' | 'floatTolerance' | 'allowPartialCredit'>,
  testCases: TestCase[],
  code: string,
): Promise<JudgeVerdict> {
  const tests = testCases.map((tc) => ({
    id: tc.id,
    stdin: tc.input,
    timeLimitMs: tc.timeLimitMs,
    memoryLimitMb: tc.memoryLimitMb,
  }));
  const jr = await withJudgeCapacity(() =>
    runOnJudge({ language: task.language, code, tests }),
  );
  return judgeSubmission(
    testCases,
    task.points,
    judgeInputFromContainer(jr),
    { mode: task.comparisonMode, floatTolerance: task.floatTolerance },
    task.allowPartialCredit,
  );
}

// Lock an IN_PROGRESS attempt as GRADING (guarded: only one caller wins) and
// queue it. Returns false if it wasn't IN_PROGRESS any more.
export async function beginGrading(attemptId: string, submittedAt: Date): Promise<boolean> {
  const locked = await sql`
    UPDATE exam_attempts SET status = 'GRADING', "submittedAt" = ${submittedAt}
    WHERE id = ${attemptId} AND status = 'IN_PROGRESS'`;
  if (locked.count === 0) return false;
  enqueueGrading(attemptId);
  return true;
}

type GradeOutcome = 'done' | 'gone';

// The judge refuses one task's code or test cases as they are (see above).
class UngradableTaskError extends Error {
  readonly taskId: string;
  readonly taskTitle: string;
  // The database's time before the task was read.
  readonly readAt: Date;
  constructor(task: Pick<Task, 'id' | 'title'>, readAt: Date, cause: JudgeRejectedError) {
    super(cause.message, { cause });
    this.taskId = task.id;
    this.taskTitle = task.title;
    this.readAt = readAt;
  }
}

// Memoize per-task verdicts within an attempt's retry cycle so a transient
// failure on task N does not re-run tasks 1..N-1 on retry. Cleared once the
// attempt finishes (or exhausts retries / resets).
const taskVerdictCache = new Map<string, Map<string, { key: string; verdict: JudgeVerdict }>>();

// Everything a task's verdict depends on besides the judge itself.
export function gradingKey(
  task: Pick<Task, 'language' | 'points' | 'comparisonMode' | 'floatTolerance' | 'allowPartialCredit'> & {
    testCases: Pick<TestCase, 'id' | 'input' | 'expectedOutput' | 'isSample' | 'timeLimitMs' | 'memoryLimitMb'>[];
  },
  code: string,
): string {
  return JSON.stringify([
    code,
    task.language,
    task.points,
    task.comparisonMode,
    task.floatTolerance,
    task.allowPartialCredit,
    task.testCases.map((tc) => [tc.id, tc.input, tc.expectedOutput, tc.isSample, tc.timeLimitMs, tc.memoryLimitMb]),
  ]);
}

// Grade one GRADING attempt. Throws on a judge/infrastructure failure (the
// queue retries later); a compile error or wrong answer is a normal verdict.
export async function gradeAttempt(attemptId: string): Promise<GradeOutcome> {
  const attempt = await loadGradingAttempt(attemptId);
  // Deleted (差し戻し) or already graded meanwhile → nothing to do.
  if (!attempt || attempt.status !== 'GRADING') {
    taskVerdictCache.delete(attemptId);
    return 'gone';
  }

  let attemptCache = taskVerdictCache.get(attemptId);
  if (!attemptCache) {
    attemptCache = new Map();
    taskVerdictCache.set(attemptId, attemptCache);
  }

  const draftByTask = new Map(attempt.drafts.map((d) => [d.taskId, d]));
  const submissionData: NewSubmission[] = [];
  for (const task of attempt.tasks) {
    const draft = draftByTask.get(task.id);
    if (!draft) continue; // never drafted → no submission → "未提出"
    // A verdict from an earlier (failed) try is reused only if neither the
    // code nor the task's grading inputs changed since.
    const key = gradingKey(task, draft.code);
    const cached = attemptCache.get(task.id);
    let verdict: JudgeVerdict;
    if (cached && cached.key === key) {
      verdict = cached.verdict;
    } else {
      try {
        verdict = await gradeCodeOnJudge(task, task.testCases, draft.code);
      } catch (err) {
        throw err instanceof JudgeRejectedError ? new UngradableTaskError(task, attempt.loadedAt, err) : err;
      }
      attemptCache.set(task.id, { key, verdict });
    }
    submissionData.push({
      examId: attempt.examId,
      taskId: task.id,
      studentId: attempt.studentId,
      attemptId: attempt.id,
      language: task.language,
      code: draft.code,
      results: verdict.results,
      overallStatus: verdict.overallStatus,
      score: verdict.score,
      keystrokeCount: draft.keystrokeCount,
      pasteCount: draft.pasteCount,
      pastedCharCount: draft.pastedCharCount,
      timeSpentSeconds: draft.timeSpentSeconds,
      gradedAt: attempt.loadedAt,
    });
  }
  const score = submissionData.reduce((sum, d) => sum + d.score, 0);

  // Guarded: if the attempt was reset (差し戻し) while grading, write nothing.
  const outcome = (await saveGradedAttempt(attempt.id, score, submissionData)) ? 'done' : 'gone';
  taskVerdictCache.delete(attemptId);
  return outcome;
}

// ---- in-process queue ------------------------------------------------------

const queued = new Set<string>();
const runningIds = new Set<string>();
const order: string[] = [];
let running = 0;
// Bumped by resetGradingQueue: a job started before the reset updates none of
// the queue's state when it finishes (running would otherwise go negative).
let generation = 0;
let idleWaiters: Array<() => void> = [];
const retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
const retryCountByAttempt = new Map<string, number>();

// The failed tries of an attempt still waiting, over every round of retries
// (since the server started), so a teacher can see why it isn't graded.
export interface GradingFailure {
  count: number;
  message: string;
  at: Date;
  // The task the judge refuses: not tried again until it changes.
  rejected: { taskId: string; taskTitle: string; readAt: Date } | null;
}
const failures = new Map<string, GradingFailure>();

export function getGradingFailure(attemptId: string): GradingFailure | null {
  return failures.get(attemptId) ?? null;
}

/** Attempts the judge refuses to grade (some may be gone by now: 差し戻し). */
export function rejectedAttemptIds(): string[] {
  return [...failures].filter(([, f]) => f.rejected).map(([id]) => id);
}

export interface GradingQueueStats {
  running: number;
  queued: number;
  retrying: number;
  concurrency: number;
}

export function getGradingQueueStats(): GradingQueueStats {
  return {
    running,
    queued: order.length,
    retrying: retryTimers.size,
    concurrency: CONCURRENCY,
  };
}

/**
 * Returns the attempt's current position in the in-process grading queue:
 * - `position: 0` when the attempt is actively being graded right now
 * - `position >= 1` (1-based) when waiting in the queue
 * - `null` when the attempt is not tracked in the queue
 */
export function getGradingQueuePosition(
  attemptId: string,
): { position: number; total: number } | null {
  if (!queued.has(attemptId)) return null;
  const total = queued.size;
  if (runningIds.has(attemptId)) return { position: 0, total };
  const idx = order.indexOf(attemptId);
  if (idx !== -1) return { position: idx + 1, total };
  // Waiting on a retry timer — place after currently queued attempts.
  return { position: order.length + 1, total };
}

// Without a judge nothing can be graded: the attempt stays GRADING (its
// submit is recorded) until a judge is configured and the server restarts.
export function enqueueGrading(attemptId: string): void {
  if (!isJudgeConfigured() || queued.has(attemptId)) return;
  queued.add(attemptId);
  order.push(attemptId);
  pump();
}

function pump(): void {
  while (running < CONCURRENCY && order.length > 0) {
    const id = order.shift()!;
    const gen = generation;
    running += 1;
    runningIds.add(id);
    void gradeAttempt(id)
      .then(() => {
        if (gen !== generation) return;
        queued.delete(id);
        retryCountByAttempt.delete(id);
        taskVerdictCache.delete(id);
        failures.delete(id);
      })
      .catch((err) => {
        if (gen !== generation) return;
        const tries = (retryCountByAttempt.get(id) ?? 0) + 1;
        failures.set(id, {
          count: (failures.get(id)?.count ?? 0) + 1,
          message: (err instanceof Error ? err.message : String(err)).slice(0, 300),
          at: new Date(),
          rejected:
            err instanceof UngradableTaskError
              ? { taskId: err.taskId, taskTitle: err.taskTitle, readAt: err.readAt }
              : null,
        });
        if (err instanceof UngradableTaskError) {
          console.error(`grading attempt ${id}: the judge refuses task ${err.taskId}; waiting for a teacher:`, err.message);
          queued.delete(id);
          retryCountByAttempt.delete(id);
          taskVerdictCache.delete(id);
          return;
        }
        if (tries > MAX_RETRIES) {
          // Not lost: it stays GRADING and the sweeper re-queues it once the
          // judge is healthy again.
          console.error(
            `grading attempt ${id} failed after ${MAX_RETRIES} retries; leaving it to the sweeper:`,
            err,
          );
          queued.delete(id);
          retryCountByAttempt.delete(id);
          taskVerdictCache.delete(id);
          return;
        }
        retryCountByAttempt.set(id, tries);
        const delayMs = computeRetryDelayMs(tries - 1);
        console.error(
          `grading attempt ${id} failed (retry ${tries}/${MAX_RETRIES}), retrying in ${delayMs}ms:`,
          err,
        );
        const timer = setTimeout(() => {
          retryTimers.delete(id);
          order.push(id);
          pump();
        }, delayMs);
        timer.unref?.();
        retryTimers.set(id, timer);
      })
      .finally(() => {
        if (gen !== generation) return;
        runningIds.delete(id);
        running -= 1;
        pump();
        if (running === 0 && order.length === 0) {
          const waiters = idleWaiters;
          idleWaiters = [];
          waiters.forEach((w) => w());
        }
      });
  }
}

// Queue every GRADING attempt not already queued (server restart mid-grading,
// or one that ran out of retries during a judge outage). One the judge refused
// waits until that task's grading settings changed or the task is gone, unless
// `includeRejected`. Returns how many were newly queued.
export async function resumePendingGrading({ includeRejected = false } = {}): Promise<number> {
  if (!isJudgeConfigured()) return 0;
  const pending = await sql<{ id: string }[]>`
    SELECT id FROM exam_attempts WHERE status = 'GRADING' ORDER BY "submittedAt"`;
  const waiting = pending.filter((a) => !queued.has(a.id));
  const blocked = includeRejected ? new Set<string>() : await stillRejected(waiting.map((a) => a.id));
  const fresh = waiting.filter((a) => !blocked.has(a.id));
  fresh.forEach((a) => enqueueGrading(a.id));
  return fresh.length;
}

async function stillRejected(attemptIds: string[]): Promise<Set<string>> {
  const rejected = attemptIds.flatMap((id) => {
    const r = failures.get(id)?.rejected;
    return r ? [{ id, ...r }] : [];
  });
  if (rejected.length === 0) return new Set();
  const tasks = await sql<{ id: string; gradingChangedAt: Date | null }[]>`
    SELECT id, "gradingChangedAt" FROM tasks WHERE id IN ${sql([...new Set(rejected.map((r) => r.taskId))])}`;
  const changedAt = new Map(tasks.map((t) => [t.id, t.gradingChangedAt]));
  return new Set(
    rejected
      .filter((r) => {
        const changed = changedAt.get(r.taskId);
        return changed !== undefined && (changed === null || changed <= r.readAt);
      })
      .map((r) => r.id),
  );
}

// 今すぐ採点し直す: every waiting attempt is tried again now, with its full
// number of retries — those between two retries included. Returns how many.
export async function retryGradingNow(): Promise<number> {
  if (!isJudgeConfigured()) return 0;
  const waiting = [...retryTimers.keys()];
  for (const id of waiting) {
    clearTimeout(retryTimers.get(id));
    retryTimers.delete(id);
    retryCountByAttempt.delete(id);
    order.push(id);
  }
  pump();
  return waiting.length + (await resumePendingGrading({ includeRejected: true }));
}

// Tests: resolve once nothing is running or queued (pending retries excluded).
export function waitForGradingIdle(): Promise<void> {
  if (running === 0 && order.length === 0) return Promise.resolve();
  return new Promise((resolve) => idleWaiters.push(resolve));
}

// Tests: forget queued work and pending retries between test cases.
export function resetGradingQueue(): void {
  retryTimers.forEach((t) => clearTimeout(t));
  retryTimers.clear();
  retryCountByAttempt.clear();
  failures.clear();
  taskVerdictCache.clear();
  runningIds.clear();
  queued.clear();
  order.length = 0;
  generation += 1;
  running = 0;
  const waiters = idleWaiters;
  idleWaiters = [];
  waiters.forEach((w) => w());
}
