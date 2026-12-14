import { sql } from './db.ts';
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
  const exams = await sql<{ id: string; timeLimitMinutes: number | null; closesAt: Date | null }[]>`
    SELECT e.id, e."timeLimitMinutes", e."closesAt" FROM exams e
    WHERE e.mode = 'EXAM' AND EXISTS (SELECT 1 FROM exam_attempts a WHERE a."examId" = e.id AND a.status = 'IN_PROGRESS')`;
  for (const exam of exams) {
    const extensions = await sql<{ studentId: string; extraMinutes: number }[]>`
      SELECT "studentId", "extraMinutes" FROM exam_time_extensions WHERE "examId" = ${exam.id}`;
    const extraByStudent = new Map(extensions.map((e) => [e.studentId, e.extraMinutes]));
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
