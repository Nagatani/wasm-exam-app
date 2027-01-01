import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { initSync, DemitasseSession } from 'demitasse-wasm';
import { collectWrittenFiles, describeFile, readProducedFile, MAX_TEXT_BYTES, MAX_WRITTEN_FILES } from './writtenFiles.ts';

initSync({ module: readFileSync(createRequire(import.meta.url).resolve('demitasse-wasm/demitasse_wasm_bg.wasm')) });

function filesOf(body: string) {
  const source = `import java.io.*;\nimport java.nio.file.*;\nvoid main() throws IOException {\n${body}\n}`;
  const session = DemitasseSession.from_files(['Main.java'], [source], 0, 1);
  try {
    session.run_with_stdin('');
    return collectWrittenFiles(session);
  } finally {
    session.free();
  }
}

test('text and binary files a program wrote', () => {
  const files = filesOf(`
    Files.writeString(Path.of("結果.txt"), "あ\\n");
    try (var out = new DataOutputStream(new FileOutputStream("n.bin"))) { out.writeInt(258); }
    Files.writeString(Path.of("gone.txt"), "x");
    Files.delete(Path.of("gone.txt"));`);
  assert.deepEqual(files, {
    files: [
      { name: 'n.bin', size: 4, kind: 'binary', content: '00 00 01 02', truncated: false },
      { name: '結果.txt', size: 4, kind: 'text', content: 'あ\n', truncated: false },
    ],
    omitted: 0,
  });
});

test('files written before an exception are still there', () => {
  assert.equal(filesOf('Files.writeString(Path.of("a"), "1"); Files.readString(Path.of("none"));')?.files[0].content, '1');
});

test('a test case’s own files: readable, listed only when changed, and read back by name', () => {
  const given = ['data/in.txt', 'log.txt'].map((name) => ({ name, bytes: new TextEncoder().encode('あ\n') }));
  const source = `import java.nio.file.*;
void main() throws Exception {
  IO.print(Files.readString(Path.of("data/in.txt")) + String.join(",", new java.io.File(".").list()));
  Files.writeString(Path.of("log.txt"), "2");
}`;
  const session = DemitasseSession.from_files(['Main.java'], [source], 0, 1);
  try {
    for (const { name, bytes } of given) assert.ok(session.write_file(name, bytes));
    // The same listing as on the judge (judge.test.ts).
    assert.match(session.run_with_stdin(''), /あ\\ndata,log\.txt/);
    assert.deepEqual(collectWrittenFiles(session, given)?.files.map((f) => f.name), ['log.txt']);
    assert.deepEqual(readProducedFile(session, 'log.txt'), { name: 'log.txt', content: '2' });
    assert.deepEqual(readProducedFile(session, 'none'), { name: 'none', content: null });
  } finally {
    session.free();
  }
});

test('nothing for a program without files, or one that does not compile', () => {
  assert.equal(filesOf('IO.println(1);'), null);
  assert.equal(filesOf('x'), null);
});

test('only the first files are kept', () => {
  const files = filesOf(`for (int i = 0; i < ${MAX_WRITTEN_FILES + 5}; i++) Files.writeString(Path.of("f" + i), "");`);
  assert.equal(files?.files.length, MAX_WRITTEN_FILES);
  assert.equal(files?.omitted, 5);
});

test('a long text is cut between characters', () => {
  const file = describeFile('a', new TextEncoder().encode('あ'.repeat(MAX_TEXT_BYTES)));
  assert.equal(file.kind, 'text');
  assert.equal(file.truncated, true);
  assert.equal(file.content, 'あ'.repeat(Math.floor(MAX_TEXT_BYTES / 3)));
});

test('an empty file is text, one in another encoding is not', () => {
  assert.deepEqual(describeFile('a', new Uint8Array()), { name: 'a', size: 0, kind: 'text', content: '', truncated: false });
  assert.equal(describeFile('a', Uint8Array.of(0x82, 0xa0)).content, '82 a0');
});
