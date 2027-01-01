import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as realFs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runJsProgram } from '../../judge/runner/shared/jsHarness.js';
import { collectWrittenFiles } from './writtenFiles.ts';

const run = (code: string, files: { name: string; content: string }[] = [], collect: string[] = []) => {
  const r = runJsProgram(code, '', 'JS', files, collect);
  assert.equal(r.stderr, '');
  return r;
};

// Every step prints its value or its error's code and message. It runs on
// Node's own fs, in an empty folder, and on ours: both must print the same.
const STEPS = `
const attempt = (label, f) => {
  try { const v = f(); print(label, v === undefined ? 'ok' : v); } catch (e) { print(label, e.code, e.message); }
};
attempt('read none', () => fs.readFileSync('none.txt', 'utf8'));
attempt('write', () => fs.writeFileSync('a.txt', 'あ\\n'));
attempt('append', () => fs.appendFileSync('./a.txt', 'b\\n'));
attempt('append new', () => fs.appendFileSync('new.txt', 'n'));
attempt('read', () => fs.readFileSync('a.txt', 'utf8'));
attempt('read options', () => fs.readFileSync('a.txt', { encoding: 'utf-8' }));
attempt('bytes', () => { const b = fs.readFileSync('a.txt'); return [b.length, b[0], b.toString(), String(b), b + '!'].join('|'); });
attempt('size', () => fs.statSync('a.txt').size);
attempt('shorter', () => fs.writeFileSync('a.txt', 'z'));
attempt('read shorter', () => fs.readFileSync('a.txt', 'utf8'));
attempt('write bytes', () => fs.writeFileSync('bytes', new Uint8Array([104, 105])));
attempt('read bytes', () => fs.readFileSync('bytes', 'utf8'));
attempt('flag wx', () => fs.writeFileSync('a.txt', 'x', { flag: 'wx' }));
attempt('flag a', () => fs.writeFileSync('a.txt', 'y', { flag: 'a' }));
attempt('no folder', () => fs.writeFileSync('d/a.txt', 'x'));
attempt('mkdir', () => fs.mkdirSync('d'));
attempt('mkdir again', () => fs.mkdirSync('d'));
attempt('mkdir deep', () => fs.mkdirSync('d/e/f'));
attempt('mkdir recursive', () => { fs.mkdirSync('d/e/f', { recursive: true }); fs.mkdirSync('d/e', { recursive: true }); });
attempt('mkdir over file', () => fs.mkdirSync('a.txt', { recursive: true }));
attempt('in a file', () => fs.writeFileSync('a.txt/x', 'x'));
attempt('write folder', () => fs.writeFileSync('d', 'x'));
attempt('read folder', () => fs.readFileSync('d', 'utf8'));
attempt('stat', () => [fs.statSync('d').isDirectory(), fs.statSync('a.txt').isFile(), fs.statSync('a.txt').isDirectory()].join());
attempt('stat none', () => fs.statSync('none').size);
attempt('rename', () => fs.renameSync('a.txt', 'd/b.txt'));
attempt('rename none', () => fs.renameSync('a.txt', 'c.txt'));
attempt('rename to no folder', () => fs.renameSync('new.txt', 'q/c.txt'));
attempt('copy', () => fs.copyFileSync('d/b.txt', 'd/../copy.txt'));
attempt('copy none', () => fs.copyFileSync('none', 'copy.txt'));
attempt('list', () => fs.readdirSync('.').join());
attempt('list d', () => fs.readdirSync('d').join());
attempt('list none', () => fs.readdirSync('none').join());
attempt('list file', () => fs.readdirSync('copy.txt').join());
attempt('rmdir full', () => fs.rmdirSync('d'));
attempt('rmdir file', () => fs.rmdirSync('copy.txt'));
attempt('rename folder', () => fs.renameSync('d', 'g'));
attempt('moved', () => fs.readFileSync('g/b.txt', 'utf8') + fs.existsSync('d/b.txt') + fs.existsSync('g/e/f'));
attempt('rename over full', () => { fs.mkdirSync('h'); fs.renameSync('h', 'g'); });
attempt('unlink', () => fs.unlinkSync('copy.txt'));
attempt('unlink again', () => fs.unlinkSync('copy.txt'));
attempt('rm force', () => fs.rmSync('none', { force: true }));
attempt('rm recursive', () => fs.rmSync('g', { recursive: true }));
attempt('exists', () => [fs.existsSync('g'), fs.existsSync('g/b.txt'), fs.existsSync(''), fs.existsSync(undefined)].join());
`;

test('fs behaves like Node.js’s, messages included', () => {
  const folder = realFs.mkdtempSync(path.join(tmpdir(), 'js-files-'));
  const cwd = process.cwd();
  let expected = '';
  try {
    process.chdir(folder);
    new Function('fs', 'print', STEPS)(realFs, (...args: unknown[]) => (expected += `${args.join(' ')}\n`));
  } finally {
    process.chdir(cwd);
    realFs.rmSync(folder, { recursive: true });
  }
  assert.deepEqual(run(STEPS).stdout.split('\n'), expected.split('\n'));
});

test('the input files are there, and the files asked for come back', () => {
  const given = [{ name: 'data/in.txt', content: '1\n' }, { name: 'same.txt', content: 's' }];
  const r = run(
    `fs.writeFileSync('out.txt', fs.readFileSync('/data/in.txt', 'utf8') + '2'); fs.writeFileSync('half', '\\ud83d');`,
    given,
    ['out.txt', 'none.txt', 'data'],
  );
  assert.deepEqual(r.produced, [{ name: 'out.txt', content: '1\n2' }, { name: 'none.txt', content: null }, { name: 'data', content: null }]);
  const written = collectWrittenFiles(r.left, given.map((f) => ({ name: f.name, bytes: new TextEncoder().encode(f.content) })));
  assert.deepEqual(written?.files.map((f) => [f.name, f.content]), [['half', '\ufffd'], ['out.txt', '1\n2']]);
});

test('a program with its own `fs`, or checking for Node.js, runs as before', () => {
  assert.equal(run(`const fs = [1, 2]; print(fs.length, typeof require, typeof process);`).stdout, '2 undefined undefined\n');
  assert.equal('fs' in globalThis, false);
});

test('an uncaught file error points at the student’s line, and endless writing ends', () => {
  const missing = runJsProgram(`\nfs.readFileSync('x.txt', 'utf8');`, '');
  assert.equal(missing.stderr, `Error: ENOENT: no such file or directory, open 'x.txt'\n    at main.js:2:4`);
  const endless = runJsProgram(`while (true) fs.appendFileSync('a.txt', 'x'.repeat(1000));`, '');
  assert.match(endless.stderr, /^Error: ENOSPC: no space left on device, write/);
  const async = runJsProgram(`fs.readFile('a.txt', () => {});`, '');
  assert.match(async.stderr, /fs\.readFileSync を使ってください/);
  assert.match(runJsProgram(`fs.writeFileSync('a.txt', 5);`, '').stderr, /^TypeError: .*文字列/);
});

test('appending line by line is fast enough', () => {
  const start = performance.now();
  run(`for (let i = 0; i < 100000; i++) fs.appendFileSync('a.txt', 'line ' + i + '\\n');`);
  assert.ok(performance.now() - start < 3000);
});
