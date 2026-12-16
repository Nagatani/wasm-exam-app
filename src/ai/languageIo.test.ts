import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ioEnvironmentNote,
  ioRulesForCode,
  nodeIdiomRepairNote,
  redefinedIoFunction,
  usesUnavailableNodeApi,
} from './languageIo.ts';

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

test('the JS/TS rules say not to define readline()/print() again', () => {
  for (const language of ['JS', 'TS'] as const) {
    assert.match(ioRulesForCode(language, language), /最初から用意されている。自分で定義したり/);
  }
});

test('redefinedIoFunction finds a JS/TS program defining the harness I/O functions', () => {
  // Both seen in real Qwen3.5 4B drafts.
  assert.equal(redefinedIoFunction('JS', 'function readline() {\n  return "";\n}\nconst n = readline();'), 'readline');
  assert.equal(redefinedIoFunction('JS', "const readline = () => '';"), 'readline');
  assert.equal(redefinedIoFunction('TS', 'let print = (x: number) => console.log(x);'), 'print');
  assert.equal(redefinedIoFunction('JS', 'const read = readline();'), 'read');
  assert.equal(redefinedIoFunction('JS', 'function readLine() {}'), 'readLine');
  // Calls, other names and other languages are fine.
  assert.equal(redefinedIoFunction('JS', 'const n = Number(readline().trim());\nprint(n);'), null);
  assert.equal(redefinedIoFunction('JS', 'const readlineCount = 1;\nfunction printAll(xs) { xs.forEach((x) => print(x)); }'), null);
  assert.equal(redefinedIoFunction('PYTHON', 'def print(x):\n    pass'), null);
});

test('nodeIdiomRepairNote spells the fix out for JS/TS code using Node.js idioms', () => {
  const note = nodeIdiomRepairNote('JS', "const readline = require('readline');\nconst rl = readline.createInterface({ input: process.stdin });");
  assert.ok(note !== null);
  assert.match(note, /組み込み関数/);
  assert.match(note, /const line = readline\(\);/);
  assert.notEqual(nodeIdiomRepairNote('TS', 'function print(x: number) {}'), null);
  assert.equal(nodeIdiomRepairNote('JS', 'const n = Number(readline());\nprint(n);'), null);
  assert.equal(nodeIdiomRepairNote('PYTHON', 'import sys'), null);
});
