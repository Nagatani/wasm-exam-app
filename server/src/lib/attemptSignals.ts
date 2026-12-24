import { SIGNAL_GROUP_LABEL, SIGNAL_LIMITS as L, SIGNALS } from '../../../shared/attemptSignals.js';
import type { AttemptSignal, SignalGroup, SignalKind } from '../../../shared/attemptSignals.js';
import { sql } from './db.ts';
import type { SubmissionStatus } from './dbTypes.ts';
import { groupBy } from './taskQueries.ts';

// 気になる点 (shared/attemptSignals.js has the kinds and their limits): marks
// on each student's graded attempt for the teacher's results and 成績一覧.
// Worked out on every read from what is stored, so they follow a regrade and
// apply to exams taken before a limit was changed. Never sent to a student.

/** One task of a graded attempt, as the marks need it. */
export interface SignalTask {
  attemptId: string;
  examId: string;
  taskId: string;
  order: number;
  points: number;
  elapsedSeconds: number;
  attemptScore: number;
  /** null = nothing submitted for the task. */
  status: SubmissionStatus | null;
  keystrokeCount: number;
  pastedCharCount: number;
  timeSpentSeconds: number;
  /** Characters beyond the starter code, white space left out (typing a line indents it). */
  writtenChars: number;
  /** The code came in through an accepted 申告: its keys weren't recorded. */
  claimed: boolean;
  externalPastedChars: number;
  pasteAfterLeaveCount: number;
  leaveSeconds: number;
  failedRunCount: number;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const minutes = (seconds: number) => `${Math.round(seconds / 60)}分`;

/** The marks of one attempt (pure). `medianSeconds`: per task id, the class's time on it. */
export function attemptSignals(tasks: SignalTask[], medianSeconds: Map<string, number>): AttemptSignal[] {
  const first = tasks[0];
  if (!first) return [];
  const signals: AttemptSignal[] = [];
  const add = (kind: SignalKind, detail: string) => signals.push({ kind, detail });
  // One mark per kind, naming every task it is about.
  const perTask = (kind: SignalKind, about: (t: SignalTask) => string | null) => {
    const found = tasks.flatMap((t) => {
      const text = about(t);
      return text === null ? [] : [`問${t.order + 1}（${text}）`];
    });
    if (found.length > 0) add(kind, found.join('、'));
  };

  perTask('EXTERNAL_PASTE', (t) =>
    t.status !== null &&
    t.externalPastedChars >= L.pasteMinChars &&
    t.externalPastedChars >= t.writtenChars * L.pasteShare
      ? `貼り付け ${t.externalPastedChars}字・書いたコード ${t.writtenChars}字`
      : null,
  );
  perTask('PASTE_AFTER_LEAVE', (t) => (t.pasteAfterLeaveCount > 0 ? `${t.pasteAfterLeaveCount}回` : null));
  perTask('UNTYPED_CODE', (t) => {
    // Text dragged in is counted by the 操作の記録 only, hence the larger of the two.
    const entered = t.keystrokeCount + Math.max(t.pastedCharCount, t.externalPastedChars);
    return t.status !== null &&
      !t.claimed &&
      t.writtenChars >= L.untypedMinChars &&
      entered < t.writtenChars * L.untypedShare
      ? `打鍵 ${t.keystrokeCount}・書いたコード ${t.writtenChars}字`
      : null;
  });
  const away = tasks.reduce((sum, t) => sum + t.leaveSeconds, 0);
  if (away >= L.leaveMinSeconds && away >= first.elapsedSeconds * L.leaveShare) {
    add('LONG_LEAVE', `計${minutes(away)}・所要時間 ${minutes(first.elapsedSeconds)}`);
  }

  const total = tasks.reduce((sum, t) => sum + t.points, 0);
  if (total > 0 && first.attemptScore < total * L.lowScoreRate) {
    add('LOW_SCORE', `${first.attemptScore} / ${total}点`);
  }
  perTask('STUCK', (t) => {
    if (t.status === null || t.status === 'AC') return null;
    if (t.failedRunCount >= L.stuckFailedRuns) return `正解しなかった実行 ${t.failedRunCount}回`;
    const usual = medianSeconds.get(t.taskId) ?? 0;
    return t.timeSpentSeconds >= Math.max(L.stuckMinSeconds, usual * L.stuckMedianFactor)
      ? `解答時間 ${minutes(t.timeSpentSeconds)}・クラスの中央値 ${minutes(usual)}`
      : null;
  });
  perTask('COMPILE_ERROR', (t) => (t.status === 'CE' ? 'CE' : null));
  const barely = tasks.filter(
    (t) =>
      t.status === null ||
      (t.status !== 'AC' && t.writtenChars < L.barelyChars && t.keystrokeCount < L.barelyKeystrokes),
  );
  if (barely.length > 0 && barely.length >= tasks.length * L.barelyTaskShare) {
    add('BARELY_WRITTEN', barely.map((t) => `問${t.order + 1}`).join('、'));
  }
  return signals;
}

/**
 * The marks of every student's latest graded attempt of the exams, by attempt
 * id. Lengths are counted in SQL: the code itself is never read.
 */
export async function latestAttemptSignals(examIds: string[]): Promise<Map<string, AttemptSignal[]>> {
  if (examIds.length === 0) return new Map();
  const length = (column: ReturnType<typeof sql>) =>
    sql`char_length(translate(COALESCE(${column}, ''), E' \t\r\n', ''))`;
  const rows = await sql<SignalTask[]>`
    SELECT a.id AS "attemptId", a."examId", t.id AS "taskId", t."order", t.points,
      GREATEST(0, EXTRACT(EPOCH FROM a."submittedAt" - a."startedAt"))::int AS "elapsedSeconds",
      COALESCE(a.score, 0) AS "attemptScore", s."overallStatus" AS status,
      COALESCE(s."keystrokeCount", 0) AS "keystrokeCount",
      COALESCE(s."pastedCharCount", 0) AS "pastedCharCount",
      COALESCE(s."timeSpentSeconds", 0) AS "timeSpentSeconds",
      GREATEST(0, ${length(sql`s.code`)} - ${length(sql`t."starterCode"`)}) AS "writtenChars",
      EXISTS (SELECT 1 FROM code_claims c
        WHERE c."attemptId" = a.id AND c."taskId" = t.id AND c.status = 'ACCEPTED') AS claimed,
      COALESCE(l."externalPastedChars", 0) AS "externalPastedChars",
      COALESCE(l."pasteAfterLeaveCount", 0) AS "pasteAfterLeaveCount",
      COALESCE(l."leaveSeconds", 0) AS "leaveSeconds",
      COALESCE(l."failedRunCount", 0) AS "failedRunCount"
    FROM (
      SELECT DISTINCT ON ("examId", "studentId") * FROM exam_attempts
      WHERE "examId" IN ${sql(examIds)} AND status = 'SUBMITTED'
      ORDER BY "examId", "studentId", "attemptNumber" DESC
    ) a
    JOIN tasks t ON t."examId" = a."examId"
    LEFT JOIN submissions s ON s."attemptId" = a.id AND s."taskId" = t.id
    LEFT JOIN activity_logs l ON l."attemptId" = a.id AND l."taskId" = t.id
    ORDER BY t."order", t.id`;
  const medians = new Map(
    [...groupBy(rows.filter((r) => r.status !== null), (r) => r.taskId)].map(([taskId, of]) => [
      taskId,
      median(of.map((r) => r.timeSpentSeconds)),
    ]),
  );
  return new Map([...groupBy(rows, (r) => r.attemptId)].map(([id, tasks]) => [id, attemptSignals(tasks, medians)]));
}

/** A CSV cell: the group's marks with their figures. */
export function signalsText(signals: AttemptSignal[], group: SignalGroup): string {
  return signals
    .filter((s) => SIGNALS[s.kind].group === group)
    .map((s) => `${SIGNALS[s.kind].label}：${s.detail}`)
    .join(' / ');
}

export const SIGNAL_CSV_HEADER = [SIGNAL_GROUP_LABEL.CHECK, SIGNAL_GROUP_LABEL.SUPPORT];
