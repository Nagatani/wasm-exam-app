import { recordAudit, type Actor } from './auditLog.ts';
import { sql } from './db.ts';
import { HttpError, notFound } from './http.ts';
import type * as Api from '../../../shared/apiTypes.js';

// 受験中の連絡: short messages to everyone taking an exam (a correction, what
// to do in an outage). The answering pages fetch them every half minute
// (GET /api/student/exams/:examId/live).

type ExamNotice = Api.ExamNotice<Date>;

const MAX_NOTICES = 20;

/** The newest first. */
export function examNotices(examId: string): Promise<ExamNotice[]> {
  return sql<ExamNotice[]>`
    SELECT id, body, "createdAt" FROM exam_notices WHERE "examId" = ${examId} ORDER BY "createdAt" DESC, id`;
}

export async function addExamNotice(actor: Actor, examId: string, body: string): Promise<void> {
  await sql.begin(async (tx) => {
    const [exam] = await tx<{ mode: string }[]>`SELECT mode FROM exams WHERE id = ${examId} FOR UPDATE`;
    if (exam?.mode !== 'EXAM') throw notFound('試験が見つかりません。');
    const [{ count }] = await tx<{ count: number }[]>`
      SELECT count(*)::int AS count FROM exam_notices WHERE "examId" = ${examId}`;
    if (count >= MAX_NOTICES) {
      throw new HttpError(409, `連絡は${MAX_NOTICES}件までです。古い連絡を削除してください。`);
    }
    await tx`INSERT INTO exam_notices ("examId", body, "createdById") VALUES (${examId}, ${body}, ${actor.id})`;
    await recordAudit(tx, actor, { action: 'EXAM_NOTICE', examId, detail: `送信：${body}` });
  });
}

export async function deleteExamNotice(actor: Actor, examId: string, noticeId: string): Promise<void> {
  await sql.begin(async (tx) => {
    const [gone] = await tx<{ body: string }[]>`
      DELETE FROM exam_notices WHERE id = ${noticeId} AND "examId" = ${examId} RETURNING body`;
    if (!gone) throw notFound('連絡が見つかりません。');
    await recordAudit(tx, actor, { action: 'EXAM_NOTICE', examId, detail: `取り消し：${gone.body}` });
  });
}
