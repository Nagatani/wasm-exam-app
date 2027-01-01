// Keeping what the server accepts within what the judge accepts
// (judge/runner/shared/limits.js): an oversized request would be refused on
// every retry and leave the attempt 採点中 forever.
import { MAX_CODE_BYTES, MAX_TASK_INPUT_BYTES } from '../../../judge/runner/shared/limits.js';
import { outputBytes } from '../../../judge/runner/shared/output.js';
import type { Db } from './db.ts';
import { HttpError } from './http.ts';
import { z } from './schema.ts';
import type { TestCase } from './dbTypes.ts';

/** A program's source code: limited in UTF-8 bytes, like the judge does. */
export const codeField = z.string().refine((code) => outputBytes(code) <= MAX_CODE_BYTES, {
  message: `コードが大きすぎます（${MAX_CODE_BYTES / 1000}KB まで。日本語は1文字あたり約3バイトです）。`,
});

// Around each input in the request: its id, the two limits and the JSON keys.
const PER_TEST_BYTES = 150;

type TestInput = Pick<TestCase, 'input' | 'files' | 'expectedFiles'>;

/** What these test cases' inputs (with their files) take in a judge request. */
export function testInputBytes(testCases: readonly TestInput[]): number {
  // The expected files go as names only.
  const sent = (tc: TestInput) => [tc.input, tc.files, tc.expectedFiles.map((f) => f.name)];
  return testCases.reduce((sum, tc) => sum + outputBytes(JSON.stringify(sent(tc))) + PER_TEST_BYTES, 0);
}

export const TASK_INPUT_LIMIT_TEXT = `1問のテストケースの入力（入力ファイルを含む）は、合計 ${MAX_TASK_INPUT_BYTES / 1_000_000}MB まで`;

/**
 * Refuses (400) a change that takes a task's test inputs past the limit.
 * `added` are the new test cases; `replacedId` is the one that one of them
 * replaces. A task already over it may still be made smaller.
 */
export async function assertTaskInputsFit(
  db: Db,
  taskId: string,
  added: readonly TestInput[],
  replacedId?: string,
): Promise<void> {
  const rows = await db<(TestInput & { id: string })[]>`
    SELECT id, input, files, "expectedFiles" FROM test_cases WHERE "taskId" = ${taskId}`;
  const total = testInputBytes([...rows.filter((r) => r.id !== replacedId), ...added]);
  if (total > MAX_TASK_INPUT_BYTES && total > testInputBytes(rows)) {
    throw new HttpError(400, `テストケースの入力が大きすぎて採点できません（${TASK_INPUT_LIMIT_TEXT}）。`);
  }
}
