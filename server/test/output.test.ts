import { describe, it } from 'node:test';
import { expect } from './expect.ts';
import {
  OUTPUT_LIMIT_BYTES,
  OUTPUT_TRUNCATED_MARKER,
  capOutput,
  isOutputOverLimit,
  outputBytes,
} from '../../judge/runner/shared/output.js';

// The one output-size rule shared by the browser runners, the judge and the
// app server (judge/runner/shared/output.js).
describe('shared output limit', () => {
  it('counts UTF-8 bytes, not characters', () => {
    expect(outputBytes('abc')).toBe(3);
    expect(outputBytes('あ')).toBe(3);
    const japanese = 'あ'.repeat(OUTPUT_LIMIT_BYTES / 3 + 1); // fewer chars than the limit, more bytes
    expect(japanese.length).toBeLessThan(OUTPUT_LIMIT_BYTES);
    expect(isOutputOverLimit(japanese)).toBe(true);
  });

  it('exactly the limit is fine; one byte more is over', () => {
    expect(isOutputOverLimit('x'.repeat(OUTPUT_LIMIT_BYTES))).toBe(false);
    expect(isOutputOverLimit('x'.repeat(OUTPUT_LIMIT_BYTES + 1))).toBe(true);
    expect(capOutput('x'.repeat(OUTPUT_LIMIT_BYTES))).toBe('x'.repeat(OUTPUT_LIMIT_BYTES));
  });

  it('cuts to the limit on a character boundary and marks it, staying over the limit', () => {
    const capped = capOutput('あ'.repeat(OUTPUT_LIMIT_BYTES));
    expect(capped.endsWith(OUTPUT_TRUNCATED_MARKER)).toBe(true);
    const body = capped.slice(0, -OUTPUT_TRUNCATED_MARKER.length);
    expect(body).toBe('あ'.repeat(Math.floor(OUTPUT_LIMIT_BYTES / 3)));
    expect(isOutputOverLimit(capped)).toBe(true);
    // Cutting again (the judge caps the runner's already-capped output) keeps it over.
    expect(isOutputOverLimit(capOutput(capped))).toBe(true);
  });
});
