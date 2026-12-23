import { sql } from './db.ts';
import { getGradingFailure, type GradingFailure } from './grading.ts';

// Attempts waiting to be graded, counted in the database: the in-process
// queue (lib/grading.ts) forgets one that used up its retries, so its numbers
// alone look fine exactly when grading is stuck.

// Grading normally takes seconds, a whole class a minute or two
// (docs/operations.md): waiting longer than this, someone should look.
export const GRADING_DELAY_MS = 10 * 60_000;

export interface GradingBacklog {
  waiting: number;
  oldestSubmittedAt: Date | null;
  delayed: boolean;
}

export async function getGradingBacklog(now = Date.now()): Promise<GradingBacklog> {
  const [row] = await sql<{ waiting: number; oldest: Date | null }[]>`
    SELECT count(*)::int AS waiting, min("submittedAt") AS oldest FROM exam_attempts WHERE status = 'GRADING'`;
  return {
    waiting: row.waiting,
    oldestSubmittedAt: row.oldest,
    delayed: row.oldest !== null && now - row.oldest.getTime() > GRADING_DELAY_MS,
  };
}

export interface WaitingAttempt {
  attemptId: string;
  examId: string;
  examTitle: string;
  studentNumber: string;
  displayName: string;
  submittedAt: Date | null;
  // Why it isn't graded yet, if a try failed since the server started.
  failure: GradingFailure | null;
}

/** The longest-waiting attempts (teachers only: it names the students). */
export async function listWaitingAttempts(limit = 20): Promise<WaitingAttempt[]> {
  const rows = await sql<Omit<WaitingAttempt, 'failure'>[]>`
    SELECT a.id AS "attemptId", a."examId", e.title AS "examTitle", u."studentNumber", u."displayName", a."submittedAt"
    FROM exam_attempts a JOIN exams e ON e.id = a."examId" JOIN users u ON u.id = a."studentId"
    WHERE a.status = 'GRADING' ORDER BY a."submittedAt" LIMIT ${limit}`;
  return rows.map((r) => ({ ...r, failure: getGradingFailure(r.attemptId) }));
}
