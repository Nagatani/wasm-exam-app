import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EXPORT_PARTS, PART_GROUPS, SECRET_PARTS, secretsNote } from './exportParts.ts';

describe('the parts of an export', () => {
  it('are all offered, each once', () => {
    assert.deepEqual(PART_GROUPS.flatMap((g) => g.parts).toSorted(), [...EXPORT_PARTS].toSorted());
  });

  it('warn about exactly the secrets that go into the file', () => {
    assert.match(secretsNote(new Set(['solutions', 'images']))!, /^ファイルに解答例が入ります/);
    assert.equal(secretsNote(new Set(EXPORT_PARTS.filter((p) => !SECRET_PARTS.includes(p)))), null);
  });
});
