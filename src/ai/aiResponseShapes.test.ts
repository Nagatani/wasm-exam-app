import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isAiTaskDraft,
  isEdgeCaseInputsResponse,
  isSolutionCodeResponse,
  isStarterCodeResponse,
} from './aiResponseShapes.ts';

const draft = { statementMarkdown: 's', starterCode: '', solutionCode: 'x', testCaseInputs: ['1', '2'] };

describe('AI response shapes', () => {
  it('a task draft needs every field with the right type', () => {
    assert.equal(isAiTaskDraft(draft), true);
    assert.equal(isAiTaskDraft({ ...draft, testCaseInputs: [] }), true);
    for (const bad of [
      null,
      'text',
      { ...draft, statementMarkdown: undefined },
      { ...draft, solutionCode: 1 },
      { ...draft, testCaseInputs: '1 2' },
      { ...draft, testCaseInputs: ['1', 2] },
    ]) {
      assert.equal(isAiTaskDraft(bad), false, JSON.stringify(bad));
    }
  });

  it('edge-case inputs are an array of strings', () => {
    assert.equal(isEdgeCaseInputsResponse({ inputs: ['', '0'] }), true);
    assert.equal(isEdgeCaseInputsResponse({ inputs: [0] }), false);
    assert.equal(isEdgeCaseInputsResponse({ input: ['x'] }), false);
    assert.equal(isEdgeCaseInputsResponse(null), false);
  });

  it('generated starter / solution code must not be blank', () => {
    assert.equal(isStarterCodeResponse({ starterCode: 'int main(){}' }), true);
    assert.equal(isStarterCodeResponse({ starterCode: '  \n' }), false);
    assert.equal(isStarterCodeResponse({ solutionCode: 'x' }), false);
    assert.equal(isSolutionCodeResponse({ solutionCode: 'print(1)' }), true);
    assert.equal(isSolutionCodeResponse({ solutionCode: '' }), false);
    assert.equal(isSolutionCodeResponse({ solutionCode: 3 }), false);
  });
});
