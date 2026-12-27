import { z } from './schema.ts';
import { sql } from './db.ts';
import { HttpError } from './http.ts';

// Bounded numeric fields shared by the authoring schemas: without a maximum a
// value past PostgreSQL's int4 range is a 500 (a database range error) instead of
// a 400.
export const orderField = z.number().int().min(0).max(100_000);
export const pointsField = z
  .number()
  .int()
  .min(0, '配点は0以上で入力してください。')
  .max(10_000, '配点は10000以下で入力してください。');

// An exam's limits, for the settings and for an imported file.
export const timeLimitField = z
  .number()
  .int()
  .positive('制限時間は1分以上で入力してください。')
  .max(10_080, '制限時間は10080分（7日）以下で入力してください。');
export const maxAttemptsField = z
  .number()
  .int()
  .positive('受験可能回数は1以上で入力してください。')
  .max(100, '受験可能回数は100以下で入力してください。');

// 開始の合言葉 (lib/startCode.ts).
export const startCodeField = z.string().trim().min(1).max(50, '合言葉は50文字以内で入力してください。');

// A courseId from a request must name an existing course (else the write
// fails on the foreign key with a 500).
export async function assertCourseExists(courseId: string | null | undefined): Promise<void> {
  if (courseId == null) return;
  const [course] = await sql`SELECT 1 FROM courses WHERE id = ${courseId}`;
  if (!course) throw new HttpError(400, '指定したクラスが見つかりません。');
}
