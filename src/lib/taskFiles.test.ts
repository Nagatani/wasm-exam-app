import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileNameProblem, MAX_FILE_BYTES, MAX_TASK_FILES, taskFilesProblem, withFiles } from '../../shared/taskFiles.js';

test('file names: relative paths usable on every system', () => {
  for (const name of ['data.txt', 'data/in.txt', '成績.csv', 'a b.txt', '.config']) assert.equal(fileNameProblem(name), null, name);
  for (const name of ['', '/etc/passwd', '../a', 'a/../b', '.', 'a//b', 'a/', 'C:\\a', 'a\n', 'a?', ' a', 'a.', 'x'.repeat(101)]) {
    assert.ok(fileNameProblem(name), JSON.stringify(name));
  }
});

test('a list: number, size, duplicates and a folder named like a file', () => {
  const file = (name: string, content = '') => ({ name, content });
  assert.equal(taskFilesProblem([file('a'), file('d/a'), file('d/b')]), null);
  assert.match(taskFilesProblem([file('a'), file('A')])!, /同じ名前/);
  assert.match(taskFilesProblem([file('a/b'), file('a')])!, /フォルダー/);
  assert.equal(taskFilesProblem([file('a', 'x'.repeat(MAX_FILE_BYTES))]), null);
  assert.match(taskFilesProblem([file('a', 'あ'.repeat(MAX_FILE_BYTES / 2))])!, /大きすぎ/);
  assert.match(taskFilesProblem(Array.from({ length: MAX_TASK_FILES + 1 }, (_, i) => file(`${i}`)))!, /個まで/);
});

test('withFiles writes them below the text', () => {
  assert.equal(withFiles('1\n', []), '1\n');
  assert.equal(withFiles('1\n', [{ name: 'a', content: 'x\n' }, { name: 'b', content: null }]), '1\n【ファイル a】\nx\n\n【ファイル b】\n（作られていません）');
  assert.equal(withFiles('', [{ name: 'a', content: 'x' }]), '【ファイル a】\nx');
});
