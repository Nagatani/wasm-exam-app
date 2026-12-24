import type { SubmissionStatus } from './dbTypes.ts';
import type { Db } from './db.ts';

// Which practice submissions `p` a regrade runs again: each student's latest
// on a task (what they'd submit again) and every one that counts as solved
// (or an answer that is wrong by now would keep the task solved). The rest of
// an unlimited history isn't worth the judge's time.
export const isRegradeTarget = (db: Db) => db`(
  p."currentStatus" = 'AC' OR NOT EXISTS (
    SELECT 1 FROM practice_submissions n
    WHERE n."taskId" = p."taskId" AND n."studentId" = p."studentId"
      AND (n."submittedAt", n.id) > (p."submittedAt", p.id)))`;

// Judged before the task `t`'s settings last changed. A submission is judged
// as it arrives, so its time stands for the judging's.
export const isStale = (db: Db) => db`COALESCE(p."regradedAt", p."submittedAt") < t."gradingChangedAt"`;

/** The submission columns of a history: the verdict that counts now. */
export const historyColumns = (db: Db) => db`
  id, language, code, "currentStatus" AS "overallStatus", "currentScore" AS score, "submittedAt",
  CASE WHEN ("currentStatus", "currentScore") IS DISTINCT FROM ("overallStatus", score)
    THEN jsonb_build_object('status', "overallStatus", 'score', score) END AS "beforeRegrade"`;

export interface PracticeHistoryRow {
  id: string;
  language: string;
  code: string;
  overallStatus: SubmissionStatus;
  score: number;
  submittedAt: Date;
  // The verdict when it was submitted, if a regrade changed it.
  beforeRegrade: { status: SubmissionStatus; score: number } | null;
}
