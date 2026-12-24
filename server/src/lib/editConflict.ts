import { conflictingColumns, type Db } from './db.ts';
import { HttpError } from './httpError.ts';

/**
 * Someone else (or another tab) saved these fields after this editor was
 * opened: the later save must not silently undo theirs. The 409 carries what
 * each field holds now and who saved the row last, so the editor can show
 * both versions and let the teacher choose.
 */
export async function assertNoConflict(
  db: Db,
  row: object & { updatedById: string | null },
  values: Record<string, unknown>,
  expected: unknown,
  labels: Record<string, string>,
): Promise<void> {
  const current = { ...row } as Record<string, unknown>;
  const columns = conflictingColumns(current, values, expected);
  if (columns.length === 0) return;
  const names = [...new Set(columns.map((c) => labels[c]).filter(Boolean))];
  const [by] = row.updatedById
    ? await db<{ name: string }[]>`
        SELECT COALESCE(NULLIF("displayName", ''), "studentNumber") AS name FROM users WHERE id = ${row.updatedById}`
    : [];
  throw new HttpError(
    409,
    `開いたあとに、ほかの画面または担当者が先に変更しています${names.length > 0 ? `（${names.join('、')}）` : ''}。` +
      '上書きしないよう、保存しませんでした。',
    {
      conflict: {
        updatedBy: by?.name ?? null,
        fields: columns.map((name) => ({ name, label: labels[name] ?? name, current: current[name] ?? null })),
      },
    },
  );
}
