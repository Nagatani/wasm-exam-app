import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { draftRank, isAcceptableDraft, isBetterDraft, type DraftCandidate } from './draftSelection.ts';

function draft(outputs: Array<[string, string]>, extra: Partial<DraftCandidate> = {}): DraftCandidate {
  return {
    statementMarkdown: '2つの整数の和を出力してください。',
    starterCode: 'a, b = map(int, input().split())\n',
    solutionCode: 'a, b = map(int, input().split())\nprint(a + b)\n',
    language: 'PYTHON',
    verified: outputs.map(([input, expectedOutput]) => ({ input, expectedOutput })),
    excludedCount: 0,
    failures: [],
    unverifiedJava: false,
    ...extra,
  };
}

const good = draft([['1 2', '3'], ['5 5', '10'], ['0 0', '0']]);
const crash = (input: string) => ({ input, stage: 'runtime_error', stderr: '' });

describe('draftRank / isBetterDraft', () => {
  it('a healthy draft ranks [0, 0, -cases]', () => {
    assert.deepEqual(draftRank(good), [0, 0, -3]);
  });

  it('a solution problem outweighs warnings, warnings outweigh the case count', () => {
    const empty = draft([['1', ''], ['2', ''], ['3', '']]);
    const crashing = draft([['1', '1']], { failures: [crash('2'), crash('3')], excludedCount: 2 });
    const warned = draft([['1 2', '3'], ['5 5', '10'], ['0 0', '0'], ['1 1', '2']], {
      statementMarkdown: 'ねらい: 和を求める',
    });
    const fewer = draft([['1 2', '3']]);
    assert.equal(isBetterDraft(empty, crashing), true);
    assert.equal(isBetterDraft(warned, empty), true);
    assert.equal(isBetterDraft(good, warned), true);
    assert.equal(isBetterDraft(good, fewer), true);
    assert.equal(isBetterDraft(fewer, good), false);
  });

  it('a tie keeps the earlier draft', () => {
    assert.equal(isBetterDraft(good, { ...good }), false);
  });
});

describe('isAcceptableDraft', () => {
  it('healthy, no warnings and at least half the requested cases', () => {
    assert.equal(isAcceptableDraft(good, 5), true);
    assert.equal(isAcceptableDraft(good, 6), true);
    assert.equal(isAcceptableDraft(good, 7), false);
  });

  it('a warning or a solution problem is not acceptable', () => {
    assert.equal(isAcceptableDraft({ ...good, starterCode: good.solutionCode }, 3), false);
    assert.equal(isAcceptableDraft(draft([['1', ''], ['2', '']]), 2), false);
  });

  it('a draft without real outputs (Java without a judge) is taken as is', () => {
    assert.equal(
      isAcceptableDraft(draft([['1', ''], ['2', '']], { language: 'JAVA', unverifiedJava: true }), 5),
      true,
    );
  });
});
