import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AiTaskDraft } from './aiResponseShapes.ts';
import { generateBestDraft, verifyWithAutoRepair, type CandidateLog, type DraftPipelineDeps } from './draftPipeline.ts';
import { GenerationAbortedError } from './structuredJson.ts';
import { SolutionCompileError, type InputVerification } from './verifyInputs.ts';

// A fake "language": the solution code says what its run does.
//   'sum'      → prints the sum of the input's numbers
//   'empty'    → prints nothing
//   'crash'    → fails on every input
//   'broken'   → doesn't compile
function fakeRun(code: string, inputs: string[]): InputVerification {
  if (code === 'broken') throw new SolutionCompileError('SyntaxError');
  if (code === 'crash') {
    const failures = inputs.map((input) => ({ input, stage: 'runtime_error', stderr: 'Boom' }));
    return { verified: [], excludedCount: failures.length, failures, unverifiedJava: false };
  }
  const out = (input: string) =>
    code === 'empty' ? '' : `${input.split(/\s+/).filter(Boolean).reduce((a, b) => a + Number(b), 0)}\n`;
  return {
    verified: inputs.map((input) => ({ input, expectedOutput: out(input) })),
    excludedCount: 0,
    failures: [],
    unverifiedJava: false,
  };
}

function draft(solutionCode: string): AiTaskDraft {
  return {
    statementMarkdown: '整数の和を出力してください。',
    starterCode: '# ここに書く\n',
    solutionCode,
    testCaseInputs: ['1 2', '3 4', '10 20'],
  };
}

function harness(repairTo: string | Error = 'sum') {
  const calls = { verify: [] as string[], repair: [] as string[], candidates: [] as CandidateLog[] };
  const deps: DraftPipelineDeps = {
    language: 'PYTHON',
    verify: async (code, inputs) => {
      calls.verify.push(code);
      return fakeRun(code, inputs);
    },
    repair: async ({ brokenSolutionCode, problem }) => {
      calls.repair.push(`${brokenSolutionCode}:${problem.kind}`);
      if (repairTo instanceof Error) throw repairTo;
      return repairTo;
    },
    onCandidate: (log) => calls.candidates.push(log),
  };
  return { deps, calls };
}

const signal = () => new AbortController().signal;

describe('verifyWithAutoRepair', () => {
  it('a healthy solution is verified once, no repair', async () => {
    const { deps, calls } = harness();
    const result = await verifyWithAutoRepair(deps, 'sum', 's', ['1 2'], signal());
    assert.equal(result.solutionCode, 'sum');
    assert.equal(result.autoRepairNote, undefined);
    assert.deepEqual(calls.repair, []);
  });

  it('a compile error is repaired and the fix is taken', async () => {
    const { deps, calls } = harness('sum');
    const result = await verifyWithAutoRepair(deps, 'broken', 's', ['1 2'], signal());
    assert.equal(result.solutionCode, 'sum');
    assert.match(result.autoRepairNote ?? '', /コンパイルエラー/);
    assert.deepEqual(calls.repair, ['broken:compile']);
  });

  it('a run that crashes is repaired; a fix that is no better is dropped', async () => {
    const better = harness('sum');
    assert.equal((await verifyWithAutoRepair(better.deps, 'crash', 's', ['1', '2'], signal())).solutionCode, 'sum');
    const worse = harness('crash');
    const kept = await verifyWithAutoRepair(worse.deps, 'empty', 's', ['1', '2'], signal());
    assert.equal(kept.solutionCode, 'empty');
    assert.equal(kept.autoRepairNote, undefined);
    const uncompilable = harness('broken');
    assert.equal((await verifyWithAutoRepair(uncompilable.deps, 'empty', 's', ['1'], signal())).solutionCode, 'empty');
  });

  it('a failing repair falls back to the original run, except after a compile error', async () => {
    const { deps } = harness(new Error('JSON がおかしい'));
    assert.equal((await verifyWithAutoRepair(deps, 'empty', 's', ['1'], signal())).solutionCode, 'empty');
    await assert.rejects(verifyWithAutoRepair(deps, 'broken', 's', ['1'], signal()), /JSON がおかしい/);
  });
});

describe('generateBestDraft', () => {
  it('a good first draft: one generation, boundary inputs added, no candidate count', async () => {
    const { deps, calls } = harness();
    let generated = 0;
    const result = await generateBestDraft(
      deps,
      async () => {
        generated++;
        return { ...draft('sum'), testCaseInputs: ['5', '30', '7'] };
      },
      3,
      signal(),
    );
    assert.equal(generated, 1);
    assert.equal(result.candidateCount, undefined);
    assert.equal(result.verified.length, 3);
    assert.equal(calls.candidates.length, 1);
    assert.equal(calls.candidates[0].acceptable, true);
  });

  it('a draft still bad after its repair is generated again; the best is kept', async () => {
    const { deps, calls } = harness('empty');
    const codes = ['crash', 'sum'];
    const result = await generateBestDraft(deps, async () => draft(codes.shift() ?? 'sum'), 3, signal());
    assert.equal(result.solutionCode, 'sum');
    assert.equal(result.candidateCount, 2);
    assert.deepEqual(
      calls.candidates.map((c) => [c.n, c.repairedFrom, c.repairKept, c.acceptable]),
      [
        [1, 'runtime', true, false],
        [2, undefined, undefined, true],
      ],
    );
    // The report shows what went wrong and the warnings left.
    assert.equal(calls.candidates[0].problemDetail, 'Boom');
    assert.match(calls.candidates[0].warnings?.[0] ?? '', /何も出力しません|出力が/);
    assert.equal(calls.candidates[1].warnings, undefined);
  });

  it('stops after MAX_DRAFT_CANDIDATES and keeps the least bad', async () => {
    const { deps } = harness(new Error('repair failed'));
    const codes = ['crash', 'empty', 'crash'];
    let generated = 0;
    const result = await generateBestDraft(
      deps,
      async () => {
        generated++;
        return draft(codes.shift() ?? 'crash');
      },
      3,
      signal(),
    );
    assert.equal(generated, 3);
    assert.equal(result.solutionCode, 'empty');
    assert.equal(result.candidateCount, 3);
  });

  it('a draft that fails to generate is skipped; when all fail the last error is thrown', async () => {
    const { deps, calls } = harness();
    let n = 0;
    const result = await generateBestDraft(
      deps,
      async () => {
        if (++n === 1) throw new Error('形式が正しくありません');
        return draft('sum');
      },
      3,
      signal(),
    );
    assert.equal(result.candidateCount, 2);
    assert.match(calls.candidates[0].error ?? '', /形式/);
    await assert.rejects(
      generateBestDraft(harness().deps, async () => {
        throw new Error(`fail ${++n}`);
      }, 3, signal()),
      /fail 5/,
    );
  });

  it('an abort after a first draft returns the best so far; before one, it is thrown', async () => {
    const { deps } = harness(new Error('x'));
    const controller = new AbortController();
    let n = 0;
    const result = await generateBestDraft(
      deps,
      async () => {
        if (++n === 1) return draft('empty');
        controller.abort();
        throw new GenerationAbortedError();
      },
      3,
      controller.signal,
    );
    assert.equal(result.solutionCode, 'empty');
    assert.equal(result.candidateCount, 2);
    await assert.rejects(
      generateBestDraft(harness().deps, async () => {
        throw new GenerationAbortedError();
      }, 3, signal()),
      GenerationAbortedError,
    );
  });

  it('a working solution with an unusable starter gets a new starter, not a new draft', async () => {
    const { deps, calls } = harness();
    const rewrites: string[] = [];
    deps.rewriteStarter = async ({ solutionCode }) => {
      rewrites.push(solutionCode);
      return '# 入力を読んで和を出力する\n';
    };
    let generated = 0;
    const result = await generateBestDraft(
      deps,
      async () => {
        generated++;
        return { ...draft('sum'), starterCode: 'sum' };
      },
      3,
      signal(),
    );
    assert.equal(generated, 1);
    assert.deepEqual(rewrites, ['sum']);
    assert.equal(result.starterCode, '# 入力を読んで和を出力する\n');
    assert.equal(calls.candidates[0].starterRewritten, true);
    assert.equal(calls.candidates[0].acceptable, true);
  });

  it('a new starter that is still unusable is dropped; a broken solution gets no new starter', async () => {
    const { deps, calls } = harness(new Error('no repair'));
    let rewrites = 0;
    deps.rewriteStarter = async () => {
      rewrites++;
      return 'sum';
    };
    const codes = ['sum', 'crash'];
    await generateBestDraft(deps, async () => ({ ...draft(codes.shift() ?? 'crash'), starterCode: 'sum' }), 3, signal());
    // Only the working 'sum' draft asked for a starter; its copy was kept out.
    assert.equal(rewrites, 1);
    assert.equal(calls.candidates[0].starterRewritten, undefined);
    assert.equal(calls.candidates[0].acceptable, false);
  });
});
