import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outputLines } from './outputLines.ts';

test('a trailing newline is not an extra line', () => {
  assert.deepEqual(outputLines('3\n'), ['3']);
  assert.deepEqual(outputLines('3'), ['3']);
  assert.deepEqual(outputLines('a\nb\n\n'), ['a', 'b']);
});

test('CRLF output splits like LF', () => {
  assert.deepEqual(outputLines('a\r\nb\r\n'), ['a', 'b']);
});

test('interior blank lines and trailing spaces stay', () => {
  assert.deepEqual(outputLines('a\n\nb  \n'), ['a', '', 'b  ']);
});

test('empty output has no lines', () => {
  assert.deepEqual(outputLines(''), []);
  assert.deepEqual(outputLines('\n'), []);
});
