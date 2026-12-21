import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { C_TRAP_EXIT_CODE, withExitExplanation } from './cExit.ts';

describe('withExitExplanation (cExit)', () => {
  it('names the likely causes of a trap, which the SDK reports with an empty stderr', () => {
    const text = withExitExplanation('', C_TRAP_EXIT_CODE);
    assert.match(text, /実行時エラーで異常終了/);
    assert.match(text, /0 での割り算/);
  });

  it('gives a non-zero exit status its code, after what the program printed', () => {
    assert.equal(
      withExitExplanation('oops\n', 3),
      'oops\nプログラムが終了コード 3 で終了しました（main が 0 以外を返したか、exit(3) が呼ばれました）。正常に終わるときは 0 を返してください。',
    );
  });
});
