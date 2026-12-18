// 操作の記録: copies, cuts, pastes and leaving the page while a student works
// on a task (exam or practice), reported by the task page in batches. Like
// the editor metrics on drafts, it is what the browser reports — a hint for
// the teacher, never proof, and never part of the grade.
//
// One activity_logs row per exam attempt × task, or per student × practice
// task. The counters count every event; `events` keeps the latest
// ACTIVITY_EVENTS_KEPT of them with their time, and `droppedEvents` how many
// older ones were let go, so a row stays small however long a practice task
// is worked on.
import { z } from './schema.ts';
import { sql, type Db } from './db.ts';
import type { ActivityEvent, ActivityEventType, ActivityLog } from './dbTypes.ts';

export const ACTIVITY_EVENT_TYPES = [
  'COPY',
  'CUT',
  'PAGE_COPY',
  'PASTE_INTERNAL',
  'PASTE_EXTERNAL',
  'LEAVE',
] as const satisfies readonly ActivityEventType[];

/** Events with their time kept per row (the counters keep counting). */
export const ACTIVITY_EVENTS_KEPT = 500;
/** Events in one report. */
export const ACTIVITY_BATCH_MAX = 100;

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
  }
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
    };
    for (const event of batch.events) countEvent(counters, event);
    const { events, dropped } = appendEvents(
      row.events,
      batch.events.map((e) => toStoredEvent(e, now)),
    );
    await tx`
      UPDATE activity_logs SET ${tx({ ...counters, droppedEvents: row.droppedEvents + dropped, events })}
      WHERE id = ${row.id}`;
  });
}

async function lockedRow(tx: Db, scope: ActivityScope): Promise<ActivityLog> {
  if (scope.attemptId) {
    await tx`
      INSERT INTO activity_logs ${tx(scope)}
      ON CONFLICT ("attemptId", "taskId") WHERE "attemptId" IS NOT NULL DO NOTHING`;
    const [row] = await tx<ActivityLog[]>`
      SELECT * FROM activity_logs WHERE "attemptId" = ${scope.attemptId} AND "taskId" = ${scope.taskId}
      FOR UPDATE`;
    return row!;
  }
  await tx`
    INSERT INTO activity_logs ${tx({ ...scope, attemptId: null })}
    ON CONFLICT ("studentId", "taskId") WHERE "attemptId" IS NULL DO NOTHING`;
  const [row] = await tx<ActivityLog[]>`
    SELECT * FROM activity_logs
    WHERE "studentId" = ${scope.studentId} AND "taskId" = ${scope.taskId} AND "attemptId" IS NULL
    FOR UPDATE`;
  return row!;
}

// ---------------------------------------------------------------------------
// Teacher views
// ---------------------------------------------------------------------------

export interface ActivitySummary extends Counters {
  droppedEvents: number;
}

export interface TaskActivity extends ActivitySummary {
  taskId: string;
  events: ActivityEvent[];
}

const EMPTY_SUMMARY: ActivitySummary = {
  copyCount: 0,
  cutCount: 0,
  pageCopyCount: 0,
  internalPasteCount: 0,
  externalPasteCount: 0,
  externalPastedChars: 0,
  leaveCount: 0,
  leaveSeconds: 0,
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
    droppedEvents: row.droppedEvents,
  };
}

/** Sums summaries (pure): an attempt's total over its tasks. */
export function sumActivity(rows: ActivitySummary[]): ActivitySummary {
  const total = { ...EMPTY_SUMMARY };
  for (const r of rows) {
    for (const key of Object.keys(total) as (keyof ActivitySummary)[]) total[key] += r[key];
  }
  return total;
}

/** Per attempt id: the sum over its tasks. */
export async function attemptActivityTotals(attemptIds: string[]): Promise<Map<string, ActivitySummary>> {
  if (attemptIds.length === 0) return new Map();
  const rows = await sql<ActivityLog[]>`
    SELECT * FROM activity_logs WHERE "attemptId" IN ${sql(attemptIds)}`;
  const byAttempt = new Map<string, ActivitySummary[]>();
  for (const row of rows) {
    const list = byAttempt.get(row.attemptId!) ?? [];
    list.push(summaryOf(row));
    byAttempt.set(row.attemptId!, list);
  }
  return new Map([...byAttempt].map(([id, list]) => [id, sumActivity(list)]));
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
  const rows = await sql<ActivityLog[]>`
    SELECT * FROM activity_logs WHERE "examId" = ${examId} AND "attemptId" IS NULL`;
  const byStudent = new Map<string, ActivitySummary[]>();
  for (const row of rows) {
    const list = byStudent.get(row.studentId) ?? [];
    list.push(summaryOf(row));
    byStudent.set(row.studentId, list);
  }
  return new Map([...byStudent].map(([id, list]) => [id, sumActivity(list)]));
}
