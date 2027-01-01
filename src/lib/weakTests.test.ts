import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findWeakTests, type WeakTestsTask } from './weakTests.ts';

const task = (patch: Partial<WeakTestsTask> = {}): WeakTestsTask => ({
  points: 10,
  allowPartialCredit: true,
  comparisonMode: 'EXACT',
  floatTolerance: 1e-6,
  starterCode: '0',
  testCases: [
    { id: 'a', input: '1', expectedOutput: '0', isSample: true, files: [], expectedFiles: [] },
    { id: 'b', input: '2', expectedOutput: '5', isSample: false, files: [], expectedFiles: [] },
  ],
  wrongAnswers: [],
  ...patch,
});

// A "program" is its output for every input; `ce` doesn't compile.
const run = async (code: string) => ({
  compileFailed: code === 'ce',
  outcomes: ['a', 'b'].map((testCaseId, i) => ({ testCaseId, stage: 'success' as const, stdout: code.split('/')[i] ?? code })),
});

describe('findWeakTests', () => {
  it('reports what the untouched starter gets', async () => {
    assert.deepEqual(await findWeakTests(task(), run), [
      { ok: false, message: '初期コードのままで、テストケース 2 件のうち 1 件が正解になります（5 / 10 点）。' },
    ]);
    const [allOrNothing] = await findWeakTests(task({ allowPartialCredit: false }), run);
    assert.match(allOrNothing!.message, /1 件が正解になります。$/);
    assert.deepEqual(await findWeakTests(task({ starterCode: 'x' }), run), []);
    assert.deepEqual(await findWeakTests(task({ starterCode: null }), run), []);
  });

  it('wants every wrong answer to fail somewhere', async () => {
    const findings = await findWeakTests(
      task({
        starterCode: null,
        wrongAnswers: [{ note: '> と >=', code: '0/5' }, { note: '', code: '0/4' }, { note: '', code: 'ce' }],
      }),
      run,
    );
    assert.deepEqual(findings.map((f) => f.ok), [false, true, false]);
    assert.match(findings[0]!.message, /誤答例 1「> と >=」が、すべての/);
    assert.match(findings[1]!.message, /誤答例 2は、1 件/);
    assert.match(findings[2]!.message, /コンパイルできない/);
  });
});
