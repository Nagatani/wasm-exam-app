import type { Language } from './dbTypes.ts';
import { sql } from './db.ts';
import type { JudgeInput } from './judge.ts';
import type { runOnJudge } from './judgeClient.ts';
import { beginGrading } from './grading.ts';
import { isOutputOverLimit } from '../../../judge/runner/shared/output.js';

// Languages whose "実行" preview runs on the server: only Java — it can't run
// in the browser. The others preview in the student's browser. Exam *grading*
// (final submit, auto-finalize, regrade) runs on the judge for every language
// — see lib/grading.ts.
const SERVER_EXEC_LANGUAGES: ReadonlySet<Language> = new Set<Language>(['JAVA']);

export function isServerExec(language: Language): boolean {
  return SERVER_EXEC_LANGUAGES.has(language);
}

// The wall-clock deadline of an attempt: a fixed offset from when it started,
// clamped to the exam's `closesAt` if one is set. `extraMinutes` is a
// per-student accommodation added to both the limit and this student's
// personal `closesAt`. The countdown the student sees and the "所要時間" a
// teacher sees both derive from this.
export function attemptDeadline(
  startedAt: Date,
  timeLimitMinutes: number,
  closesAt?: Date | null,
  extraMinutes = 0,
): Date {
  const byLimit = startedAt.getTime() + (timeLimitMinutes + extraMinutes) * 60_000;
  const byClose = closesAt
    ? closesAt.getTime() + extraMinutes * 60_000
    : Number.POSITIVE_INFINITY;
  return new Date(Math.min(byLimit, byClose));
}

// Per-student time accommodation for an exam, in minutes (0 if none).
export async function extraMinutesFor(examId: string, studentId: string): Promise<number> {
  const [row] = await sql<{ extraMinutes: number }[]>`
    SELECT "extraMinutes" FROM exam_time_extensions WHERE "examId" = ${examId} AND "studentId" = ${studentId}`;
  return row?.extraMinutes ?? 0;
}

// Per-student extra attempts for an exam (0 if none) — "もう1回受けさせる".
export async function extraAttemptsFor(examId: string, studentId: string): Promise<number> {
  const [row] = await sql<{ extraAttempts: number }[]>`
    SELECT "extraAttempts" FROM exam_attempt_grants WHERE "examId" = ${examId} AND "studentId" = ${studentId}`;
  return row?.extraAttempts ?? 0;
}

// The attempt cap that actually applies to one student: the exam's
// maxAttempts plus their grant. null (unlimited) stays unlimited.
export function effectiveMaxAttempts(maxAttempts: number | null, extraAttempts: number): number | null {
  return maxAttempts === null ? null : maxAttempts + extraAttempts;
}

// Turn a judge-container run response into the { compileFailed, outcomes }
// shape judgeSubmission consumes.
export function judgeInputFromContainer(jr: Awaited<ReturnType<typeof runOnJudge>>): JudgeInput {
  if (!jr.compile.ok) {
    return { compileFailed: true, outcomes: [] };
  }
  return {
    compileFailed: false,
    outcomes: jr.results.map((r) => ({
      testCaseId: r.id,
      stage: r.timedOut
        ? ('tle' as const)
        : r.oom
          ? ('mle' as const)
          : (r.exitCode ?? 1) !== 0 || isOutputOverLimit(r.stdout)
            ? ('runtime_error' as const)
            : ('success' as const),
      stdout: r.stdout,
      timeMs: r.timeMs,
    })),
  };
}

// Auto-finalize an attempt whose time is up but which the student never
// submitted (decision 2026-09-10: "自動確定して評価"): it is locked as GRADING
// (submittedAt = the deadline) and every drafted task — any language — is
// graded in the background from its saved draft (lib/grading.ts). A no-op
// unless the attempt is IN_PROGRESS *and* past its deadline. Returns whether
// it settled (i.e. is no longer in progress). Only minimal attempt + exam
// deadline fields are read, never tasks/test cases/drafts. Concurrency-safe:
// beginGrading's status flip is a single guarded UPDATE.
// `graceMs` delays the settle past the deadline (the draft save the client
// sends at time-up may arrive a moment late).
export async function maybeSettleAttempt(attemptId: string, graceMs = 0): Promise<boolean> {
  const [attempt] = await sql<
    { id: string; examId: string; studentId: string; status: string; startedAt: Date; timeLimitMinutes: number | null; closesAt: Date | null }[]
  >`
    SELECT a.id, a."examId", a."studentId", a.status, a."startedAt", e."timeLimitMinutes", e."closesAt"
    FROM exam_attempts a JOIN exams e ON e.id = a."examId"
    WHERE a.id = ${attemptId}`;
  if (!attempt || attempt.status !== 'IN_PROGRESS') return false;

  const deadline = attemptDeadline(
    attempt.startedAt,
    // Non-null: an ExamAttempt only ever exists for a mode:EXAM exam, which
    // requires timeLimitMinutes at creation (server/src/routes/exams.ts).
    attempt.timeLimitMinutes!,
    attempt.closesAt,
    await extraMinutesFor(attempt.examId, attempt.studentId),
  );
  if (Date.now() < deadline.getTime() + graceMs) return false;

  return beginGrading(attempt.id, deadline);
}

const DEFAULT_BATCH_SETTLE_CONCURRENCY = 8;

// Batch-settle expired IN_PROGRESS attempts for one exam using preloaded exam
// metadata and time extensions (1 query for attempts instead of N+1 eager joins
// + N extension lookups). Settles only expired attempts with bounded concurrency.
export async function settleExpiredAttemptsForExam(
  exam: { id: string; timeLimitMinutes: number | null; closesAt: Date | null },
  extraByStudent: ReadonlyMap<string, number>,
  concurrency = DEFAULT_BATCH_SETTLE_CONCURRENCY,
  now = Date.now(),
): Promise<number> {
  if (exam.timeLimitMinutes === null) return 0;

  const inProgress = await sql<{ id: string; studentId: string; startedAt: Date }[]>`
    SELECT id, "studentId", "startedAt" FROM exam_attempts WHERE "examId" = ${exam.id} AND status = 'IN_PROGRESS'`;

  const expired: Array<{ id: string; deadline: Date }> = [];
  for (const a of inProgress) {
    const deadline = attemptDeadline(
      a.startedAt,
      exam.timeLimitMinutes,
      exam.closesAt,
      extraByStudent.get(a.studentId) ?? 0,
    );
    if (now >= deadline.getTime()) {
      expired.push({ id: a.id, deadline });
    }
  }
  if (expired.length === 0) return 0;

  const limit = Math.max(1, Math.min(concurrency, expired.length));
  let cursor = 0;
  let settled = 0;

  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (cursor < expired.length) {
        const item = expired[cursor++];
        try {
          if (await beginGrading(item.id, item.deadline)) settled += 1;
        } catch {
          /* skip — a transient DB failure shouldn't blank the dashboard */
        }
      }
    }),
  );

  return settled;
}
