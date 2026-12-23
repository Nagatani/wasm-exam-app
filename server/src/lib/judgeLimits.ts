// Keeping what the server accepts within what the judge accepts
// (judge/runner/shared/limits.js): an oversized request would be refused on
// every retry and leave the attempt 採点中 forever.
import { MAX_CODE_BYTES, MAX_TASK_INPUT_BYTES } from '../../../judge/runner/shared/limits.js';
import { outputBytes } from '../../../judge/runner/shared/output.js';
import type { Db } from './db.ts';
import { HttpError } from './http.ts';
import { z } from './schema.ts';

/** A program's source code: limited in UTF-8 bytes, like the judge does. */
export const codeField = z.string().refine((code) => outputBytes(code) <= MAX_CODE_BYTES, {
  message: `コードが大きすぎます（${MAX_CODE_BYTES / 1000}KB まで。日本語は1文字あたり約3バイトです）。`,
});

// Around each input in the request: its id, the two limits and the JSON keys.
const PER_TEST_BYTES = 150;

/** What these test inputs take in a judge request. */
export function testInputBytes(inputs: readonly string[]): number {
  return inputs.reduce((sum, input) => sum + outputBytes(JSON.stringify(input)) + PER_TEST_BYTES, 0);
}

export const TASK_INPUT_LIMIT_TEXT = `1問のテストケースの入力は、合計 ${MAX_TASK_INPUT_BYTES / 1_000_000}MB まで`;

/**
 * Refuses (400) a change that takes a task's test inputs past the limit.
 * `added` are the new inputs; `replacedId` is the test case one of them
 * replaces. A task already over it may still be made smaller.
 */
export async function assertTaskInputsFit(
  db: Db,
  taskId: string,
  added: readonly string[],
  replacedId?: string,
): Promise<void> {
  const rows = await db<{ id: string; input: string }[]>`
    SELECT id, input FROM test_cases WHERE "taskId" = ${taskId}`;
  const total = testInputBytes([...rows.filter((r) => r.id !== replacedId).map((r) => r.input), ...added]);
  if (total > MAX_TASK_INPUT_BYTES && total > testInputBytes(rows.map((r) => r.input))) {
    throw new HttpError(400, `テストケースの入力が大きすぎて採点できません（${TASK_INPUT_LIMIT_TEXT}）。`);
  }
}
