import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { trapMessage, withExitExplanation } from './cExit.ts';

describe('withExitExplanation (cExit)', () => {
  it('names the cause of a trap', () => {
    assert.match(withExitExplanation('', null, 'divide by zero'), /異常終了しました。0 で割り算/);
    assert.match(withExitExplanation('', null, 'memory access out of bounds'), /配列の範囲外/);
    assert.match(withExitExplanation('', null, 'Maximum call stack size exceeded'), /終わらない再帰/);
    assert.match(withExitExplanation('', null, 'unreachable'), /考えられます（unreachable）/);
  });

  it('explains abort() / a failed assert after its own message', () => {
    assert.equal(
      withExitExplanation('Assertion failed: 1==2 (main.c: main: 4)\n', 134),
      'Assertion failed: 1==2 (main.c: main: 4)\nプログラムが途中で強制終了しました（abort() が呼ばれたか、assert の条件が成り立ちませんでした）。',
    );
  });

  it('gives a non-zero exit status its code, after what the program printed', () => {
    assert.equal(
      withExitExplanation('oops\n', 3),
      'oops\nプログラムが終了コード 3 で終了しました（main が 0 以外を返したか、exit(3) が呼ばれました）。正常に終わるときは 0 を返してください。',
    );
  });
});

describe('trapMessage (cExit)', () => {
  it('reads the trap out of the SDK error', () => {
    assert.equal(
      trapMessage('command execution failed: RuntimeError: js: divide by zero\nRuntimeError: divide by zero\n    at _start'),
      'divide by zero',
    );
    assert.equal(trapMessage('RangeError: Maximum call stack size exceeded'), 'Maximum call stack size exceeded');
  });

  it('is null for a failure of the runtime itself', () => {
    assert.equal(trapMessage('the client is closed'), null);
  });
});
