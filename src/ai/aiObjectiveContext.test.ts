import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DRAFT_FROM_OBJECTIVE_ONLY,
  draftUserMessage,
  objectiveDraftRule,
  objectivePromptBlock,
  objectiveReviewPoint,
} from './aiObjectiveContext.ts';

const objective = { unit: '条件分岐', description: ' 境界の値を意識して条件を書ける ' };

describe('aiObjectiveContext', () => {
  it('names the 単元 and the ねらい, trimmed', () => {
    assert.equal(objectivePromptBlock(objective), '【学習のねらい】\n単元: 条件分岐\nねらい: 境界の値を意識して条件を書ける');
    assert.equal(objectivePromptBlock({ unit: ' ', description: 'x' }), '【学習のねらい】\nねらい: x');
  });

  it('adds nothing without a ねらい (none, or an empty description)', () => {
    for (const o of [undefined, null, { unit: '配列', description: '  ' }]) {
      assert.equal(objectivePromptBlock(o), '');
      assert.equal(objectiveDraftRule(o), '');
      assert.equal(objectiveReviewPoint(o, 4), '');
    }
  });

  it('the rules refer to the block by its heading', () => {
    assert.ok(objectiveDraftRule(objective).includes('【学習のねらい】'));
    assert.ok(objectiveReviewPoint(objective, 4).startsWith('\n4. '));
    assert.ok(objectiveReviewPoint(objective, 4).includes('【学習のねらい】'));
  });

  it('the draft message falls back to a ねらい-only request and appends the block', () => {
    assert.equal(draftUserMessage('  ', objective), `${DRAFT_FROM_OBJECTIVE_ONLY}\n\n${objectivePromptBlock(objective)}`);
    assert.equal(draftUserMessage('最大値の問題', objective), `最大値の問題\n\n${objectivePromptBlock(objective)}`);
    assert.equal(draftUserMessage('最大値の問題', undefined), '最大値の問題');
  });
});
