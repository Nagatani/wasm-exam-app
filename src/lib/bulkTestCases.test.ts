import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatOfFile,
  guessFormat,
  exportCasesToCsv,
  exportCasesToJson,
  parseBulkCases,
  parseCsvTsvCases,
  parseJsonCases,
} from './bulkTestCases.ts';

describe('parseBulkCases', () => {
  it('splits cases on === and input/expected on ---', () => {
    assert.deepEqual(parseBulkCases('1 2\n---\n3\n===\n10 20\n---\n30'), [
      { input: '1 2', expectedOutput: '3', isSample: false },
      { input: '10 20', expectedOutput: '30', isSample: false },
    ]);
  });

  it('@sample on the first line marks a sample and is removed', () => {
    assert.deepEqual(parseBulkCases('@sample\n1\n---\n2'), [
      { input: '1', expectedOutput: '2', isSample: true },
    ]);
  });

  it('keeps multi-line input and expected output intact', () => {
    assert.deepEqual(parseBulkCases('3\n1 2 3\n---\n6\nok'), [
      { input: '3\n1 2 3', expectedOutput: '6\nok', isSample: false },
    ]);
  });

  it('accepts CRLF line endings', () => {
    assert.deepEqual(parseBulkCases('@sample\r\n1\r\n---\r\n2\r\n===\r\n3\r\n---\r\n4'), [
      { input: '1', expectedOutput: '2', isSample: true },
      { input: '3', expectedOutput: '4', isSample: false },
    ]);
  });

  it('a later --- line stays part of the expected output', () => {
    assert.deepEqual(parseBulkCases('in\n---\nline1\n---\nline2'), [
      { input: 'in', expectedOutput: 'line1\n---\nline2', isSample: false },
    ]);
  });

  it('a case without --- has an empty expected output', () => {
    assert.deepEqual(parseBulkCases('only input'), [
      { input: 'only input', expectedOutput: '', isSample: false },
    ]);
  });

  it('drops blank blocks and trailing whitespace', () => {
    assert.deepEqual(parseBulkCases('1\n---\n2\n\n===\n\n===\n'), [
      { input: '1', expectedOutput: '2', isSample: false },
    ]);
    assert.deepEqual(parseBulkCases(''), []);
  });

  it('an empty input (a program that reads nothing) or an empty expected output', () => {
    assert.deepEqual(parseBulkCases('---\nHello'), [{ input: '', expectedOutput: 'Hello', isSample: false }]);
    assert.deepEqual(parseBulkCases('1\n---\n'), [{ input: '1', expectedOutput: '', isSample: false }]);
    assert.deepEqual(parseBulkCases('@sample\n---\nHi'), [{ input: '', expectedOutput: 'Hi', isSample: true }]);
  });

  it('leading and trailing === lines don’t leak into a case', () => {
    assert.deepEqual(parseBulkCases('===\n1\n---\n2\n==='), [
      { input: '1', expectedOutput: '2', isSample: false },
    ]);
  });

  it('a Windows (CRLF) file keeps no \\r inside multi-line values', () => {
    assert.deepEqual(parseBulkCases('1\r\n2\r\n---\r\n3\r\n4\r\n'), [
      { input: '1\n2', expectedOutput: '3\n4', isSample: false },
    ]);
  });

  it('@sample must be the whole first line', () => {
    assert.equal(parseBulkCases('@samples\n1\n---\n2')[0].isSample, false);
  });
});

describe('parseCsvTsvCases', () => {
  it('parses CSV with header row and sample flags', () => {
    const csv = 'input,expectedOutput,isSample\n1 2,3,true\n10 20,30,false\n5,10,1';
    assert.deepEqual(parseCsvTsvCases(csv), [
      { input: '1 2', expectedOutput: '3', isSample: true },
      { input: '10 20', expectedOutput: '30', isSample: false },
      { input: '5', expectedOutput: '10', isSample: true },
    ]);
  });

  it('parses CSV without header row and supports input-only rows', () => {
    const csv = '1 2,3\n4 5\n6 7,13,yes';
    assert.deepEqual(parseCsvTsvCases(csv), [
      { input: '1 2', expectedOutput: '3', isSample: false },
      { input: '4 5', expectedOutput: '', isSample: false },
      { input: '6 7', expectedOutput: '13', isSample: true },
    ]);
  });

  it('handles quoted multiline fields, commas, and escaped double quotes', () => {
    const csv = [
      'input,expectedOutput,isSample',
      '"3\n1 2 3","6\n""ok"", done",true',
      '"a,b","c,d",false',
    ].join('\r\n');
    assert.deepEqual(parseCsvTsvCases(csv), [
      { input: '3\n1 2 3', expectedOutput: '6\n"ok", done', isSample: true },
      { input: 'a,b', expectedOutput: 'c,d', isSample: false },
    ]);
  });

  it('auto-detects TSV (spreadsheet paste) and strips UTF-8 BOM', () => {
    const tsv = '\uFEFFinput\texpectedOutput\tisSample\n1 2\t3\tサンプル\n"a\nb"\t"c\nd"\tfalse';
    assert.deepEqual(parseCsvTsvCases(tsv), [
      { input: '1 2', expectedOutput: '3', isSample: true },
      { input: 'a\nb', expectedOutput: 'c\nd', isSample: false },
    ]);
  });

  it('returns empty array for blank input', () => {
    assert.deepEqual(parseCsvTsvCases('   \n  '), []);
  });
});

describe('parseJsonCases', () => {
  it('parses an array of test cases with defaults', () => {
    const json = JSON.stringify([
      { input: '1 2', expectedOutput: '3', isSample: true },
      { input: '10' },
    ]);
    assert.deepEqual(parseJsonCases(json), [
      { input: '1 2', expectedOutput: '3', isSample: true },
      { input: '10', expectedOutput: '', isSample: false },
    ]);
  });

  it('accepts wrapper object with testCases or cases array', () => {
    assert.deepEqual(
      parseJsonCases(JSON.stringify({ testCases: [{ input: 'a', expectedOutput: 'b' }] })),
      [{ input: 'a', expectedOutput: 'b', isSample: false }],
    );
    assert.deepEqual(
      parseJsonCases(JSON.stringify({ cases: [{ input: 'x', expectedOutput: 'y', isSample: true }] })),
      [{ input: 'x', expectedOutput: 'y', isSample: true }],
    );
  });

  it('returns empty array for blank input', () => {
    assert.deepEqual(parseJsonCases('  '), []);
  });

  it('throws on invalid JSON or invalid item types', () => {
    assert.throws(() => parseJsonCases('{not valid json'));
    assert.throws(() => parseJsonCases('{"foo": 1}'));
    assert.throws(() => parseJsonCases('[{"input": 123}]'));
    assert.throws(() => parseJsonCases('[{"input": "1", "isSample": "yes"}]'));
  });
});

describe('formatOfFile / guessFormat', () => {
  it('goes by the extension, then by the content', () => {
    assert.equal(formatOfFile('cases.JSON', 'whatever'), 'json');
    assert.equal(formatOfFile('cases.tsv', '1\t2'), 'csv');
    assert.equal(formatOfFile('cases.txt', '\uFEFFinput,expectedOutput\n1,2'), 'csv');
    assert.equal(formatOfFile('cases.txt', '3\n---\n6'), 'standard');
    assert.equal(guessFormat('[\n  { "input": "1" }\n]'), 'json');
    assert.equal(guessFormat('{"testCases": []}'), 'json');
  });
  it('leaves a test input that only starts like one', () => {
    assert.equal(guessFormat('[1, 2, 3]\n---\n6'), 'standard');
    assert.equal(guessFormat('{ "name": "x" }\n---\nx'), 'standard');
    assert.equal(guessFormat('inputs\n---\n1'), 'standard');
  });
});

describe('Java limits', () => {
  const cases = [{ input: '1', expectedOutput: '2', isSample: false, timeLimitMs: 5000, memoryLimitMb: 64 }];
  it('round-trip when exported with them, and are left out otherwise', () => {
    assert.deepEqual(parseCsvTsvCases(exportCasesToCsv(cases, true)), cases);
    assert.deepEqual(parseJsonCases(exportCasesToJson(cases, true)), cases);
    const plain = [{ input: '1', expectedOutput: '2', isSample: false }];
    assert.deepEqual(parseCsvTsvCases(exportCasesToCsv(cases)), plain);
    assert.deepEqual(parseJsonCases(exportCasesToJson(cases)), plain);
  });
  it('are brought into the range the judge applies', () => {
    const [c] = parseJsonCases('[{"input": "1", "timeLimitMs": 999999, "memoryLimitMb": 1}]');
    assert.deepEqual([c.timeLimitMs, c.memoryLimitMb], [15000, 16]);
  });
});

describe('files', () => {
  const withFiles = { input: '', expectedOutput: '', isSample: true, files: [{ name: 'a', content: '1' }] };
  it('round-trip in JSON, and bad ones are named', () => {
    const cases = [withFiles, { input: '1', expectedOutput: '2', isSample: false }];
    assert.deepEqual(parseJsonCases(exportCasesToJson(cases.map((c) => ({ expectedFiles: [], ...c })))), cases);
    assert.throws(() => parseJsonCases('[{}, {"files": [{"name": "../a", "content": ""}]}]'), /2件目: ファイル名/);
    assert.throws(() => parseJsonCases('[{"expectedFiles": [{"name": "a"}]}]'), /1件目の expectedFiles/);
  });
});

describe('exportCasesToCsv and exportCasesToJson', () => {
  const sampleCases = [
    { input: '3\n1 2 3', expectedOutput: '6\n"ok", done', isSample: true },
    { input: '10 20', expectedOutput: '30', isSample: false },
  ];

  it('exports CSV with proper quoting and round-trips through parseCsvTsvCases', () => {
    const csv = exportCasesToCsv(sampleCases);
    assert.ok(csv.startsWith('input,expectedOutput,isSample\n'));
    assert.deepEqual(parseCsvTsvCases(csv), sampleCases);
  });

  it('exports JSON and round-trips through parseJsonCases', () => {
    const json = exportCasesToJson(sampleCases);
    assert.deepEqual(parseJsonCases(json), sampleCases);
  });
});

it('spaces after a separator and blank lines before a case are ignored', () => {
  assert.deepEqual(parseBulkCases('1\n--- \n2\n=== \t\n\n@sample\n3\n---\n4\n===\n\n\n5'), [
    { input: '1', expectedOutput: '2', isSample: false },
    { input: '3', expectedOutput: '4', isSample: true },
    { input: '5', expectedOutput: '', isSample: false },
  ]);
});
