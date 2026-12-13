import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNumberInput } from './numberInput.ts';

test('integers: whole numbers in range only', () => {
  const rule = { integer: true, min: 1, max: 100 };
  assert.equal(parseNumberInput('3', rule), 3);
  assert.equal(parseNumberInput(' 100 ', rule), 100);
  for (const text of ['', ' ', '1.5', '0', '101', '-', 'abc', '1e2', '３']) {
    assert.equal(parseNumberInput(text, rule), null, text);
  }
});

test('decimals: tolerance greater than zero', () => {
  const rule = { min: 0, exclusiveMin: true };
  assert.equal(parseNumberInput('0.001', rule), 0.001);
  assert.equal(parseNumberInput('1e-6', rule), 1e-6);
  assert.equal(parseNumberInput('.5', rule), 0.5);
  for (const text of ['', '0', '-0.1', 'NaN', 'Infinity', '1e999', '0.']) {
    assert.equal(parseNumberInput(text, rule), null, text);
  }
});
