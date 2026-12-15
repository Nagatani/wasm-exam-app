import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ApiError } from '../api/client.ts';
import { SolutionCompileError, verifyInputsWith, type SolutionRunners, type SolutionRunResult } from './verifyInputs.ts';

// Runners that record how they were called and answer with `result`.
function runners(result: SolutionRunResult | Error) {
  const calls: { judge: unknown[][]; browser: unknown[][] } = { judge: [], browser: [] };
  const answer = async () => {
    if (result instanceof Error) throw result;
    return result;
  };
  const r: SolutionRunners = {
    checkOnJudge: (...args) => {
      calls.judge.push(args);
      return answer();
    },
    runInBrowser: (...args) => {
      calls.browser.push(args);
      return answer();
    },
  };
  return { r, calls };
}

const ok = (testCaseId: string, stdout: string) => ({ testCaseId, stage: 'success', stdout });

describe('verifyInputsWith', () => {
  it('no inputs → nothing to run', async () => {
    const { r, calls } = runners(new Error('must not run'));
    assert.deepEqual(await verifyInputsWith(r, { taskId: 't', language: 'PYTHON' }, 'x', []), {
      verified: [],
      excludedCount: 0,
      failures: [],
      unverifiedJava: false,
    });
    assert.equal(calls.browser.length + calls.judge.length, 0);
  });

  it('browser languages: the solution’s stdout becomes the expected output; failed inputs are excluded', async () => {
    const { r, calls } = runners({
      compileFailed: false,
      compileStderr: '',
      outcomes: [
        ok('0', '3\n'),
        { testCaseId: '1', stage: 'runtime_error', stdout: '', stderr: 'ValueError' },
        ok('2', '7\n'),
      ],
    });
    const result = await verifyInputsWith(r, { taskId: 't', language: 'PYTHON' }, 'code', ['1 2', 'x', '3 4']);
    assert.deepEqual(result, {
      verified: [
        { input: '1 2', expectedOutput: '3\n' },
        { input: '3 4', expectedOutput: '7\n' },
      ],
      excludedCount: 1,
      failures: [{ input: 'x', stage: 'runtime_error', stderr: 'ValueError' }],
      unverifiedJava: false,
    });
    assert.deepEqual(calls.browser[0], [
      'PYTHON',
      'code',
      [
        { id: '0', input: '1 2' },
        { id: '1', input: 'x' },
        { id: '2', input: '3 4' },
      ],
    ]);
    assert.equal(calls.judge.length, 0);
  });

  it('an input with no outcome at all (TLE stopped the run) is excluded too', async () => {
    const { r } = runners({ compileFailed: false, compileStderr: '', outcomes: [ok('0', '1')] });
    const result = await verifyInputsWith(r, { taskId: 't', language: 'C' }, 'c', ['a', 'b']);
    assert.equal(result.excludedCount, 1);
    assert.deepEqual(result.verified, [{ input: 'a', expectedOutput: '1' }]);
    assert.deepEqual(result.failures, [{ input: 'b', stage: 'missing', stderr: '' }]);
  });

  it('a compile failure throws SolutionCompileError with the compiler output', async () => {
    const { r } = runners({ compileFailed: true, compileStderr: 'main.c:1: error', outcomes: [] });
    await assert.rejects(verifyInputsWith(r, { taskId: 't', language: 'C' }, 'c', ['1']), (err: unknown) => {
      assert.ok(err instanceof SolutionCompileError);
      assert.equal(err.stderr, 'main.c:1: error');
      assert.match(err.message, /main\.c:1: error/);
      return true;
    });
  });

  it('Java runs on the judge with the task id and the raw inputs', async () => {
    const { r, calls } = runners({ compileFailed: false, compileStderr: '', outcomes: [ok('0', '5')] });
    const result = await verifyInputsWith(r, { taskId: 'task-9', language: 'JAVA' }, 'void main(){}', ['2 3']);
    assert.deepEqual(calls.judge[0], ['task-9', 'void main(){}', ['2 3']]);
    assert.deepEqual(result.verified, [{ input: '2 3', expectedOutput: '5' }]);
    assert.equal(calls.browser.length, 0);
  });

  it('Java with the judge unavailable: every input kept with an empty expected output, and the reason', async () => {
    const { r } = runners(new ApiError('judge が未設定です。', 503));
    assert.deepEqual(await verifyInputsWith(r, { taskId: 't', language: 'JAVA' }, 'x', ['1', '2']), {
      verified: [
        { input: '1', expectedOutput: '' },
        { input: '2', expectedOutput: '' },
      ],
      excludedCount: 0,
      failures: [],
      unverifiedJava: true,
      unverifiedReason: 'judge が未設定です。',
    });
    // A non-API failure gives no reason text.
    const { r: r2 } = runners(new TypeError('boom'));
    const second = await verifyInputsWith(r2, { taskId: 't', language: 'JAVA' }, 'x', ['1']);
    assert.equal(second.unverifiedJava, true);
    assert.equal(second.unverifiedReason, undefined);
  });
});
