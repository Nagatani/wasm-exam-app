import { sql, type Db } from './db.ts';

// Thinning out old data (cli/pruneData.ts): what grows with every term and is
// no longer needed once its grades are settled. Accounts, submitted code,
// verdicts, scores and the audit history are never touched.

/** Stands in for the removed output (and files) of a passed test (it equalled the expected one). */
export const PRUNED_OUTPUT = '（保管期間を過ぎたため削除しました）';

export interface PruneCount {
  label: string;
  rows: number;
}

// Rows holding a passed test's output longer than what replaces it.
const hasPassedOutput = (db: Db, column = 'results') => db`EXISTS (
  SELECT 1 FROM jsonb_array_elements(CASE jsonb_typeof(${db(column)}) WHEN 'array' THEN ${db(column)} ELSE '[]' END) r
  WHERE r->>'status' = 'AC' AND (length(r->>'actualOutput') > ${PRUNED_OUTPUT.length} OR r ? 'files'))`;

// The column without them; unchanged when it has none.
const withoutPassedOutput = (db: Db, column = 'results') => db`CASE WHEN ${hasPassedOutput(db, column)} THEN (
  SELECT jsonb_agg(
    CASE WHEN r->>'status' = 'AC' AND (length(r->>'actualOutput') > ${PRUNED_OUTPUT.length} OR r ? 'files')
      THEN jsonb_set(r, '{actualOutput}', to_jsonb(${PRUNED_OUTPUT}::text)) - 'files' ELSE r END ORDER BY n)
  FROM jsonb_array_elements(${db(column)}) WITH ORDINALITY AS e(r, n)) ELSE ${db(column)} END`;

/** Counts what is older than `before`; with `apply`, removes it, all or nothing. */
export async function pruneOldData(before: Date, apply: boolean): Promise<PruneCount[]> {
  return sql.begin(async (tx) => {
    const oldEvents = tx`"updatedAt" < ${before} AND events <> '[]'::jsonb`;
    const oldOutputs = tx`"submittedAt" < ${before} AND ${hasPassedOutput(tx)}`;
    const oldPracticeOutputs = tx`"submittedAt" < ${before}
      AND (${hasPassedOutput(tx)} OR ${hasPassedOutput(tx, 'regradedResults')})`;
    // A graded attempt's drafts: the submissions hold the same code.
    const oldDrafts = tx`EXISTS (
      SELECT 1 FROM exam_attempts a JOIN submissions s ON s."attemptId" = a.id
      WHERE a.id = task_drafts."attemptId" AND s."taskId" = task_drafts."taskId"
        AND a.status = 'SUBMITTED' AND a."submittedAt" < ${before})`;
    const oldRequests = tx`status <> 'PENDING' AND "resolvedAt" < ${before}`;
    const oldAnnouncements = tx`"expiresAt" < ${before}`;

    const steps = [
      {
        label: '操作の記録の時刻つき一覧（回数の合計は残ります）',
        table: 'activity_logs',
        where: oldEvents,
        run: () => tx`
          UPDATE activity_logs
          SET "droppedEvents" = "droppedEvents" + jsonb_array_length(events), events = '[]'::jsonb WHERE ${oldEvents}`,
      },
      {
        label: '演習の提出のうち、正解したテストの出力（コード・判定・得点は残ります）',
        table: 'practice_submissions',
        where: oldPracticeOutputs,
        run: () => tx`
          UPDATE practice_submissions
          SET results = ${withoutPassedOutput(tx)}, "regradedResults" = ${withoutPassedOutput(tx, 'regradedResults')}
          WHERE ${oldPracticeOutputs}`,
      },
      {
        label: '試験の提出のうち、正解したテストの出力（コード・判定・得点は残ります）',
        table: 'submissions',
        where: oldOutputs,
        run: () => tx`UPDATE submissions SET results = ${withoutPassedOutput(tx)} WHERE ${oldOutputs}`,
      },
      {
        label: '採点済みの受験の下書き（提出したコードは残ります）',
        table: 'task_drafts',
        where: oldDrafts,
        run: () => tx`DELETE FROM task_drafts WHERE ${oldDrafts}`,
      },
      {
        label: '処理済みのパスワード再発行申請',
        table: 'password_reset_requests',
        where: oldRequests,
        run: () => tx`DELETE FROM password_reset_requests WHERE ${oldRequests}`,
      },
      {
        label: '表示期限の過ぎたお知らせ',
        table: 'announcements',
        where: oldAnnouncements,
        run: () => tx`DELETE FROM announcements WHERE ${oldAnnouncements}`,
      },
    ];

    const counts: PruneCount[] = [];
    for (const { label, table, where, run } of steps) {
      const rows = apply
        ? (await run()).count
        : (await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM ${tx(table)} WHERE ${where}`)[0]!.n;
      counts.push({ label, rows });
    }
    return counts;
  });
}

/** Every table with its size (rows, indexes and long values), the largest first. */
export async function tableSizes(): Promise<{ table: string; bytes: number }[]> {
  return sql<{ table: string; bytes: number }[]>`
    SELECT relname AS "table", pg_total_relation_size(oid)::float8 AS bytes
    FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace
    ORDER BY 2 DESC`;
}
