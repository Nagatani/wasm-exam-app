import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  describeProblemForRepair,
  diagnoseVerification,
  repairImproved,
  repairNote,
  repairProgressText,
  type SolutionProblem,
} from './solutionDiagnosis.ts';
import type { FailedInput, InputVerification } from './verifyInputs.ts';

function run(outputs: Array<[string, string]>, failures: FailedInput[] = []): InputVerification {
  return {
    verified: outputs.map(([input, expectedOutput]) => ({ input, expectedOutput })),
    excludedCount: failures.length,
    failures,
    unverifiedJava: false,
  };
}

const re = (input: string, stderr = ''): FailedInput => ({ input, stage: 'runtime_error', stderr });

describe('diagnoseVerification', () => {
  it('a healthy run has no problem', () => {
    assert.equal(diagnoseVerification(run([['1', '1'], ['2', '4'], ['3', '9']])), null);
  });

  it('a few failed inputs are tolerated (the model may write an invalid input)', () => {
    assert.equal(diagnoseVerification(run([['1', '1'], ['2', '4'], ['3', '9']], [re('x')])), null);
  });

  it('half or more failed → runtime, with an example that has stderr', () => {
    const p = diagnoseVerification(run([['1', '1']], [re('a'), re('b', 'ReferenceError: require is not defined')]));
    assert.deepEqual(p, {
      kind: 'runtime',
      failed: 2,
      total: 3,
      example: re('b', 'ReferenceError: require is not defined'),
    });
    const all = diagnoseVerification(run([], [{ input: 'a', stage: 'tle', stderr: '' }]));
    assert.equal(all?.kind, 'runtime');
  });

  it('every output empty → empty', () => {
    assert.deepEqual(diagnoseVerification(run([['1', ''], ['2', '\n']])), { kind: 'empty' });
  });

  it('one output for three different inputs → constant; for two, not yet', () => {
    assert.deepEqual(diagnoseVerification(run([['1', '42\n'], ['2', '42'], ['3', '42']])), {
      kind: 'constant',
      output: '42',
    });
    assert.equal(diagnoseVerification(run([['1', 'YES'], ['2', 'YES']])), null);
    // The same input three times isn't evidence.
    assert.equal(diagnoseVerification(run([['1', '5'], ['1 ', '5'], [' 1', '5']])), null);
  });

  it('a run without real outputs (Java without a judge) and an empty run are never judged', () => {
    assert.equal(diagnoseVerification({ ...run([['1', ''], ['2', '']]), unverifiedJava: true }), null);
    assert.equal(diagnoseVerification(run([])), null);
  });
});

describe('repairImproved', () => {
  const crashing = run([['1', '1']], [re('2'), re('3')]);
  const empty = run([['1', ''], ['2', ''], ['3', '']]);
  const healthy = run([['1', '1'], ['2', '4'], ['3', '9']]);

  it('a less serious problem (or none) is an improvement', () => {
    assert.equal(repairImproved(crashing, empty), true);
    assert.equal(repairImproved(empty, healthy), true);
  });

  it('a worse or equal run is not', () => {
    assert.equal(repairImproved(empty, crashing), false);
    assert.equal(repairImproved(healthy, healthy), false);
    assert.equal(repairImproved(healthy, run([['1', '1']], [re('2')])), false);
    // A re-run without real outputs (the judge went away) proves nothing.
    assert.equal(repairImproved(empty, { ...healthy, unverifiedJava: true }), false);
  });

  it('the same problem with more inputs handled is', () => {
    assert.equal(repairImproved(crashing, run([['1', '1'], ['2', '4']], [re('3'), re('4')])), true);
  });
});

describe('describeProblemForRepair', () => {
  it('compile: the compiler output', () => {
    assert.deepEqual(describeProblemForRepair({ kind: 'compile', stderr: 'error: x' }), {
      heading: 'コンパイルエラー（または構文エラー）',
      detail: 'error: x',
    });
  });

  it('runtime: counts, the stage in Japanese, the input and the stderr', () => {
    const { detail } = describeProblemForRepair({
      kind: 'runtime',
      failed: 3,
      total: 4,
      example: { input: '5 0', stage: 'runtime_error', stderr: 'ZeroDivisionError\n' },
    });
    assert.match(detail, /4個の入力のうち3個/);
    assert.match(detail, /実行時エラー/);
    assert.match(detail, /【入力】\n5 0/);
    assert.match(detail, /【エラー出力】\nZeroDivisionError$/);
    const tle = describeProblemForRepair({ kind: 'runtime', failed: 1, total: 1, example: { input: '1', stage: 'tle', stderr: '' } });
    assert.match(tle.detail, /無限ループ/);
    assert.doesNotMatch(tle.detail, /エラー出力/);
  });

  it('with the language, a JS runner\'s stack frames are left out', () => {
    const { detail } = describeProblemForRepair(
      {
        kind: 'runtime',
        failed: 5,
        total: 5,
        example: {
          input: '3',
          stage: 'runtime_error',
          stderr: 'TypeError: require is not a function\n    at main (eval at runJsProgram (http://localhost:5173/judge/runner/shared/jsHarness.js:41:14), <anonymous>:5:20)',
        },
      },
      'JS',
    );
    assert.match(detail, /【エラー出力】\nTypeError: require is not a function$/);
  });

  it('a long input is cut', () => {
    const { detail } = describeProblemForRepair({
      kind: 'runtime',
      failed: 1,
      total: 1,
      example: { input: '9 '.repeat(2000), stage: 'runtime_error', stderr: '' },
    });
    assert.ok(detail.length < 1000);
    assert.match(detail, /省略/);
  });

  it('constant: lets the model keep a correct solution', () => {
    const { detail } = describeProblemForRepair({ kind: 'constant', output: 'Hello' });
    assert.match(detail, /「Hello」/);
    assert.match(detail, /コードを変えずに/);
  });

  it('every kind has a progress text and a note', () => {
    const kinds: SolutionProblem[] = [
      { kind: 'compile', stderr: '' },
      { kind: 'runtime', failed: 1, total: 1, example: re('1') },
      { kind: 'empty' },
      { kind: 'constant', output: '1' },
    ];
    for (const p of kinds) {
      assert.ok(repairProgressText(p).length > 0);
      assert.match(repairNote(p), /自動修正/);
      assert.ok(describeProblemForRepair(p).detail.length > 0 || p.kind === 'compile');
    }
  });
});
