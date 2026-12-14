import { describe, it } from 'node:test';
import { expect } from './expect.ts';
import { toCsv } from '../src/lib/csv.ts';

describe('toCsv', () => {
  it('quotes fields with commas, quotes or line breaks', () => {
    expect(toCsv([['a,b', 'say "hi"', 'x\ny', 'plain']])).toBe('"a,b","say ""hi""","x\ny",plain');
  });

  it('joins rows with CRLF', () => {
    expect(toCsv([['a'], ['b']])).toBe('a\r\nb');
  });

  it('keeps a cell a spreadsheet would read as a formula as text', () => {
    expect(toCsv([['=HYPERLINK("http://x")', '+1', '-A1', '@SUM(A1)', '\tx']])).toBe(
      `"'=HYPERLINK(""http://x"")",'+1,'-A1,'@SUM(A1),'\tx`,
    );
    expect(toCsv([['山田', '10', 'a=b']])).toBe('山田,10,a=b');
  });
});
