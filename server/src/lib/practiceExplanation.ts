import { sql } from './db.ts';
import type { Solution, Task } from './dbTypes.ts';
import { HttpError } from './http.ts';

// What a student may read once they have solved a practice task: the teacher's
// explanation and, when the task allows it (tasks.solutionAfterSolved), the
// model solution. Besides lib/studentResultDetail.ts this is the only
// student-facing read of `solutions`; it always asks for the caller's own AC.

type ExplainedTask = Pick<Task, 'id' | 'language' | 'explanationMarkdown' | 'solutionAfterSolved'>;

async function modelSolution(task: ExplainedTask): Promise<Pick<Solution, 'language' | 'code'> | null> {
  if (!task.solutionAfterSolved) return null;
  const [row] = await sql<Pick<Solution, 'language' | 'code'>[]>`
    SELECT language, code FROM solutions WHERE "taskId" = ${task.id} AND language = ${task.language}`;
  return row ?? null;
}

/** Whether there will be something to read after solving it. */
export async function hasExplanation(task: ExplainedTask): Promise<boolean> {
  return task.explanationMarkdown.trim() !== '' || (await modelSolution(task)) !== null;
}

export async function practiceExplanation(task: ExplainedTask, userId: string) {
  const [solved] = await sql`
    SELECT 1 FROM practice_submissions
    WHERE "taskId" = ${task.id} AND "studentId" = ${userId} AND "currentStatus" = 'AC' LIMIT 1`;
  if (!solved) throw new HttpError(403, '解説は、この問題に正解すると読めます。');
  return { explanationMarkdown: task.explanationMarkdown, solution: await modelSolution(task) };
}
