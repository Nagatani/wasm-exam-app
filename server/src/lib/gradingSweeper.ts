import { prisma } from './prisma.ts';
import { config } from '../config.ts';
import { settleExpiredAttemptsForExam } from './attempts.ts';
import { resumePendingGrading } from './grading.ts';
import { checkJudgeHealth, isJudgeConfigured } from './judgeClient.ts';

// Periodic safety net for exam grading, so results never depend on someone
// happening to open a page or on restarting the server:
//
//  1. Attempts whose time ran out while nobody was looking (the student closed
//     the browser) are finalized at their deadline — otherwise that only
//     happens on the next student read or teacher results view.
//  2. GRADING attempts that aren't queued any more (they used up their
//     retries during a judge outage) are re-queued once the judge answers.
//
// Cheap when idle: one query for exams with in-progress attempts, one judge
// ping and one query for GRADING attempts. Every GRADING_SWEEP_INTERVAL_SECONDS
// (default 60, 0 = off); started from index.ts only, never createApp(), so
// tests don't start timers (they call sweepGrading() directly).

export interface SweepResult {
  settled: number;
  requeued: number;
}

export async function sweepGrading(now = Date.now()): Promise<SweepResult> {
  if (!isJudgeConfigured()) return { settled: 0, requeued: 0 };

  let settled = 0;
  const exams = await prisma.exam.findMany({
    where: { mode: 'EXAM', attempts: { some: { status: 'IN_PROGRESS' } } },
    select: { id: true, timeLimitMinutes: true, closesAt: true, timeExtensions: true },
  });
  for (const exam of exams) {
    const extraByStudent = new Map(exam.timeExtensions.map((e) => [e.studentId, e.extraMinutes]));
    settled += await settleExpiredAttemptsForExam(exam, extraByStudent, undefined, now);
  }

  // Re-queueing while the judge is still down would only burn retries.
  const requeued = (await checkJudgeHealth()) === 'ok' ? await resumePendingGrading() : 0;
  return { settled, requeued };
}

export function startGradingSweeper(): void {
  const seconds = config.gradingSweepIntervalSeconds();
  if (seconds <= 0) return;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const { settled, requeued } = await sweepGrading();
      if (settled > 0 || requeued > 0) {
        console.log(`grading sweep: finalized ${settled} expired attempt(s), re-queued ${requeued}`);
      }
    } catch (err) {
      console.error('grading sweep failed:', err);
    } finally {
      running = false;
    }
  };
  setInterval(() => void tick(), seconds * 1000).unref();
}
