import { z } from './schema.ts';

// A test case's input / expected output as stored: line endings normalized to
// \n. A value typed or loaded on Windows carries \r\n, which would reach the
// program's stdin (Python's input() keeps the \r). compareOutput ignores line
// endings anyway (shared/judging.js).
export const testCaseText = z.string().transform((s) => s.replace(/\r\n?/g, '\n'));
