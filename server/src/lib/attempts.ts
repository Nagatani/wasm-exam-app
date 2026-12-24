import { sql } from './db.ts';
import { beginGrading } from './grading.ts';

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

// What a teacher granted one student for one exam (studentAccommodations.ts).
export interface Accommodation {
  // 時間延長, in minutes.
  extraMinutes: number;
  // もう1回受けさせる.
  extraAttempts: number;
  // この生徒の受付終了: a later closing time than the exam's (a make-up exam).
  lateClosesAt: Date | null;
}

export const NO_ACCOMMODATION: Accommodation = { extraMinutes: 0, extraAttempts: 0, lateClosesAt: null };

export async function accommodationFor(examId: string, studentId: string): Promise<Accommodation> {
  const [row] = await sql<Accommodation[]>`
    SELECT
      coalesce((SELECT "extraMinutes" FROM exam_time_extensions
        WHERE "examId" = ${examId} AND "studentId" = ${studentId}), 0) AS "extraMinutes",
      coalesce((SELECT "extraAttempts" FROM exam_attempt_grants
        WHERE "examId" = ${examId} AND "studentId" = ${studentId}), 0) AS "extraAttempts",
      (SELECT "closesAt" FROM exam_late_access
        WHERE "examId" = ${examId} AND "studentId" = ${studentId}) AS "lateClosesAt"`;
  return row ?? NO_ACCOMMODATION;
}

/** Every student's of one exam, by student id (absent: none). */
export async function examAccommodations(examId: string): Promise<Map<string, Accommodation>> {
  const rows = await sql<(Accommodation & { studentId: string })[]>`
    SELECT "studentId", max("extraMinutes")::int AS "extraMinutes",
      max("extraAttempts")::int AS "extraAttempts", max("lateClosesAt") AS "lateClosesAt"
    FROM (
      SELECT "studentId", "extraMinutes", 0 AS "extraAttempts", NULL::timestamp(3) AS "lateClosesAt"
        FROM exam_time_extensions WHERE "examId" = ${examId}
      UNION ALL SELECT "studentId", 0, "extraAttempts", NULL FROM exam_attempt_grants WHERE "examId" = ${examId}
      UNION ALL SELECT "studentId", 0, 0, "closesAt" FROM exam_late_access WHERE "examId" = ${examId}
    ) a GROUP BY "studentId"`;
  return new Map(rows.map(({ studentId, ...own }) => [studentId, own]));
}

/** When the exam closes for one student. An exam without a closing time has none for anybody. */
export function studentClosesAt(closesAt: Date | null, lateClosesAt: Date | null): Date | null {
  return closesAt && lateClosesAt && lateClosesAt > closesAt ? lateClosesAt : closesAt;
}

/** Whether one student may start the exam now, as far as its opening and closing go. */
export function studentWindow(
  exam: { opensAt: Date | null; closesAt: Date | null },
  own: Pick<Accommodation, 'lateClosesAt'>,
  now = Date.now(),
) {
  const closesAt = studentClosesAt(exam.closesAt, own.lateClosesAt);
  const notYetOpen = exam.opensAt !== null && now < exam.opensAt.getTime();
  const closed = closesAt !== null && now >= closesAt.getTime();
  return { closesAt, notYetOpen, closed, open: !notYetOpen && !closed };
}

// The attempt cap that actually applies to one student: the exam's
// maxAttempts plus their grant. null (unlimited) stays unlimited.
export function effectiveMaxAttempts(maxAttempts: number | null, extraAttempts: number): number | null {
  return maxAttempts === null ? null : maxAttempts + extraAttempts;
}

// The last save, which the student's page sends as the time runs out, arrives
// a moment after the deadline. Nothing else may close the attempt before it: a
// teacher's results page refreshing, the sweeper and another tab all come by.
export const DRAFT_GRACE_MS = 10_000;

// After a start of the server, attempts whose time ran out while it was down
// aren't finalized for a few minutes, so that a teacher can extend them first
// (config.settleHoldSeconds(); set from index.ts only).
let holdUntil = 0;

export function holdSettling(ms: number, now = Date.now()): void {
  holdUntil = ms > 0 ? now + ms : 0;
}

/** Until when expired attempts are left open, or null. */
export function settlingHeldUntil(now = Date.now()): Date | null {
  return now < holdUntil ? new Date(holdUntil) : null;
}

// Auto-finalize an attempt whose time is up but which the student never
// submitted (decision 2026-09-10: "自動確定して評価"): it is locked as GRADING
// (submittedAt = the deadline) and every drafted task — any language — is
// graded in the background from its saved draft (lib/grading.ts). A no-op
// unless the attempt is IN_PROGRESS *and* past its deadline. Returns whether
// it settled (i.e. is no longer in progress). Only minimal attempt + exam
// deadline fields are read, never tasks/test cases/drafts. Concurrency-safe:
// beginGrading's status flip is a single guarded UPDATE.
// It waits DRAFT_GRACE_MS past the deadline, except when the student's own page
// asks to be done (`graceMs` 0: the review page after its last save, the final
// submit).
export async function maybeSettleAttempt(attemptId: string, graceMs = DRAFT_GRACE_MS): Promise<boolean> {
  const [attempt] = await sql<
    { id: string; examId: string; studentId: string; status: string; startedAt: Date; timeLimitMinutes: number | null; closesAt: Date | null }[]
  >`
    SELECT a.id, a."examId", a."studentId", a.status, a."startedAt", e."timeLimitMinutes", e."closesAt"
    FROM exam_attempts a JOIN exams e ON e.id = a."examId"
    WHERE a.id = ${attemptId}`;
  if (!attempt || attempt.status !== 'IN_PROGRESS' || settlingHeldUntil()) return false;

  const own = await accommodationFor(attempt.examId, attempt.studentId);
  const deadline = attemptDeadline(
    attempt.startedAt,
    // Non-null: an ExamAttempt only ever exists for a mode:EXAM exam, which
    // requires timeLimitMinutes at creation (server/src/routes/exams.ts).
    attempt.timeLimitMinutes!,
    studentClosesAt(attempt.closesAt, own.lateClosesAt),
    own.extraMinutes,
  );
  if (Date.now() < deadline.getTime() + graceMs) return false;

  return beginGrading(attempt.id, deadline);
}

const DEFAULT_BATCH_SETTLE_CONCURRENCY = 8;

// Batch-settle expired IN_PROGRESS attempts for one exam using preloaded exam
// metadata and accommodations (1 query for attempts instead of N+1 eager joins
// + N accommodation lookups). Settles only expired attempts with bounded concurrency.
export async function settleExpiredAttemptsForExam(
  exam: { id: string; timeLimitMinutes: number | null; closesAt: Date | null },
  accommodations: ReadonlyMap<string, Accommodation>,
  concurrency = DEFAULT_BATCH_SETTLE_CONCURRENCY,
  now = Date.now(),
): Promise<number> {
  if (exam.timeLimitMinutes === null || settlingHeldUntil(now)) return 0;

  const inProgress = await sql<{ id: string; studentId: string; startedAt: Date }[]>`
    SELECT id, "studentId", "startedAt" FROM exam_attempts WHERE "examId" = ${exam.id} AND status = 'IN_PROGRESS'`;

  const expired: Array<{ id: string; deadline: Date }> = [];
  for (const a of inProgress) {
    const own = accommodations.get(a.studentId) ?? NO_ACCOMMODATION;
    const deadline = attemptDeadline(
      a.startedAt,
      exam.timeLimitMinutes,
      studentClosesAt(exam.closesAt, own.lateClosesAt),
      own.extraMinutes,
    );
    if (now >= deadline.getTime() + DRAFT_GRACE_MS) {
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
