import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { diffLines, diffStats } from './lineDiff.ts';

const kinds = (old: string, next: string) => diffLines(old, next).map((l) => `${l.kind[0]}:${l.text}`);

describe('diffLines', () => {
  it('reports nothing changed for equal texts', () => {
    assert.deepEqual(kinds('a\nb\n', 'a\nb\n'), ['s:a', 's:b']);
  });

  it('finds a changed line between kept ones', () => {
    assert.deepEqual(kinds('a\nb\nc', 'a\nx\nc'), ['s:a', 'r:b', 'a:x', 's:c']);
  });

  it('handles added and removed lines at the ends', () => {
    assert.deepEqual(kinds('a\nb', 'b\nc'), ['r:a', 's:b', 'a:c']);
    assert.deepEqual(kinds('', 'x'), ['r:', 'a:x']);
  });

  it('ignores the final newline and \\r\\n', () => {
    assert.deepEqual(kinds('a\r\nb\r\n', 'a\nb'), ['s:a', 's:b']);
  });

  it('numbers lines on each side', () => {
    const lines = diffLines('a\nb', 'a\nc\nb');
    assert.deepEqual(
      lines.map((l) => [l.oldNumber, l.newNumber]),
      [
        [1, 1],
        [null, 2],
        [2, 3],
      ],
    );
    assert.deepEqual(diffStats(lines), { added: 1, removed: 0 });
  });
});
