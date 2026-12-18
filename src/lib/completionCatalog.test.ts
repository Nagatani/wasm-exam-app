import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { catalogFor, codeWords, completionsAt, type CatalogLanguage } from './completionCatalog.ts';

const labels = (language: CatalogLanguage, before: string, text = before) =>
  completionsAt(language, before, text).entries.map((e) => e.label);

describe('completionsAt: Java', () => {
  it('offers IO / System.out output and the keywords where a name starts', () => {
    const l = labels('java', '    pr');
    for (const name of ['IO.println', 'System.out.println', 'IO', 'Scanner', 'public', 'int']) {
      assert.ok(l.includes(name), name);
    }
  });

  it("after IO. offers IO's methods only", () => {
    assert.deepEqual(labels('java', '    IO.'), ['println', 'print', 'readln']);
    const r = completionsAt('java', '    IO.pri', '');
    assert.equal(r.replaceLength, 3);
    assert.ok(r.entries.some((e) => e.label === 'println'));
  });

  it('follows a dotted qualifier (System.out.)', () => {
    assert.deepEqual(labels('java', 'System.out.'), ['println', 'print', 'printf']);
    assert.deepEqual(labels('java', 'System.'), ['out', 'in']);
    assert.ok(labels('java', 'int n = Integer.').includes('parseInt'));
    assert.ok(labels('java', 'Math.').includes('PI'));
  });

  it("a variable's members: the common methods plus the code's names", () => {
    const text = 'Scanner sc = new Scanner(System.in);\nint total = sc.';
    const l = labels('java', 'int total = sc.', text);
    assert.ok(l.includes('nextInt'));
    assert.ok(l.includes('length'));
    assert.ok(l.includes('total'));
  });
});

describe('completionsAt: Python', () => {
  it('offers the builtins, the keywords and the names in the code', () => {
    const text = 'count_a = int(input())\nco';
    const l = labels('python', 'co', text);
    for (const name of ['print', 'input', 'range', 'len', 'def', 'count_a']) assert.ok(l.includes(name), name);
  });

  it('modules after import / from, and their members', () => {
    assert.deepEqual(completionsAt('python', 'import ma', '').replaceLength, 2);
    assert.ok(labels('python', 'import ').includes('math'));
    assert.ok(labels('python', 'from ').includes('sys'));
    assert.ok(labels('python', 'x = math.').includes('sqrt'));
    assert.deepEqual(labels('python', 'line = sys.stdin.'), ['readline', 'read', 'readlines']);
  });

  it("an unknown object's members are the common str / list / dict methods", () => {
    const l = labels('python', 'a = input().');
    assert.ok(l.includes('split'));
    assert.ok(l.includes('strip'));
    assert.ok(labels('python', 'xs.').includes('append'));
  });
});

describe('completionsAt: C', () => {
  it('offers the standard functions and keywords', () => {
    const l = labels('c', '    pri');
    for (const name of ['printf', 'scanf', 'strlen', 'int', 'return', 'NULL']) assert.ok(l.includes(name), name);
  });

  it('header names after #include < and directives after #', () => {
    const r = completionsAt('c', '#include <st', '');
    assert.equal(r.replaceLength, 2);
    assert.ok(r.entries.some((e) => e.label === 'stdio.h'));
    assert.deepEqual(labels('c', '#inc'), ['include', 'define']);
  });
});

describe('completionsAt: places with nothing to offer', () => {
  it('a decimal number or a lone dot', () => {
    assert.deepEqual(labels('python', 'x = 3.'), []);
    assert.deepEqual(labels('c', 'double d = 1.5'), []);
    assert.deepEqual(labels('java', '.'), []);
  });
});

describe('codeWords', () => {
  it('lists each name once, without the word being typed, numbers, one-letter or known names', () => {
    const words = codeWords('int total = 0; total += a1 + x; printf', 'tot', new Set(['int', 'printf']));
    assert.deepEqual(
      words.map((w) => w.label),
      ['total', 'a1'],
    );
    assert.deepEqual(
      codeWords('total', 'total', new Set()).map((w) => w.label),
      [],
    );
  });
});

describe('the catalogs', () => {
  it('have no duplicate labels in one list', () => {
    for (const language of ['c', 'java', 'python'] as const) {
      const c = catalogFor(language);
      for (const list of [c.topLevel, c.genericMembers, ...Object.values(c.members)]) {
        const names = list.map((e) => e.label);
        assert.equal(new Set(names).size, names.length, `${language}: ${names.join(',')}`);
      }
    }
  });
});
