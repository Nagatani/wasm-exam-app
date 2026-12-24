import { signalKeys, SIGNALS } from '../../../shared/attemptSignals.js';
import type { AttemptSignal, SignalKind } from '../../../shared/attemptSignals.js';
import type * as Api from '../../../shared/apiTypes.js';
import { recordAudit, type Actor } from './auditLog.ts';
import { sql } from './db.ts';
import type { SignalReviewRow } from './dbTypes.ts';
import { notFound } from './http.ts';
import { z } from './schema.ts';

// 気になる点 looked into (確認済み) and the teachers' note on them. A mark is
// done with once every task it is about has been: the same mark on another
// task comes back. A retake starts afresh, since the review is the attempt's.

type Review = Api.SignalReview<Date>;
export interface Marks {
  signals: AttemptSignal[];
  signalReview: Review | null;
}
export const NO_MARKS: Marks = { signals: [], signalReview: null };

/** `signals` with what the review says of each (pure). */
export function applyReview(signals: AttemptSignal[], reviewed: readonly string[]): AttemptSignal[] {
  const done = new Set(reviewed);
  return signals.map((s) => ({ ...s, reviewed: signalKeys(s).every((key) => done.has(key)) }));
}

/** The reviews of the exams, by attempt id, or `examId:studentId` for a practice set. */
export async function signalReviews(examIds: string[]): Promise<Map<string, { reviewed: string[]; review: Review }>> {
  if (examIds.length === 0) return new Map();
  const rows = await sql<(SignalReviewRow & { reviewedBy: string | null })[]>`
    SELECT r.*, u."displayName" AS "reviewedBy" FROM signal_reviews r
    LEFT JOIN users u ON u.id = r."reviewedById" WHERE r."examId" IN ${sql(examIds)}`;
  return new Map(
    rows.map((r) => [
      r.attemptId ?? `${r.examId}:${r.studentId}`,
      { reviewed: r.reviewed, review: { note: r.note, reviewedBy: r.reviewedBy, reviewedAt: r.updatedAt } },
    ]),
  );
}

const keysField = z
  .array(z.string().max(200).refine((key) => key.split(':')[0]! in SIGNALS && key.includes(':'), { message: '印の指定が正しくありません。' }))
  .max(500)
  .default([]);

export const signalReviewSchema = z.object({
  // null for a practice set.
  attemptId: z.string().nullable(),
  add: keysField,
  remove: keysField,
  note: z.string().max(2000).optional(),
});

/** Adds / takes back reviewed marks and sets the note; a review left empty is deleted. */
export async function updateSignalReview(
  actor: Actor,
  examId: string,
  studentId: string,
  input: z.infer<typeof signalReviewSchema>,
): Promise<void> {
  const { attemptId, add, remove } = input;
  await sql.begin(async (tx) => {
    // The attempt the marks were shown for, whatever the student did since.
    const [target] = attemptId
      ? await tx`
          SELECT 1 FROM exam_attempts
          WHERE id = ${attemptId} AND "examId" = ${examId} AND "studentId" = ${studentId} AND status = 'SUBMITTED'`
      : await tx`
          SELECT 1 FROM exams e, users u
          WHERE e.id = ${examId} AND e.mode = 'PRACTICE' AND u.id = ${studentId} AND u.role = 'STUDENT'`;
    if (!target) throw notFound('対象の受験または演習が見つかりません。');
    const which = attemptId
      ? tx`"attemptId" = ${attemptId}`
      : tx`"examId" = ${examId} AND "studentId" = ${studentId} AND "attemptId" IS NULL`;
    await tx`INSERT INTO signal_reviews ${tx({ examId, studentId, attemptId })} ON CONFLICT DO NOTHING`;
    const [row] = await tx<SignalReviewRow[]>`SELECT * FROM signal_reviews WHERE ${which} FOR UPDATE`;
    if (!row) throw notFound('対象の受験または演習が見つかりません。');
    const removed = new Set(remove);
    const reviewed = [...new Set([...row.reviewed, ...add])].filter((key) => !removed.has(key));
    const note = input.note === undefined ? row.note : input.note.trim();
    if (reviewed.length === 0 && note === '') {
      await tx`DELETE FROM signal_reviews WHERE id = ${row.id}`;
    } else {
      await tx`
        UPDATE signal_reviews SET reviewed = ${reviewed}, note = ${note}, "reviewedById" = ${actor.id}
        WHERE id = ${row.id}`;
    }
    const labels = (keys: string[]) =>
      [...new Set(keys.map((key) => SIGNALS[key.split(':')[0] as SignalKind].label))].join('、');
    const detail = [
      add.length > 0 && `確認済みにした：${labels(add)}`,
      remove.length > 0 && `確認済みを取り消した：${labels(remove)}`,
      note !== row.note && 'メモを変更',
    ].filter((part) => part !== false);
    if (detail.length > 0) {
      await recordAudit(tx, actor, { action: 'SIGNAL_REVIEW', examId, userId: studentId, detail: detail.join(' / ') });
    }
  });
}
