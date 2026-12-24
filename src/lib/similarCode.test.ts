import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { normalizedTokens, similarPairs } from './similarCode.ts';

const submission = (id: string, code: string) => ({ studentId: id, studentNumber: id, displayName: id, code });

const STARTER = 'import sys\n\ndef main():\n    pass\n\nmain()\n';
const ORIGINAL = `import sys

def main():
    # 表を読む
    rows = [line.split(",") for line in sys.stdin]
    best = {}
    for name, score in rows:
        if name not in best or best[name] < int(score):
            best[name] = int(score)
    for name in sorted(best, key=lambda k: (-best[k], k)):
        print(name, best[name])

main()
`;
const RENAMED = ORIGINAL.replaceAll('best', 'top').replaceAll('name', 'who').replace('# 表を読む', '# 入力').replaceAll('    ', '  ');
const OTHER = `import sys

def main():
    totals = []
    while True:
        text = sys.stdin.readline()
        if not text:
            break
        parts = text.strip().split(",")
        found = False
        for entry in totals:
            if entry[0] == parts[0]:
                entry[1] = max(entry[1], int(parts[1]))
                found = True
        if not found:
            totals.append([parts[0], int(parts[1])])
    totals.sort(key=lambda e: e[1], reverse=True)
    print("\\n".join(f"{n} {s}" for n, s in totals))

main()
`;

describe('normalizedTokens', () => {
  it('drops comments and names, keeps keywords and symbols', () => {
    assert.deepEqual(normalizedTokens('int x = 10; // 数\n/* a */ s = "a//b";', 'C'), ['int', 'n', '=', '0', ';', 'n', '=', '"', ';']);
    assert.deepEqual(normalizedTokens("x = 'a#b' # c", 'PYTHON'), ['n', '=', '"']);
  });
});

describe('similarPairs', () => {
  it('finds a renamed copy and leaves an independent answer alone', () => {
    const { pairs } = similarPairs([submission('a', ORIGINAL), submission('b', OTHER), submission('c', RENAMED)], STARTER, 'PYTHON');
    assert.deepEqual(pairs.map((p) => [p.a.studentId, p.b.studentId, p.identical]), [['a', 'c', false]]);
    assert.ok(pairs[0]!.similarity > 0.95);
  });

  it('puts the same text first, whatever the spacing', () => {
    const { pairs } = similarPairs(
      [submission('a', ORIGINAL), submission('c', RENAMED), submission('d', ORIGINAL.replaceAll('\n', '\r\n'))],
      STARTER,
      'PYTHON',
    );
    assert.deepEqual([pairs[0]!.a.studentId, pairs[0]!.b.studentId, pairs[0]!.identical], ['a', 'd', true]);
  });

  it('does not compare short answers or untouched starters', () => {
    const { pairs, tooShort } = similarPairs(
      [submission('a', 'print(int(input()) * 2)'), submission('b', 'print(int(input()) * 2)'), submission('c', STARTER), submission('d', STARTER)],
      STARTER,
      'PYTHON',
    );
    assert.deepEqual(pairs, []);
    assert.equal(tooShort, 4);
  });

  it('ignores what most of the class wrote', () => {
    const same = Array.from({ length: 12 }, (_, i) => submission(`s${i}`, ORIGINAL));
    assert.deepEqual(similarPairs(same, STARTER, 'PYTHON').pairs, []);
  });
});
