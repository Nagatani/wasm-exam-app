// The database side of grading an attempt (lib/grading.ts): what it reads
// and what it writes. Kept apart so grading's unit test can replace it.
import { sql } from './db.ts';
import type { ExamAttempt, Language, SubmissionStatus, TaskDraft } from './dbTypes.ts';
import { examTasksWithTestCases, type TaskWithTestCases } from './taskQueries.ts';

export type GradingAttempt = ExamAttempt & {
  tasks: TaskWithTestCases[];
  drafts: TaskDraft[];
  // The database's time before the tasks were read (submissions.gradedAt).
  loadedAt: Date;
};

// The attempt with its exam's tasks (and test cases) in order, and its drafts.
export async function loadGradingAttempt(attemptId: string): Promise<GradingAttempt | null> {
  const [attempt] = await sql<(ExamAttempt & { loadedAt: Date })[]>`
    SELECT *, clock_timestamp() AS "loadedAt" FROM exam_attempts WHERE id = ${attemptId}`;
  if (!attempt) return null;
  const tasks = await examTasksWithTestCases(sql, attempt.examId);
  const drafts = await sql<TaskDraft[]>`SELECT * FROM task_drafts WHERE "attemptId" = ${attemptId}`;
  return { ...attempt, tasks, drafts };
}

export interface NewSubmission {
  examId: string;
  taskId: string;
  studentId: string;
  attemptId: string;
  language: Language;
  code: string;
  results: unknown;
  overallStatus: SubmissionStatus;
  score: number;
  keystrokeCount: number;
  pasteCount: number;
  pastedCharCount: number;
  timeSpentSeconds: number;
  gradedAt: Date;
}

// GRADING → SUBMITTED with `score`, and the submissions, in one transaction.
// Writes nothing (returns false) if the attempt isn't GRADING any more — it
// was reset (差し戻し) meanwhile.
export async function saveGradedAttempt(attemptId: string, score: number, submissions: NewSubmission[]): Promise<boolean> {
  return sql.begin(async (tx) => {
    const flipped = await tx`
      UPDATE exam_attempts SET status = 'SUBMITTED', score = ${score}
      WHERE id = ${attemptId} AND status = 'GRADING'`;
    if (flipped.count === 0) return false;
    if (submissions.length > 0) await tx`INSERT INTO submissions ${tx(submissions as unknown as Record<string, unknown>[])}`;
    return true;
  });
}
