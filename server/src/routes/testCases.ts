import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireRole } from '../middleware/auth';
import { createRouter } from '../lib/http';
import { assertCanEditTestCase } from '../lib/examAccess';
import { orderField } from '../lib/fields';
import { testCaseText } from '../lib/testCaseText';
import { javaMemoryLimitMb, javaTimeLimitMs } from '../lib/javaLimits';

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

  const existing = await prisma.testCase.findUnique({ where: { id: req.params.testCaseId } });
  if (!existing) {
    res.status(404).json({ error: 'テストケースが見つかりません。' });
    return;
  }

  const testCase = await prisma.testCase.update({
    where: { id: req.params.testCaseId },
    data: parsed.data,
  });

  res.json({ testCase });
});

testCasesRouter.delete('/:testCaseId', async (req, res) => {
  await assertCanEditTestCase(req.user!, req.params.testCaseId);
  const existing = await prisma.testCase.findUnique({ where: { id: req.params.testCaseId } });
  if (!existing) {
    res.status(404).json({ error: 'テストケースが見つかりません。' });
    return;
  }

  await prisma.testCase.delete({ where: { id: req.params.testCaseId } });
  res.status(204).end();
});
