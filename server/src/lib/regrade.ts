import type { Prisma } from '@prisma/client';
import { prisma } from './prisma.ts';
import { HttpError, notFound } from './http.ts';
import { judgeInputFromContainer } from './attempts.ts';
import { runOnJudge } from './judgeClient.ts';
import { withJudgeCapacity } from './executionQueue.ts';
import { judgeSubmission } from './judge.ts';

// Tasks whose regrade is running: a second click would run the same work
// concurrently.
const inFlight = new Set<string>();

// Re-grade every existing exam submission of a task against its *current*
// test cases + comparison settings, on the judge (every language). Mutates
// otherwise-immutable submissions (a teacher-initiated correction, like
// 差し戻し) and recomputes the affected attempts' scores. Each submission
// runs in the language it was written in. A submission or attempt removed
// meanwhile (差し戻し) is skipped, not an error. Runs through the judge queue
// at background priority, so students' Java previews come first.
export async function regradeTask(taskId: string) {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    include: { testCases: { orderBy: { order: 'asc' } } },
  });
  if (!task) throw notFound('問題が見つかりません。');
  if (inFlight.has(task.id)) {
    throw new HttpError(409, 'この問題の再採点は実行中です。終わってからもう一度お試しください。');
  }
  inFlight.add(task.id);
  try {
    const submissions = await prisma.submission.findMany({ where: { taskId: task.id } });
    const tests = task.testCases.map((tc) => ({
      id: tc.id,
      stdin: tc.input,
      timeLimitMs: tc.timeLimitMs,
      memoryLimitMb: tc.memoryLimitMb,
    }));

    let regraded = 0;
    let changed = 0;
    let failed = 0;
    const affectedAttemptIds = new Set<string>();

    for (const sub of submissions) {
      let jr;
      try {
        jr = await withJudgeCapacity(() => runOnJudge({ language: sub.language, code: sub.code, tests }));
      } catch {
        failed += 1;
        continue;
      }
      const verdict = judgeSubmission(
        task.testCases,
        task.points,
        judgeInputFromContainer(jr),
        { mode: task.comparisonMode, floatTolerance: task.floatTolerance },
        task.allowPartialCredit,
      );
      const { count } = await prisma.submission.updateMany({
        where: { id: sub.id },
        data: {
          overallStatus: verdict.overallStatus,
          score: verdict.score,
          results: verdict.results as unknown as Prisma.InputJsonValue,
        },
      });
      if (count === 0) continue; // removed by a 差し戻し meanwhile
      regraded += 1;
      if (verdict.overallStatus !== sub.overallStatus || verdict.score !== sub.score) changed += 1;
      if (sub.attemptId) affectedAttemptIds.add(sub.attemptId);
    }

    for (const attemptId of affectedAttemptIds) {
      const subs = await prisma.submission.findMany({ where: { attemptId }, select: { score: true } });
      await prisma.examAttempt.updateMany({
        where: { id: attemptId, status: 'SUBMITTED' },
        data: { score: subs.reduce((s, x) => s + x.score, 0) },
      });
    }

    return { regraded, changed, failed };
  } finally {
    inFlight.delete(task.id);
  }
}
