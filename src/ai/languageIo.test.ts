import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ioEnvironmentNote, ioRulesForCode, usesUnavailableNodeApi } from './languageIo.ts';

test('the JS/TS rules say Node.js APIs are absent and name readline()/print()', () => {
  for (const lang of ['JS', 'TS'] as const) {
    const rules = ioRulesForCode(lang, lang);
    assert.match(rules, /process・require/);
    assert.match(rules, /readline\(\)/);
    assert.match(rules, /print\(n\)/);
  }
});

test('the Java rules point at compact source files, IO.readln() and the Main class name', () => {
  const rules = ioRulesForCode('JAVA', 'Java');
  assert.match(rules, /void main\(\)/);
  assert.match(rules, /IO\.readln\(\)/);
  assert.match(rules, /public class Main/);
});

test('the C rules mention the 4-byte long of wasm32', () => {
  assert.match(ioRulesForCode('C', 'C'), /long long/);
});

test('the environment note carries the rules without the code example', () => {
  const note = ioEnvironmentNote('PYTHON', 'Python');
  assert.match(note, /標準ライブラリだけ/);
  assert.doesNotMatch(note, /n = int\(input\(\)\)/);
});

test('usesUnavailableNodeApi flags Node-only idioms in JS/TS only', () => {
  assert.equal(usesUnavailableNodeApi('JS', "const rl = require('readline');"), true);
  assert.equal(usesUnavailableNodeApi('JS', 'process.stdin.on("data", f);'), true);
  assert.equal(usesUnavailableNodeApi('TS', "import * as fs from 'fs';"), true);
  assert.equal(usesUnavailableNodeApi('TS', "import { x } from './y';"), true);
  assert.equal(usesUnavailableNodeApi('JS', 'const n = Number(readline());\nprint(n);'), false);
  assert.equal(usesUnavailableNodeApi('PYTHON', 'import sys\nsys.stdin.read()'), false);
  assert.equal(usesUnavailableNodeApi('JAVA', 'import java.util.Scanner;'), false);
});
