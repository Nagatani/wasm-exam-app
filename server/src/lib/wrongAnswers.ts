import { sql } from './db.ts';
import type { WrongAnswer } from './dbTypes.ts';
import { HttpError, notFound } from './http.ts';
import { codeField } from './judgeLimits.ts';
import { z } from './schema.ts';

// 誤答例 (wrong_answers): programs with a typical mistake (`>` for `>=`) that
// the test cases are meant to catch. The teacher's browser runs them with the
// solution's 検証 (src/lib/weakTests.ts); for teachers only, like a solution.

export const MAX_WRONG_ANSWERS = 5;

export const wrongAnswerField = z.object({
  note: z.string().trim().max(200, '誤答例の説明は200文字以内で入力してください。').default(''),
  code: codeField.refine((code) => code.trim() !== '', { message: '誤答例のコードを入力してください。' }),
});

export const wrongAnswersSchema = z.object({
  wrongAnswers: z.array(wrongAnswerField).max(MAX_WRONG_ANSWERS, `誤答例は${MAX_WRONG_ANSWERS}件までです。`),
  // The list as the page loaded it.
  expected: z.array(z.object({ note: z.string(), code: z.string() })).optional(),
});

/** Puts the list in place of the saved one. */
export async function replaceWrongAnswers(taskId: string, input: z.infer<typeof wrongAnswersSchema>): Promise<WrongAnswer[]> {
  return sql.begin(async (tx) => {
    const [task] = await tx`SELECT 1 FROM tasks WHERE id = ${taskId} FOR UPDATE`;
    if (!task) throw notFound('問題が見つかりません。');
    const current = await tx<WrongAnswer[]>`SELECT * FROM wrong_answers WHERE "taskId" = ${taskId} ORDER BY "order", id`;
    const text = (list: readonly { note: string; code: string }[]) => JSON.stringify(list.map(({ note, code }) => [note, code]));
    if (input.expected && text(input.expected) !== text(current) && text(input.wrongAnswers) !== text(current)) {
      throw new HttpError(409, '別の画面で誤答例が変更されています。ページを再読み込みして、変更をやり直してください。');
    }
    await tx`DELETE FROM wrong_answers WHERE "taskId" = ${taskId}`;
    if (input.wrongAnswers.length === 0) return [];
    const saved = await tx<WrongAnswer[]>`
      INSERT INTO wrong_answers ${tx(input.wrongAnswers.map((w, order) => ({ ...w, order, taskId })))} RETURNING *`;
    return [...saved].sort((a, b) => a.order - b.order);
  });
}
