// 操作の記録: copies, cuts, pastes, runs and leaving the page while a student works
// on a task (exam or practice), reported by the task page in batches. Like
// the editor metrics on drafts, it is what the browser reports — a hint for
// the teacher, never proof, and never part of the grade.
//
// One activity_logs row per exam attempt × task, or per student × practice
// task. The counters count every event; `events` keeps the latest
// ACTIVITY_EVENTS_KEPT of them with their time, and `droppedEvents` how many
// older ones were let go, so a row stays small however long a practice task
// is worked on.
import type { ActivitySummary } from '../../../shared/apiTypes.js';
import { SIGNAL_LIMITS } from '../../../shared/attemptSignals.js';
import { z } from './schema.ts';
import { notFound } from './http.ts';
import { sql, type Db } from './db.ts';
import type { ActivityEvent, ActivityEventType, ActivityLog } from './dbTypes.ts';

const ACTIVITY_EVENT_TYPES = [
  'COPY',
  'CUT',
  'PAGE_COPY',
  'PASTE_INTERNAL',
  'PASTE_EXTERNAL',
  'LEAVE',
  'RUN',
] as const satisfies readonly ActivityEventType[];

/** Events with their time kept per row (the counters keep counting). */
export const ACTIVITY_EVENTS_KEPT = 500;
/** Events in one report. */
const ACTIVITY_BATCH_MAX = 100;

const DAY_MS = 24 * 60 * 60 * 1000;

// `ago`: how long before sending the event happened, so the stored time is
// on the server's clock (a device clock can be minutes off, lib/serverClock).
export const activityBatchSchema = z.object({
  events: z
    .array(
      z.object({
        type: z.enum(ACTIVITY_EVENT_TYPES),
        ago: z.number().int().min(0).max(DAY_MS),
        chars: z.number().int().min(0).max(10_000_000).optional(),
        seconds: z.number().int().min(0).max(DAY_MS / 1000).optional(),
        status: z.enum(['AC', 'WA', 'CE', 'TLE', 'MLE']).optional(),
      }),
    )
    .max(ACTIVITY_BATCH_MAX),
});

export type ActivityBatch = z.infer<typeof activityBatchSchema>;

export interface ActivityScope {
  studentId: string;
  examId: string;
  taskId: string;
  /** null for a practice task. */
  attemptId: string | null;
}

type Counters = Pick<
  ActivityLog,
  | 'copyCount'
  | 'cutCount'
  | 'pageCopyCount'
  | 'internalPasteCount'
  | 'externalPasteCount'
  | 'externalPastedChars'
  | 'leaveCount'
  | 'leaveSeconds'
  | 'runCount'
  | 'failedRunCount'
>;

/** Adds one reported event to the counters (pure). */
export function countEvent(counters: Counters, event: ActivityBatch['events'][number]): void {
  switch (event.type) {
    case 'COPY':
      counters.copyCount += 1;
      break;
    case 'CUT':
      counters.cutCount += 1;
      break;
    case 'PAGE_COPY':
      counters.pageCopyCount += 1;
      break;
    case 'PASTE_INTERNAL':
      counters.internalPasteCount += 1;
      break;
    case 'PASTE_EXTERNAL':
      counters.externalPasteCount += 1;
      counters.externalPastedChars += event.chars ?? 0;
      break;
    case 'LEAVE':
      counters.leaveCount += 1;
      counters.leaveSeconds += event.seconds ?? 0;
      break;
    case 'RUN':
      counters.runCount += 1;
      if (event.status !== 'AC') counters.failedRunCount += 1;
      break;
  }
}

/**
 * How many of `added` are pastes of some length from outside made right after
 * the student came back to the page, by the absences in `kept` and `added`
 * (pure).
 */
export function countPastesAfterLeave(kept: ActivityEvent[], added: ActivityEvent[]): number {
  const returns = [...kept, ...added]
    .filter((e) => e.type === 'LEAVE')
    .map((e) => Date.parse(e.at) + (e.seconds ?? 0) * 1000);
  return added.filter((e) => {
    if (e.type !== 'PASTE_EXTERNAL' || (e.chars ?? 0) < SIGNAL_LIMITS.returnPasteMinChars) return false;
    const at = Date.parse(e.at);
    // An absence is kept in whole seconds and dated on arrival: allow 2 s.
    return returns.some((back) => at >= back - 2000 && at - back <= SIGNAL_LIMITS.returnPasteSeconds * 1000);
  }).length;
}

/**
 * The kept events after appending `added` (oldest first): at most `keep`, the
 * oldest let go first. Returns how many were let go (pure).
 */
export function appendEvents(
  kept: ActivityEvent[],
  added: ActivityEvent[],
  keep: number = ACTIVITY_EVENTS_KEPT,
): { events: ActivityEvent[]; dropped: number } {
  const all = [...kept, ...added].sort((a, b) => a.at.localeCompare(b.at));
  const dropped = Math.max(0, all.length - keep);
  return { events: all.slice(dropped), dropped };
}

/** The stored form of a reported event, its time on the server's clock. */
export function toStoredEvent(event: ActivityBatch['events'][number], now: Date): ActivityEvent {
  const stored: ActivityEvent = {
    at: new Date(now.getTime() - event.ago).toISOString(),
    type: event.type,
  };
  if (event.chars !== undefined) stored.chars = event.chars;
  if (event.type === 'LEAVE') stored.seconds = event.seconds ?? 0;
  if (event.type === 'RUN' && event.status) stored.status = event.status;
  return stored;
}

/** Adds a reported batch to the scope's row (created on the first report). */
export async function recordActivity(
  scope: ActivityScope,
  batch: ActivityBatch,
  now: Date = new Date(),
): Promise<void> {
  if (batch.events.length === 0) return;
  await sql.begin(async (tx) => {
    const row = await lockedRow(tx, scope);
    const counters: Counters = {
      copyCount: row.copyCount,
      cutCount: row.cutCount,
      pageCopyCount: row.pageCopyCount,
      internalPasteCount: row.internalPasteCount,
      externalPasteCount: row.externalPasteCount,
      externalPastedChars: row.externalPastedChars,
      leaveCount: row.leaveCount,
      leaveSeconds: row.leaveSeconds,
      runCount: row.runCount,
      failedRunCount: row.failedRunCount,
    };
    for (const event of batch.events) countEvent(counters, event);
    const added = batch.events.map((e) => toStoredEvent(e, now));
    const pasteAfterLeaveCount = row.pasteAfterLeaveCount + countPastesAfterLeave(row.events, added);
    const { events, dropped } = appendEvents(row.events, added);
    await tx`
      UPDATE activity_logs SET ${tx({ ...counters, pasteAfterLeaveCount, droppedEvents: row.droppedEvents + dropped, events })}
      WHERE id = ${row.id}`;
  });
}

// Gone right after the insert found it: the task or the attempt was deleted.
function existing(row: ActivityLog | undefined): ActivityLog {
  if (!row) throw notFound('問題または受験が見つかりません。');
  return row;
}

async function lockedRow(tx: Db, scope: ActivityScope): Promise<ActivityLog> {
  if (scope.attemptId) {
    await tx`
      INSERT INTO activity_logs ${tx(scope)}
      ON CONFLICT ("attemptId", "taskId") WHERE "attemptId" IS NOT NULL DO NOTHING`;
    const [row] = await tx<ActivityLog[]>`
      SELECT * FROM activity_logs WHERE "attemptId" = ${scope.attemptId} AND "taskId" = ${scope.taskId}
      FOR UPDATE`;
    return existing(row);
  }
  await tx`
    INSERT INTO activity_logs ${tx({ ...scope, attemptId: null })}
    ON CONFLICT ("studentId", "taskId") WHERE "attemptId" IS NULL DO NOTHING`;
  const [row] = await tx<ActivityLog[]>`
    SELECT * FROM activity_logs
    WHERE "studentId" = ${scope.studentId} AND "taskId" = ${scope.taskId} AND "attemptId" IS NULL
    FOR UPDATE`;
  return existing(row);
}

// ---------------------------------------------------------------------------
// Teacher views
// ---------------------------------------------------------------------------

export interface TaskActivity extends ActivitySummary {
  taskId: string;
  events: ActivityEvent[];
}

export const EMPTY_SUMMARY: ActivitySummary = {
  copyCount: 0,
  cutCount: 0,
  pageCopyCount: 0,
  internalPasteCount: 0,
  externalPasteCount: 0,
  externalPastedChars: 0,
  leaveCount: 0,
  leaveSeconds: 0,
  runCount: 0,
  failedRunCount: 0,
  pasteAfterLeaveCount: 0,
  droppedEvents: 0,
};

function summaryOf(row: ActivityLog): ActivitySummary {
  return {
    copyCount: row.copyCount,
    cutCount: row.cutCount,
    pageCopyCount: row.pageCopyCount,
    internalPasteCount: row.internalPasteCount,
    externalPasteCount: row.externalPasteCount,
    externalPastedChars: row.externalPastedChars,
    leaveCount: row.leaveCount,
    leaveSeconds: row.leaveSeconds,
    runCount: row.runCount,
    failedRunCount: row.failedRunCount,
    pasteAfterLeaveCount: row.pasteAfterLeaveCount,
    droppedEvents: row.droppedEvents,
  };
}

// The counters summed in SQL: a row's events (up to 500 in jsonb) stay there.
const SUMS = Object.keys(EMPTY_SUMMARY);
const sumColumns = () => SUMS.reduce((list, c) => sql`${list}, sum(${sql(c)})::int AS ${sql(c)}`, sql``);

function totalsById(rows: (ActivitySummary & { id: string })[]): Map<string, ActivitySummary> {
  return new Map(rows.map(({ id, ...sums }) => [id, sums]));
}

/** Per attempt id: the sum over its tasks. */
export async function attemptActivityTotals(attemptIds: string[]): Promise<Map<string, ActivitySummary>> {
  if (attemptIds.length === 0) return new Map();
  return totalsById(await sql<(ActivitySummary & { id: string })[]>`
    SELECT "attemptId" AS id ${sumColumns()} FROM activity_logs
    WHERE "attemptId" IN ${sql(attemptIds)} GROUP BY "attemptId"`);
}

/** One attempt's records, per task. */
export async function attemptActivity(attemptId: string): Promise<TaskActivity[]> {
  const rows = await sql<ActivityLog[]>`
    SELECT * FROM activity_logs WHERE "attemptId" = ${attemptId}`;
  return rows.map((row) => ({ taskId: row.taskId, ...summaryOf(row), events: row.events }));
}

/** A student's record on one practice task, or null if there is none. */
export async function practiceTaskActivity(studentId: string, taskId: string): Promise<TaskActivity | null> {
  const [row] = await sql<ActivityLog[]>`
    SELECT * FROM activity_logs
    WHERE "studentId" = ${studentId} AND "taskId" = ${taskId} AND "attemptId" IS NULL`;
  return row ? { taskId: row.taskId, ...summaryOf(row), events: row.events } : null;
}

/** Per student id: the sum over a practice set's tasks. */
export async function practiceActivityTotals(examId: string): Promise<Map<string, ActivitySummary>> {
  return totalsById(await sql<(ActivitySummary & { id: string })[]>`
    SELECT "studentId" AS id ${sumColumns()} FROM activity_logs
    WHERE "examId" = ${examId} AND "attemptId" IS NULL GROUP BY "studentId"`);
}
