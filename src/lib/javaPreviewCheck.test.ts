import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { previewDifference } from './javaPreviewCheck.ts';

const cmp = { mode: 'EXACT' as const, floatTolerance: 1e-6 };
const ok = (stdout: string) => ({ testCaseId: 'a', stage: 'success' as const, stdout });
const failed = (stage: 'runtime_error' | 'tle' | 'mle') => ({ testCaseId: 'a', stage, stdout: '' });

describe('previewDifference', () => {
  it('is null when a student would see what grading decides', () => {
    assert.equal(previewDifference(ok('3\n'), ok('3'), cmp), null);
    assert.equal(previewDifference(failed('runtime_error'), failed('runtime_error'), cmp), null);
    assert.equal(previewDifference(ok('0.30000001'), ok('0.3'), { mode: 'FLOAT', floatTolerance: 1e-3 }), null);
  });
  it('names what differs', () => {
    assert.equal(previewDifference(ok('3'), ok('4'), cmp), '出力が違う');
    assert.equal(previewDifference(ok('3'), failed('tle'), cmp), '時間超過');
    assert.equal(previewDifference(ok('3'), failed('runtime_error'), cmp), '実行時エラー');
    assert.equal(previewDifference(failed('mle'), ok('3'), cmp), '最後まで動く（採点環境ではメモリ超過）');
    const file = (content: string | null) => ({ ...ok('3'), files: [{ name: 'a.txt', content }] });
    assert.equal(previewDifference(file('1\n'), file('1'), cmp), null);
    assert.equal(previewDifference(file(null), file(null), cmp), null);
    assert.equal(previewDifference(file('1'), file('2'), cmp), 'ファイル「a.txt」が違う');
    assert.equal(previewDifference(file(''), file(null), cmp), 'ファイル「a.txt」が違う');
    assert.equal(previewDifference(ok('3'), undefined, cmp), '結果を得られませんでした');
  });
});
