import { createHash } from 'node:crypto';
import { sql } from './db.ts';

// 問題の順番を生徒ごとに変える (exams.shuffleTasks): the order comes from the
// student's and the tasks' ids alone, so it is the same on every page, after
// a reload and in a retake. Teachers' pages keep the exam's own order.

const rank = (userId: string, taskId: string) => createHash('sha256').update(`${userId}:${taskId}`).digest('hex');

/** The tasks as this student sees them: in their order, `order` being the position in it. */
export function orderForStudent<T extends { id: string; order: number }>(
  exam: { shuffleTasks: boolean },
  userId: string,
  tasks: T[],
): T[] {
  if (!exam.shuffleTasks) return tasks;
  return tasks
    .map((task) => ({ task, key: rank(userId, task.id) }))
    .sort((a, b) => (a.key < b.key ? -1 : 1))
    .map(({ task }, order) => ({ ...task, order }));
}

/** Each task's `order` for this student, over the given exams. */
export async function ordersForStudent(examIds: string[], userId: string): Promise<Map<string, number>> {
  if (examIds.length === 0) return new Map();
  const exams = await sql<{ shuffleTasks: boolean; tasks: { id: string; order: number }[] }[]>`
    SELECT e."shuffleTasks", jsonb_agg(jsonb_build_object('id', t.id, 'order', t."order") ORDER BY t."order", t.id) AS tasks
    FROM exams e JOIN tasks t ON t."examId" = e.id WHERE e.id IN ${sql(examIds)} GROUP BY e.id`;
  return new Map(exams.flatMap((e) => orderForStudent(e, userId, e.tasks).map((t) => [t.id, t.order] as const)));
}
