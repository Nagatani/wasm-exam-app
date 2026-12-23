import { recordAudit, type Actor } from './auditLog.ts';
import type { Db } from './db.ts';
import { sql } from './db.ts';

/**
 * Hands exams over to another teacher: `toUserId` becomes their creator (and
 * is dropped as a co-editor), each previous creator stays on as a co-editor
 * when `keepAsEditor`. Exams already theirs are left alone. Returns how many
 * changed hands.
 */
export async function transferExams(
  db: typeof sql,
  actor: Actor,
  input: { examIds: string[]; toUserId: string; keepAsEditor: boolean },
): Promise<number> {
  if (input.examIds.length === 0) return 0;
  return db.begin(async (tx) => {
    const exams = await tx<{ id: string; createdById: string; creator: string }[]>`
      SELECT e.id, e."createdById", u."studentNumber" || ' ' || u."displayName" AS creator
      FROM exams e JOIN users u ON u.id = e."createdById"
      WHERE e.id IN ${tx(input.examIds)} AND e."createdById" <> ${input.toUserId}
      FOR UPDATE OF e`;
    if (exams.length === 0) return 0;
    const ids = exams.map((e) => e.id);
    await tx`UPDATE exams SET "createdById" = ${input.toUserId} WHERE id IN ${tx(ids)}`;
    await tx`DELETE FROM exam_editors WHERE "userId" = ${input.toUserId} AND "examId" IN ${tx(ids)}`;
    if (input.keepAsEditor) {
      await tx`
        INSERT INTO exam_editors ${tx(exams.map((e) => ({ examId: e.id, userId: e.createdById })))}
        ON CONFLICT DO NOTHING`;
    }
    for (const exam of exams) {
      await recordAudit(tx, actor, {
        action: 'EXAM_CREATOR',
        examId: exam.id,
        userId: input.toUserId,
        detail: `変更前: ${exam.creator}`,
      });
    }
    return exams.length;
  });
}

/** The exams and practice sets a teacher created. */
export async function examIdsCreatedBy(userId: string, db: Db = sql): Promise<string[]> {
  return (await db<{ id: string }[]>`SELECT id FROM exams WHERE "createdById" = ${userId}`).map((r) => r.id);
}
