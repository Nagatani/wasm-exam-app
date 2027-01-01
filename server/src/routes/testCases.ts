import { z } from '../lib/schema.ts';
import { defined, sql, updateById } from '../lib/db.ts';
import { closeTestCaseOrderGaps } from '../lib/taskQueries.ts';
import type { TestCase } from '../lib/dbTypes.ts';
import { requireAuth, requireRole } from '../middleware/auth.ts';
import { assertNoConflict } from '../lib/editConflict.ts';
import { createRouter, notFound, parseRequest } from '../lib/http.ts';
import { auditTaskChange, auditTestCaseCount } from '../lib/changeAudit.ts';
import { assertCanEditTestCase } from '../lib/examAccess.ts';
import { orderField } from '../lib/fields.ts';
import { assertTaskInputsFit } from '../lib/judgeLimits.ts';
import { testCaseText } from '../lib/testCaseText.ts';
import { testCaseFiles } from '../lib/testCaseFiles.ts';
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
  files: testCaseFiles.optional(),
  expectedFiles: testCaseFiles.optional(),
});

const FIELD_LABELS = {
  input: '入力',
  expectedOutput: '期待される出力',
  isSample: 'サンプルの指定',
  timeLimitMs: '時間制限',
  memoryLimitMb: 'メモリ制限',
  files: '入力ファイル',
  expectedFiles: '期待するファイル',
};

testCasesRouter.patch('/:testCaseId', async (req, res) => {
  await assertCanEditTestCase(req.user!, req.params.testCaseId);
  const input = parseRequest(testCaseUpdateSchema, req.body);
  if (input.input !== undefined || input.files !== undefined || input.expectedFiles !== undefined) {
    const [row] = await sql<TestCase[]>`SELECT * FROM test_cases WHERE id = ${req.params.testCaseId}`;
    if (row) await assertTaskInputsFit(sql, row.taskId, [{ ...row, ...defined(input) }], row.id);
  }

  const testCase = await sql.begin(async (tx) => {
    const [current] = await tx<TestCase[]>`SELECT * FROM test_cases WHERE id = ${req.params.testCaseId} FOR UPDATE`;
    if (current) {
      await assertNoConflict(tx, current, input, req.body.expected, FIELD_LABELS);
    }
    const updated = await updateById<TestCase>(tx, 'test_cases', req.params.testCaseId, {
      ...input,
      updatedById: req.user!.id,
    });
    if (current && updated) {
      const changed = (Object.keys(FIELD_LABELS) as (keyof typeof FIELD_LABELS)[]).filter(
        (k) => JSON.stringify(current[k]) !== JSON.stringify(updated[k]),
      );
      await auditTaskChange(
        tx,
        req.user!,
        updated.taskId,
        changed.length > 0 ? [`テストケース ${updated.order + 1} の${changed.map((k) => FIELD_LABELS[k]).join('・')}`] : [],
      );
    }
    return updated;
  });
  if (!testCase) {
    res.status(404).json({ error: 'テストケースが見つかりません。' });
    return;
  }

  res.json({ testCase });
});

testCasesRouter.delete('/:testCaseId', async (req, res) => {
  await assertCanEditTestCase(req.user!, req.params.testCaseId);
  await sql.begin(async (tx) => {
    const [row] = await tx<{ taskId: string }[]>`SELECT "taskId" FROM test_cases WHERE id = ${req.params.testCaseId} FOR UPDATE`;
    if (!row) throw notFound('テストケースが見つかりません。');
    await auditTestCaseCount(tx, req.user!, row.taskId, '削除', async () => {
      await tx`DELETE FROM test_cases WHERE id = ${req.params.testCaseId}`;
      await closeTestCaseOrderGaps(tx, row.taskId);
    });
  });
  res.status(204).end();
});
