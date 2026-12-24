import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { prepareJs } from './jsRunner.ts';
import { runJsProgram } from '../../judge/runner/shared/jsHarness.js';
import { parseCompileErrors } from '../lib/compileErrors.ts';

describe('prepareJs', () => {
  it('passes valid JavaScript through unchanged', () => {
    const src = 'const a = 1;\nprint(a);\n';
    assert.deepEqual(prepareJs(src, 'JS'), { ok: true, js: src, error: '' });
  });

  it('a JS syntax error carries (line:col) so the editor can mark it', () => {
    const res = prepareJs('const x = 1;\nx +* 2;\n', 'JS');
    assert.equal(res.ok, false);
    assert.match(res.error.split('\n')[0], /^SyntaxError: .*\(2:\d+\)$/);
    const [marker] = parseCompileErrors('JS', res.error);
    assert.equal(marker.line, 2);
    assert.equal(marker.severity, 'error');
  });

  it('a syntax error shows the line with a caret under the column', () => {
    const res = prepareJs('const n = 1;\nif (n > 1 {\n  print(n);\n}\n', 'JS');
    assert.equal(
      res.error,
      "SyntaxError: Unexpected token '{' (2:11)\n2 | if (n > 1 {\n  |           ^",
    );
    assert.equal(parseCompileErrors('JS', res.error)[0].column, 11);
    // TS: sucrase's own message and position; a full-width character keeps
    // the caret aligned (a full-width space under it).
    const ts = prepareJs('const n: number = 1；\n', 'TS');
    assert.equal(ts.ok, false);
    const [head, line, caret] = ts.error.split('\n');
    assert.match(head, /^SyntaxError: .*\(1:\d+\)$/);
    assert.equal(line, '1 | const n: number = 1；');
    assert.equal(caret, `  | ${' '.repeat(19)}^`);
  });

  it('keeps V8 as the authority: rejected even where sucrase is lenient, just without a position', () => {
    const res = prepareJs('await foo();\n', 'JS');
    assert.equal(res.ok, false);
    assert.doesNotMatch(res.error, /\(\d+:\d+\)/);
  });

  it('TS: what sucrase lets through but no engine runs is a syntax error, not a runtime one', () => {
    for (const source of ['let a: number = 1;\nlet a: number = 2;', 'const x: number;', 'await 1;']) {
      const r = prepareJs(source, 'TS');
      assert.equal(r.ok, false, source);
      assert.match(r.error, /^SyntaxError: /);
    }
    assert.equal(prepareJs('import type { X } from "x";\nlet a = 1 as number;', 'TS').ok, true);
  });

  it('TS: type-strips, and a syntax error already has its position', () => {
    assert.ok(prepareJs('const n: number = 1;\n', 'TS').js.includes('const n = 1'));
    const bad = prepareJs('const n: number = ;\n', 'TS');
    assert.equal(bad.ok, false);
    assert.equal(parseCompileErrors('TS', bad.error)[0].line, 1);
  });
});

describe('runJsProgram errors', () => {
  it('names the error and the program\'s own frames with the student\'s line numbers', () => {
    const r = runJsProgram('const n = Number(readline());\nconst m = n * 2;\nprint(nn);\n', '3\n');
    assert.equal(r.ok, false);
    assert.equal(r.stderr, 'ReferenceError: nn is not defined\n    at main.js:3:7');
  });

  it('TS frames carry the line only (sucrase keeps lines, not columns)', () => {
    const r = runJsProgram('function f(x) {\n  return x * y;\n}\nprint(f(1));\n', '', 'TS');
    assert.equal(r.stderr, 'ReferenceError: y is not defined\n    at f (main.ts:2)\n    at main.ts:4');
  });

  it('collapses a runaway recursion and reports a thrown non-Error', () => {
    const deep = runJsProgram('function g(n) {\n  return g(n + 1);\n}\ng(0);\n', '');
    const lines = deep.stderr.split('\n');
    assert.equal(lines[0], 'RangeError: Maximum call stack size exceeded');
    assert.ok(lines.length <= 10);
    assert.match(deep.stderr, /同じ呼び出しが さらに \d+ 回続きます/);
    assert.equal(runJsProgram('throw "boom";', '').stderr, 'Uncaught boom');
  });
});

describe('runJsProgram: endless output', () => {
  it('keeps enough to be over the output limit, and no more', () => {
    const { ok, stdout } = runJsProgram('for (let i = 0; i < 300000; i++) print("0123456789");', '');
    assert.equal(ok, true);
    assert.ok(stdout.length >= 1_000_000 && stdout.length < 1_000_100, String(stdout.length));
  });
});
