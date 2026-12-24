import { SIGNAL_GROUP_LABEL, SIGNAL_LIMITS as L, SIGNALS } from '../../../shared/attemptSignals.js';
import type { AttemptSignal, SignalGroup, SignalKind } from '../../../shared/attemptSignals.js';
import { deviceSignals, type DeviceRow } from './attemptDevices.ts';
import { sql } from './db.ts';
import type { SubmissionStatus } from './dbTypes.ts';
import { applyReview, NO_MARKS, signalReviews, type Marks } from './signalReviews.ts';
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

interface MarkedTask {
  taskId: string;
  order: number;
}

// One mark per kind, naming every task it is about.
function perTask<T extends MarkedTask>(tasks: T[], kind: SignalKind, about: (t: T) => string | null): AttemptSignal[] {
  const found = tasks.flatMap((t) => {
    const text = about(t);
    return text === null ? [] : [{ id: t.taskId, text: `問${t.order + 1}（${text}）` }];
  });
  if (found.length === 0) return [];
  return [{ kind, taskIds: found.map((f) => f.id), detail: found.map((f) => f.text).join('、'), reviewed: false }];
}

function mostlyPasted(t: { externalPastedChars: number; writtenChars: number }): string | null {
  return t.externalPastedChars >= L.pasteMinChars && t.externalPastedChars >= t.writtenChars * L.pasteShare
    ? `貼り付け ${t.externalPastedChars}字・書いたコード ${t.writtenChars}字`
    : null;
}

const minutes = (seconds: number) => `${Math.round(seconds / 60)}分`;

/** The marks of one attempt (pure). `medianSeconds`: per task id, the class's time on it. */
export function attemptSignals(tasks: SignalTask[], medianSeconds: Map<string, number>): AttemptSignal[] {
  const first = tasks[0];
  if (!first) return [];
  const signals: AttemptSignal[] = [];
  const add = (kind: SignalKind, detail: string, taskIds: string[] = []) =>
    signals.push({ kind, taskIds, detail, reviewed: false });
  const mark = (kind: SignalKind, about: (t: SignalTask) => string | null) => signals.push(...perTask(tasks, kind, about));

  mark('EXTERNAL_PASTE', (t) => (t.status !== null ? mostlyPasted(t) : null));
  mark('PASTE_AFTER_LEAVE', (t) => (t.pasteAfterLeaveCount > 0 ? `${t.pasteAfterLeaveCount}回` : null));
  mark('UNTYPED_CODE', (t) => {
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
  mark('STUCK', (t) => {
    if (t.status === null || t.status === 'AC') return null;
    if (t.failedRunCount >= L.stuckFailedRuns) return `正解しなかった実行 ${t.failedRunCount}回`;
    const usual = medianSeconds.get(t.taskId) ?? 0;
    return t.timeSpentSeconds >= Math.max(L.stuckMinSeconds, usual * L.stuckMedianFactor)
      ? `解答時間 ${minutes(t.timeSpentSeconds)}・クラスの中央値 ${minutes(usual)}`
      : null;
  });
  mark('COMPILE_ERROR', (t) => (t.status === 'CE' ? 'CE' : null));
  const barely = tasks.filter(
    (t) =>
      t.status === null ||
      (t.status !== 'AC' && t.writtenChars < L.barelyChars && t.keystrokeCount < L.barelyKeystrokes),
  );
  if (barely.length > 0 && barely.length >= tasks.length * L.barelyTaskShare) {
    add('BARELY_WRITTEN', barely.map((t) => `問${t.order + 1}`).join('、'), barely.map((t) => t.taskId));
  }
  return signals;
}

/** One practice task a student submitted or worked on, as the marks need it. */
export interface PracticeSignalTask extends MarkedTask {
  examId: string;
  studentId: string;
  submissionCount: number;
  solved: boolean;
  /** null = nothing submitted. */
  lastStatus: SubmissionStatus | null;
  /** Of the correct submission, else of the latest. */
  writtenChars: number;
  externalPastedChars: number;
  pasteAfterLeaveCount: number;
  failedRunCount: number;
}

/** The marks of one student's work on a practice set (pure). */
export function practiceSignals(tasks: PracticeSignalTask[]): AttemptSignal[] {
  return [
    ...perTask(tasks, 'EXTERNAL_PASTE', (t) => (t.submissionCount > 0 ? mostlyPasted(t) : null)),
    ...perTask(tasks, 'PASTE_AFTER_LEAVE', (t) => (t.pasteAfterLeaveCount > 0 ? `${t.pasteAfterLeaveCount}回` : null)),
    ...perTask(tasks, 'STUCK', (t) => {
      if (t.solved) return null;
      if (t.submissionCount >= L.stuckSubmissions) return `提出 ${t.submissionCount}回`;
      return t.failedRunCount >= L.stuckFailedRuns ? `正解しなかった実行 ${t.failedRunCount}回` : null;
    }),
    ...perTask(tasks, 'COMPILE_ERROR', (t) => (!t.solved && t.lastStatus === 'CE' ? 'CE' : null)),
  ];
}

// Characters without white space, counted in SQL: the code itself is never read.
const codeLength = (column: ReturnType<typeof sql>) =>
  sql`char_length(translate(COALESCE(${column}, ''), E' \t\r\n', ''))`;

async function withReviews(examIds: string[], signals: Map<string, AttemptSignal[]>): Promise<(key: string) => Marks> {
  const reviews = await signalReviews(examIds);
  return (key) => {
    const found = reviews.get(key);
    const own = signals.get(key) ?? [];
    if (!found) return own.length > 0 ? { signals: own, signalReview: null } : NO_MARKS;
    return { signals: applyReview(own, found.reviewed), signalReview: found.review };
  };
}

/** The marks of the students' work on practice sets, by exam and student. */
export async function practiceMarks(examIds: string[]): Promise<(examId: string, studentId: string) => Marks> {
  if (examIds.length === 0) return () => NO_MARKS;
  const rows = await sql<PracticeSignalTask[]>`
    WITH p AS (
      SELECT "taskId", "studentId", count(*)::int AS submissions, bool_or("currentStatus" = 'AC') AS solved,
        (array_agg("currentStatus" ORDER BY "submittedAt" DESC))[1] AS last,
        (array_agg(id ORDER BY ("currentStatus" = 'AC') DESC, "submittedAt" DESC))[1] AS "shownId"
      FROM practice_submissions
      WHERE "taskId" IN (SELECT id FROM tasks WHERE "examId" IN ${sql(examIds)})
      GROUP BY "taskId", "studentId"
    ), l AS (
      SELECT "taskId", "studentId", "externalPastedChars", "pasteAfterLeaveCount", "failedRunCount"
      FROM activity_logs WHERE "examId" IN ${sql(examIds)} AND "attemptId" IS NULL
    )
    SELECT t."examId", COALESCE(p."studentId", l."studentId") AS "studentId", t.id AS "taskId", t."order",
      COALESCE(p.submissions, 0) AS "submissionCount", COALESCE(p.solved, FALSE) AS solved, p.last AS "lastStatus",
      GREATEST(0, ${codeLength(sql`s.code`)} - ${codeLength(sql`t."starterCode"`)}) AS "writtenChars",
      COALESCE(l."externalPastedChars", 0) AS "externalPastedChars",
      COALESCE(l."pasteAfterLeaveCount", 0) AS "pasteAfterLeaveCount",
      COALESCE(l."failedRunCount", 0) AS "failedRunCount"
    FROM p FULL JOIN l USING ("taskId", "studentId")
    JOIN tasks t ON t.id = COALESCE(p."taskId", l."taskId")
    LEFT JOIN practice_submissions s ON s.id = p."shownId"
    ORDER BY t."order", t.id`;
  const signals = new Map(
    [...groupBy(rows, (r) => `${r.examId}:${r.studentId}`)].map(([key, tasks]) => [key, practiceSignals(tasks)]),
  );
  const marks = await withReviews(examIds, signals);
  return (examId, studentId) => marks(`${examId}:${studentId}`);
}

/** The marks of every student's latest graded attempt of the exams, by attempt id. */
export async function latestAttemptMarks(examIds: string[]): Promise<(attemptId: string) => Marks> {
  if (examIds.length === 0) return () => NO_MARKS;
  const rows = await sql<SignalTask[]>`
    SELECT a.id AS "attemptId", a."examId", t.id AS "taskId", t."order", t.points,
      GREATEST(0, EXTRACT(EPOCH FROM a."submittedAt" - a."startedAt"))::int AS "elapsedSeconds",
      COALESCE(a.score, 0) AS "attemptScore", s."overallStatus" AS status,
      COALESCE(s."keystrokeCount", 0) AS "keystrokeCount",
      COALESCE(s."pastedCharCount", 0) AS "pastedCharCount",
      COALESCE(s."timeSpentSeconds", 0) AS "timeSpentSeconds",
      GREATEST(0, ${codeLength(sql`s.code`)} - ${codeLength(sql`t."starterCode"`)}) AS "writtenChars",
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
  const deviceRows = await sql<(DeviceRow & { examId: string })[]>`
    SELECT d."attemptId", d."deviceId", d.ip, d."firstSeenAt", d."lastSeenAt", a."examId", u."studentNumber"
    FROM (
      SELECT DISTINCT ON ("examId", "studentId") id, "examId", "studentId" FROM exam_attempts
      WHERE "examId" IN ${sql(examIds)} AND status = 'SUBMITTED'
      ORDER BY "examId", "studentId", "attemptNumber" DESC
    ) a
    JOIN attempt_devices d ON d."attemptId" = a.id
    JOIN users u ON u.id = a."studentId"
    ORDER BY d."firstSeenAt", d."deviceId", d.ip`;
  const byDevice = new Map([...groupBy(deviceRows, (r) => r.examId).values()].flatMap((own) => [...deviceSignals(own)]));
  return withReviews(
    examIds,
    new Map(
      [...groupBy(rows, (r) => r.attemptId)].map(([id, tasks]) => [
        id,
        [...attemptSignals(tasks, medians), ...(byDevice.get(id) ?? [])],
      ]),
    ),
  );
}

const labelled = (signals: AttemptSignal[]) => signals.map((s) => `${SIGNALS[s.kind].label}：${s.detail}`).join(' / ');

export const SIGNAL_CSV_HEADER = [SIGNAL_GROUP_LABEL.CHECK, SIGNAL_GROUP_LABEL.SUPPORT, '確認済みの印', '確認のメモ'];

/** The marks still to look into by group, then those 確認済み and the note. */
export function signalCsvCells({ signals, signalReview }: Marks): string[] {
  const open = (group: SignalGroup) => labelled(signals.filter((s) => !s.reviewed && SIGNALS[s.kind].group === group));
  return [open('CHECK'), open('SUPPORT'), labelled(signals.filter((s) => s.reviewed)), signalReview?.note ?? ''];
}
