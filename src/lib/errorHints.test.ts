import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { explainErrorMessage } from './errorHints.ts';

const first = (language: Parameters<typeof explainErrorMessage>[0], msg: string) =>
  explainErrorMessage(language, msg)[0] ?? null;

describe('explainErrorMessage', () => {
  it('returns nothing for empty or unrecognised messages', () => {
    assert.deepEqual(explainErrorMessage('C', ''), []);
    assert.deepEqual(explainErrorMessage('C', 'main.c:1:1: error: something exotic'), []);
  });

  it('C (clang)', () => {
    assert.match(first('C', "main.c:5:3: error: expected ';' after expression")!, /セミコロン/);
    assert.match(first('C', "main.c:4:5: error: use of undeclared identifier 'sum'")!, /「sum」が宣言されていません/);
    assert.match(
      first('C', "main.c:3:5: error: call to undeclared function 'printf'; ISO C99 and later do not support implicit function declarations")!,
      /#include <stdio\.h>/,
    );
    assert.match(
      first('C', 'main.c:2:14: error: non-ASCII characters are not allowed outside of literals and identifiers')!,
      /全角文字/,
    );
    // Real clang-16 output for `int x = 1；`.
    assert.match(
      first(
        'C',
        "main.c:1:26: warning: treating Unicode character <U+FF1B> as an identifier character rather than as ';' symbol [-Wunicode-homoglyph]\nmain.c:1:26: error: invalid suffix '；' on integer constant",
      )!,
      /全角文字/,
    );
    assert.match(
      first('C', "main.c:1:17: error: call to undeclared library function 'printf' with type 'int (const char *, ...)'")!,
      /関数「printf」.*#include <stdio\.h>/,
    );
    assert.match(first('C', 'wasm-ld: error: undefined symbol: main')!, /main 関数が見つかりません/);
    assert.match(
      first('C', "main.c:4:18: warning: format specifies type 'int' but the argument has type 'double' [-Wformat]")!,
      /書式指定.*double/,
    );
  });

  it('Java (javac)', () => {
    assert.match(first('JAVA', "Main.java:3: error: ';' expected")!, /セミコロン/);
    assert.match(first('JAVA', "Main.java:3: error: illegal character: '\\uff1b'")!, /全角文字/);
    assert.match(first('JAVA', 'Main.java:4: error: cannot find symbol')!, /String と string/);
    assert.deepEqual(
      explainErrorMessage('JAVA', 'Main.java:1: error: cannot find symbol\n  symbol:   class string\n  location: class Main').length,
      2,
    );
    assert.match(explainErrorMessage('JAVA', '  symbol:   class string')[0], /「string」（クラス）/);
    assert.match(first('JAVA', 'Main.java:9: error: reached end of file while parsing')!, /} が足りません/);
    assert.match(
      first('JAVA', 'Main.java:5: error: incompatible types: possible lossy conversion from double to int')!,
      /double の値を int/,
    );
  });

  it('Python', () => {
    assert.match(first('PYTHON', "SyntaxError: invalid character '；' (U+FF1B)")!, /全角文字/);
    assert.match(first('PYTHON', 'SyntaxError: invalid non-printable character U+3000')!, /全角文字/);
    assert.match(first('PYTHON', 'IndentationError: expected an indented block after \'if\' statement on line 2')!, /インデント/);
    assert.match(first('PYTHON', "SyntaxError: expected ':'")!, /コロン/);
    assert.match(first('PYTHON', "SyntaxError: '(' was never closed")!, /「\(」が閉じられていません/);
    assert.match(first('PYTHON', "NameError: name 'pritn' is not defined")!, /「pritn」が定義されていません/);
    assert.match(first('PYTHON', 'TypeError: can only concatenate str (not "int") to str')!, /int\(\)/);
    assert.match(
      first('PYTHON', "ValueError: invalid literal for int() with base 10: '3 5'")!,
      /「3 5」を整数に変換できません.*split\(\)/,
    );
    assert.match(first('PYTHON', 'EOFError: EOF when reading a line')!, /入力が足りない/);
  });

  it('JavaScript / TypeScript', () => {
    assert.match(first('JS', 'Invalid or unexpected token (1:12)')!, /全角文字/);
    assert.match(first('JS', 'SyntaxError: Unexpected end of input')!, /括弧の対応/);
    assert.match(first('JS', 'TypeError: require is not a function')!, /fs\.readFileSync/);
    assert.match(first('TS', "Error: ENOENT: no such file or directory, open 'x.txt'")!, /「x\.txt」/);
    assert.match(first('TS', 'Unexpected token, expected "," (1:21)')!, /記号が足りないか余分/);
    assert.match(first('JS', 'ReferenceError: pirnt is not defined\n    at eval')!, /「pirnt」が定義されていません/);
    assert.match(first('JS', "TypeError: Cannot read properties of undefined (reading 'split')")!, /undefined/);
  });

  it('one hint per line, de-duplicated, capped (default 3)', () => {
    const msg = [
      "main.c:2:3: error: expected ';' after expression",
      "main.c:3:3: error: expected ';' after expression",
      "main.c:4:3: error: use of undeclared identifier 'a'",
      "main.c:5:3: error: use of undeclared identifier 'b'",
      "main.c:6:3: error: expected ')'",
      'main.c:7:3: error: expected expression',
    ].join('\n');
    const hints = explainErrorMessage('C', msg);
    assert.equal(hints.length, 3);
    assert.match(hints[0], /セミコロン/);
    assert.match(hints[1], /「a」/);
    assert.match(hints[2], /「b」/);
  });
});
