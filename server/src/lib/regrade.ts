import { randomUUID } from 'node:crypto';
import { recordAudit, type Actor } from './auditLog.ts';
import { sql } from './db.ts';
import type { ExamMode, ExamStatus, PracticeSubmission, Submission, SubmissionStatus } from './dbTypes.ts';
import { resultsToStore } from './execution.ts';
import { isRegradeTarget, isStale } from './practiceRegrade.ts';
import { taskWithTestCases, type TaskWithTestCases } from './taskQueries.ts';
import { HttpError, notFound } from './http.ts';
import { judgeInputFromContainer } from './judgeInput.ts';
import { JudgeRejectedError, runOnJudge } from './judgeClient.ts';
import { withJudgeCapacity } from './executionQueue.ts';
import { judgeSubmission } from './judge.ts';
import { computeRetryDelayMs } from './grading.ts';

// Regrading: running existing submissions again, on the judge, against their
// task's *current* test cases and settings. For an exam it mutates otherwise
// immutable submissions (a teacher-initiated correction, like 差し戻し) and
// their attempts' scores. A practice submission keeps its verdict and gets
// the new one beside it (lib/practiceRegrade.ts says which are run).
//
// A job runs in the background, one per exam at a time, one submission after
// the other at background priority, so students' previews and Java submits
// come first. Each submission and its attempt's score are written in one
// transaction, so stopping anywhere leaves no total that disagrees with its
// parts. The job itself is only in memory: after a restart, whatever it
// hadn't reached is still marked as needing it (`gradedAt` older than the
// task's `gradingChangedAt`), and the teacher starts it again.

const MAX_TRIES = 3;

export interface RegradeOutcome {
  studentId: string;
  studentNumber: string;
  displayName: string;
  attemptNumber: number | null;
  taskId: string;
  taskTitle: string;
}

export interface RegradeChange extends RegradeOutcome {
  from: { status: SubmissionStatus; score: number };
  to: { status: SubmissionStatus; score: number };
}

export interface RegradeJob {
  id: string;
  status: 'RUNNING' | 'DONE';
  startedAt: Date;
  finishedAt: Date | null;
  total: number;
  // Processed so far: regraded, failed, or removed meanwhile.
  done: number;
  regraded: number;
  changes: RegradeChange[];
  failures: RegradeOutcome[];
}

type Target = RegradeOutcome & { submissionId: string };

// The latest job of each exam, so the page can show how it went.
const jobs = new Map<string, RegradeJob>();
const MAX_KEPT_JOBS = 50;

export function getRegradeJob(examId: string): RegradeJob | null {
  return jobs.get(examId) ?? null;
}

/**
 * Starts regrading an exam's or practice set's submissions: `taskId` limits it to one task,
 * `scope: 'stale'` to those graded before the task's settings changed.
 */
export async function startRegrade(
  actor: Actor,
  examId: string,
  { taskId, scope }: { taskId?: string; scope: 'all' | 'stale' },
): Promise<RegradeJob> {
  const running = () => {
    if (jobs.get(examId)?.status === 'RUNNING') {
      throw new HttpError(409, 'この試験の再採点は実行中です。終わってからもう一度お試しください。');
    }
  };
  running();
  const [exam] = await sql<{ mode: ExamMode }[]>`SELECT mode FROM exams WHERE id = ${examId}`;
  if (!exam) throw notFound('試験が見つかりません。');
  const targets = exam.mode === 'PRACTICE' ? await practiceTargets(examId, { taskId, scope }) : await sql<Target[]>`
    SELECT s.id AS "submissionId", s."studentId", u."studentNumber", u."displayName",
           a."attemptNumber", s."taskId", t.title AS "taskTitle"
    FROM submissions s
    JOIN tasks t ON t.id = s."taskId"
    JOIN users u ON u.id = s."studentId"
    LEFT JOIN exam_attempts a ON a.id = s."attemptId"
    WHERE s."examId" = ${examId}
      ${taskId === undefined ? sql`` : sql`AND s."taskId" = ${taskId}`}
      ${scope === 'stale' ? sql`AND s."gradedAt" < t."gradingChangedAt"` : sql``}
    ORDER BY t."order", u."studentNumber", a."attemptNumber"`;
  running(); // another request may have started one while this one queried
  const job: RegradeJob = {
    id: randomUUID(),
    status: 'RUNNING',
    startedAt: new Date(),
    finishedAt: null,
    total: targets.length,
    done: 0,
    regraded: 0,
    changes: [],
    failures: [],
  };
  jobs.delete(examId); // re-inserted last: the map's order is by age
  jobs.set(examId, job);
  for (const [id, old] of jobs) {
    if (jobs.size <= MAX_KEPT_JOBS) break;
    if (old.status === 'DONE') jobs.delete(id);
  }
  void run(actor, job, targets, exam.mode === 'PRACTICE' ? regradePractice : regradeSubmission);
  return job;
}

function practiceTargets(examId: string, { taskId, scope }: { taskId?: string; scope: 'all' | 'stale' }) {
  return sql<Target[]>`
    SELECT p.id AS "submissionId", p."studentId", u."studentNumber", u."displayName",
           NULL AS "attemptNumber", p."taskId", t.title AS "taskTitle"
    FROM practice_submissions p
    JOIN tasks t ON t.id = p."taskId"
    JOIN users u ON u.id = p."studentId"
    WHERE t."examId" = ${examId} AND ${isRegradeTarget(sql)}
      ${taskId === undefined ? sql`` : sql`AND t.id = ${taskId}`}
      ${scope === 'stale' ? sql`AND ${isStale(sql)}` : sql``}
    ORDER BY t."order", u."studentNumber", p."submittedAt"`;
}

type Change = Pick<RegradeChange, 'from' | 'to'>;
// null when the submission (or its task) was removed meanwhile, by a
// 差し戻し or a deletion.
type RegradeOne = (actor: Actor, submissionId: string) => Promise<Change | null>;

async function run(actor: Actor, job: RegradeJob, targets: Target[], regradeOne: RegradeOne): Promise<void> {
  for (const { submissionId, ...who } of targets) {
    try {
      const change = await withRetries(() => regradeOne(actor, submissionId));
      if (change) {
        job.regraded += 1;
        if (change.from.status !== change.to.status || change.from.score !== change.to.score) {
          job.changes.push({ ...who, ...change });
        }
      }
    } catch (err) {
      console.error(`regrade: submission ${submissionId} failed:`, err);
      job.failures.push(who);
    }
    job.done += 1;
  }
  job.status = 'DONE';
  job.finishedAt = new Date();
}

async function withRetries<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (err) {
      if (attempt >= MAX_TRIES || err instanceof JudgeRejectedError) throw err;
      await new Promise((resolve) => setTimeout(resolve, computeRetryDelayMs(attempt - 1)));
    }
  }
}

// In the language the submission was written in, against the task as it is.
async function judgeAgain(task: TaskWithTestCases, sub: Pick<Submission, 'language' | 'code'>) {
  const tests = task.testCases.map((tc) => ({
    id: tc.id,
    stdin: tc.input,
    timeLimitMs: tc.timeLimitMs,
    memoryLimitMb: tc.memoryLimitMb,
  }));
  const jr = await withJudgeCapacity(() => runOnJudge({ language: sub.language, code: sub.code, tests }));
  return judgeSubmission(
    task.testCases,
    task.points,
    judgeInputFromContainer(jr),
    { mode: task.comparisonMode, floatTolerance: task.floatTolerance },
    task.allowPartialCredit,
  );
}

const regradeDetail = (title: string, { from, to }: Change) =>
  `「${title}」${from.status} ${from.score}点 → ${to.status} ${to.score}点`;

async function regradePractice(actor: Actor, submissionId: string): Promise<Change | null> {
  const [{ now }] = await sql<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
  const [sub] = await sql<PracticeSubmission[]>`SELECT * FROM practice_submissions WHERE id = ${submissionId}`;
  const task = sub && (await taskWithTestCases(sql, sub.taskId));
  if (!task) return null;
  const verdict = await judgeAgain(task, sub);
  const change: Change = {
    from: { status: sub.currentStatus, score: sub.currentScore },
    to: { status: verdict.overallStatus, score: verdict.score },
  };
  const written = await sql.begin(async (tx) => {
    const { count } = await tx`
      UPDATE practice_submissions
      SET "regradedStatus" = ${verdict.overallStatus}, "regradedScore" = ${verdict.score},
          "regradedResults" = ${resultsToStore(verdict.results) as never}, "regradedAt" = ${now}
      WHERE id = ${sub.id}`;
    if (count === 0) return false;
    if (change.from.status !== change.to.status || change.from.score !== change.to.score) {
      await recordAudit(tx, actor, {
        action: 'REGRADE',
        examId: task.examId,
        userId: sub.studentId,
        detail: regradeDetail(task.title, change),
      });
    }
    return true;
  });
  return written ? change : null;
}

async function regradeSubmission(actor: Actor, submissionId: string): Promise<Change | null> {
  const [{ now }] = await sql<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
  const [sub] = await sql<Submission[]>`SELECT * FROM submissions WHERE id = ${submissionId}`;
  if (!sub) return null;
  // Read for each submission: an edit while the job runs applies to the rest,
  // and those before it are marked as needing another run.
  const task = await taskWithTestCases(sql, sub.taskId);
  if (!task) return null;
  const verdict = await judgeAgain(task, sub);
  const change: Change = {
    from: { status: sub.overallStatus, score: sub.score },
    to: { status: verdict.overallStatus, score: verdict.score },
  };
  const written = await sql.begin(async (tx) => {
    const { count } = await tx`
      UPDATE submissions
      SET "overallStatus" = ${verdict.overallStatus}, score = ${verdict.score},
          results = ${verdict.results as never}, "gradedAt" = ${now}
      WHERE id = ${sub.id} AND code = ${sub.code}`; // not if a claim replaced it meanwhile (lib/codeClaims.ts)
    if (count === 0) return false;
    if (sub.attemptId) {
      await tx`
        UPDATE exam_attempts
        SET score = (SELECT COALESCE(sum(score), 0)::int FROM submissions WHERE "attemptId" = ${sub.attemptId})
        WHERE id = ${sub.attemptId} AND status = 'SUBMITTED'`;
    }
    if (sub.overallStatus !== verdict.overallStatus || sub.score !== verdict.score) {
      await recordAudit(tx, actor, {
        action: 'REGRADE',
        examId: sub.examId,
        userId: sub.studentId,
        detail: regradeDetail(task.title, change),
      });
    }
    return true;
  });
  return written ? change : null;
}

/** How a task is in use, for the teacher editing it. */
export interface TaskUsage {
  examStatus: ExamStatus;
  examMode: ExamMode;
  // Students answering it right now.
  inProgress: number;
  submissions: number;
  // Submissions judged before the current settings (practice: only those a
  // regrade runs again).
  stale: number;
}

export async function taskUsage(taskId: string): Promise<TaskUsage> {
  const [row] = await sql<TaskUsage[]>`
    SELECT e.status AS "examStatus", e.mode AS "examMode",
      (SELECT count(*)::int FROM exam_attempts a WHERE a."examId" = e.id AND a.status = 'IN_PROGRESS') AS "inProgress",
      (SELECT count(*)::int FROM submissions s WHERE s."taskId" = t.id)
        + (SELECT count(*)::int FROM practice_submissions p WHERE p."taskId" = t.id) AS submissions,
      (SELECT count(*)::int FROM submissions s WHERE s."taskId" = t.id AND s."gradedAt" < t."gradingChangedAt")
        + (SELECT count(*)::int FROM practice_submissions p
           WHERE p."taskId" = t.id AND ${isStale(sql)} AND ${isRegradeTarget(sql)}) AS stale
    FROM tasks t JOIN exams e ON e.id = t."examId" WHERE t.id = ${taskId}`;
  if (!row) throw notFound('問題が見つかりません。');
  return row;
}
