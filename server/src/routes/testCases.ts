import { z } from '../lib/schema.ts';
import { sql, updateById } from '../lib/db.ts';
import type { TestCase } from '../lib/dbTypes.ts';
import { requireAuth, requireRole } from '../middleware/auth.ts';
import { createRouter } from '../lib/http.ts';
import { assertCanEditTestCase } from '../lib/examAccess.ts';
import { orderField } from '../lib/fields.ts';
import { testCaseText } from '../lib/testCaseText.ts';
import { javaMemoryLimitMb, javaTimeLimitMs } from '../lib/javaLimits.ts';

export const testCasesRouter = createRouter();

testCasesRouter.use(requireAuth, requireRole('TEACHER'));

const testCaseUpdateSchema = z.object({
  input: testCaseText.optional(),
  expectedOutput: testCaseText.optional(),
  isSample: z.boolean().optional(),
  order: orderField.optional(),
  timeLimitMs: javaTimeLimitMs.optional(),
  memoryLimitMb: javaMemoryLimitMb.optional(),
});

testCasesRouter.patch('/:testCaseId', async (req, res) => {
  await assertCanEditTestCase(req.user!, req.params.testCaseId);
  const parsed = testCaseUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid_request' });
    return;
  }

  const testCase = await updateById<TestCase>(sql, 'test_cases', req.params.testCaseId, parsed.data);
  if (!testCase) {
    res.status(404).json({ error: 'テストケースが見つかりません。' });
    return;
  }

  res.json({ testCase });
});

testCasesRouter.delete('/:testCaseId', async (req, res) => {
  await assertCanEditTestCase(req.user!, req.params.testCaseId);
  const deleted = await sql`DELETE FROM test_cases WHERE id = ${req.params.testCaseId}`;
  if (deleted.count === 0) {
    res.status(404).json({ error: 'テストケースが見つかりません。' });
    return;
  }
  res.status(204).end();
});
