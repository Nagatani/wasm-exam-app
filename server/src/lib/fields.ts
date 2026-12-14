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

// A courseId from a request must name an existing course (else the write
// fails on the foreign key with a 500).
export async function assertCourseExists(courseId: string | null | undefined): Promise<void> {
  if (!courseId) return;
  const [course] = await sql`SELECT 1 FROM courses WHERE id = ${courseId}`;
  if (!course) throw new HttpError(400, '指定したクラスが見つかりません。');
}
