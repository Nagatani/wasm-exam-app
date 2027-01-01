import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { initSync, DemitasseSession } from 'demitasse-wasm';
import { OUTPUT_LIMIT_BYTES } from '../../judge/runner/shared/output.js';
import { formatCompileErrors, interpretDemitasseReply, JAVA_FILE_NAME, JAVA_LOCALE, JAVA_OUTPUT_CAP_BYTES, type DemitasseReply } from './javaResult.ts';
import { parseCompileErrors } from '../lib/compileErrors.ts';
import { runtimeErrorLine } from '../ai/aiErrorExplainContext.ts';

// The real Demitasse build the app bundles, run the way java.worker.ts does.
const wasmPath = createRequire(import.meta.url).resolve('demitasse-wasm/demitasse_wasm_bg.wasm');
initSync({ module: readFileSync(wasmPath) });

function runDemitasse(source: string, stdin = '', maxSteps = 1_000_000_000n) {
  const session = DemitasseSession.from_files([JAVA_FILE_NAME], [source], 0, 1);
  try {
    session.set_limits(maxSteps, 500_000, 0, JAVA_OUTPUT_CAP_BYTES);
    assert.equal(session.set_locale(JAVA_LOCALE), true);
    return interpretDemitasseReply(JSON.parse(session.run_with_stdin(stdin)) as DemitasseReply, source);
  } finally {
    session.free();
  }
}

test('a compact source file reads stdin to the end and prints', () => {
  const source = `void main() {
    String line;
    long sum = 0;
    while ((line = IO.readln()) != null) {
        for (String t : line.trim().split("\\\\s+")) sum += Long.parseLong(t);
    }
    IO.println(sum);
}`;
  assert.deepEqual(runDemitasse(source, '3000000000 4\n5'), {
    kind: 'run', ok: true, stdout: '3000000009\n', stderr: '', timedOut: false, oom: false,
  });
});

test('a classic Main with Scanner(System.in)', () => {
  const source = `import java.util.Scanner;
public class Main {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        System.out.println(sc.nextInt() * 2);
    }
}`;
  const r = runDemitasse(source, '21\n');
  assert.equal(r.kind === 'run' && r.stdout, '42\n');
});

test('a second Scanner on System.in finds nothing left, as on the JDK', () => {
  const source = `import java.util.Scanner;
int read() { return new Scanner(System.in).nextInt(); }
void main() {
    IO.println(read());
    IO.println(read());
}`;
  const r = runDemitasse(source, '1\n2\n');
  assert.equal(r.kind === 'run' && r.ok, false);
  assert.equal(r.kind === 'run' && r.stdout, '1\n');
  assert.match(r.stderr, /NoSuchElementException/);
});

test('a queue is emptied with an assignment compared to null, and boxed values compare by reference', () => {
  const source = `import java.util.*;
void main() {
    Deque<Integer> q = new ArrayDeque<>(List.of(1000, 1000, 7));
    IO.println(q.peekFirst() == 1000);
    IO.println(q.poll() == q.poll());
    Integer x;
    while ((x = q.poll()) != null) IO.println(x);
}`;
  const r = runDemitasse(source);
  assert.equal(r.kind === 'run' && r.ok, true);
  assert.equal(r.kind === 'run' && r.stdout, 'true\nfalse\n7\n');
});

test('a guard with || assigns the variable used after it, and boxed fields compare by reference', () => {
  const source = `import java.util.*;
record Box(Integer v) {}
void main() {
    IO.println(new Box(1000).v() == new Box(1000).v());
    IO.println(new Box(1000).v() == 1000);
    Queue<Integer> q = new ArrayDeque<>(List.of(1, 2));
    Integer x;
    while (true) {
        if (q.isEmpty() || (x = q.poll()) == null) break;
        IO.println(x);
    }
}`;
  const r = runDemitasse(source);
  assert.equal(r.kind === 'run' && r.ok, true);
  assert.equal(r.kind === 'run' && r.stdout, 'false\ntrue\n1\n2\n');
});

test('a compile error is laid out like javac, so the editor gets a marker', () => {
  const source = 'void main() {\n    int x = 1\n    IO.println(x);\n}';
  const r = runDemitasse(source);
  assert.equal(r.kind, 'compile_error');
  const stderr = r.kind === 'compile_error' ? r.stderr : '';
  assert.match(stderr, /^Main\.java:\d+: error: 構文エラー: /);
  assert.match(stderr, /\n1 error$/);
  assert.ok(parseCompileErrors('JAVA', stderr).length >= 1);
});

test('formatCompileErrors adds the source line and a caret under the column', () => {
  assert.equal(
    formatCompileErrors([{ label: '型エラー', line: 2, column: 5, message: '未定義の変数 y です' }], 'a\n    y;\n'),
    'Main.java:2: error: 型エラー: 未定義の変数 y です\n    y;\n    ^\n1 error',
  );
});

test('an uncaught exception is a runtime error whose trace names the line', () => {
  const source = 'void main() {\n    IO.println("before");\n    int z = Integer.parseInt("0");\n    IO.println(10 / z);\n}';
  const r = runDemitasse(source);
  assert.equal(r.kind, 'run');
  if (r.kind !== 'run') return;
  assert.equal(r.ok, false);
  assert.equal(r.stdout, 'before\n');
  assert.match(r.stderr, /^Exception in thread "main" ArithmeticException: /);
  assert.equal(runtimeErrorLine('JAVA', r.stderr), 4);
});

test('strings read from input or built at run time are not == to a literal, as on the JDK', () => {
  const r = runDemitasse('void main() { String s = IO.readln(); IO.println(s == "yes"); IO.println(s.equals("yes")); }', 'yes\n');
  assert.equal(r.kind === 'run' && r.stdout, 'false\ntrue\n');
});

test('System.err stays out of stdout; System.exit(n) with n != 0 is a runtime error', () => {
  const r = runDemitasse('void main() { System.err.println("debug"); IO.println("out"); System.exit(3); }');
  assert.equal(r.kind === 'run' && r.ok, false);
  assert.equal(r.kind === 'run' && r.stdout, 'out\n');
  assert.equal(r.kind === 'run' && r.stderr, 'debug\nSystem.exit(3) で終了しました（終了コード 3）。');
  const ok = runDemitasse('void main() { IO.println("a"); System.exit(0); }');
  assert.equal(ok.kind === 'run' && ok.ok, true);
});

test('the step limit is a time-out, and so is an endless print, as on the judge', () => {
  const tle = runDemitasse('void main() { IO.println("start"); while (true) {} }', '', 1_000_000n);
  assert.equal(tle.kind === 'run' && tle.timedOut, true);
  assert.equal(tle.kind === 'run' && tle.stdout, 'start\n');
  const endless = runDemitasse('void main() { int i = 0; while (i < 3) IO.println(i); }');
  assert.equal(endless.kind === 'run' && endless.timedOut, true);
});

test('an output past the shared limit that ends is kept whole for clientRunner to cut (a RE)', () => {
  const r = runDemitasse('void main() { for (int i = 0; i < 20000; i++) IO.println("0123456789"); }');
  assert.equal(r.kind === 'run' && r.ok, true);
  assert.ok(r.kind === 'run' && Buffer.byteLength(r.stdout) > OUTPUT_LIMIT_BYTES);
});

test('deep recursion the judge (-Xss16m) handles is fine; endless recursion is a StackOverflowError', () => {
  const deep = runDemitasse('int f(int n) { return n == 0 ? 0 : f(n - 1) + 1; } void main() { IO.println(f(100000)); }');
  assert.equal(deep.kind === 'run' && deep.stdout, '100000\n');
  const endless = runDemitasse('int f(int n) { return f(n + 1) + 1; } void main() { IO.println(f(0)); }');
  assert.match(endless.kind === 'run' ? endless.stderr : '', /StackOverflowError/);
});

test('an over-large array is reported as out of memory (MLE, like -Xmx on the judge)', () => {
  const r = runDemitasse('void main() { long[] a = new long[500_000_000]; IO.println(a.length); }');
  assert.equal(r.kind === 'run' && r.oom, true);
});

test('the source is compiled as Main.java, so a public class with another name is a compile error, as with javac', () => {
  const wrong = runDemitasse('public class Test {\n    public static void main(String[] args) {\n        System.out.println("a");\n    }\n}\n');
  assert.equal(wrong.kind, 'compile_error');
  assert.match(wrong.kind === 'compile_error' ? wrong.stderr : '', /^Main\.java:1: error: /);
  const right = runDemitasse('public class Main {\n    public static void main(String[] args) {\n        System.out.println("a");\n    }\n}\n');
  assert.equal(right.kind === 'run' && right.stdout, 'a\n');
});

test('the default locale is the judge JDK\'s (ja_JP), so dates and weekdays print the same', () => {
  const source = `import java.time.*;
import java.time.format.*;
import java.util.Locale;
void main() {
    LocalDate d = LocalDate.of(2025, 12, 23);
    IO.println(Locale.getDefault());
    IO.println(d.format(DateTimeFormatter.ofPattern("E MMM")));
    IO.println(String.format("%tA", d));
    IO.println(d.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.FULL)));
}`;
  // What the judge prints for this program (JDK 25, -Duser.language=ja -Duser.country=JP).
  const r = runDemitasse(source);
  assert.equal(r.kind === 'run' && r.stdout, 'ja_JP\n火 12月\n火曜日\n2025年12月23日火曜日\n');
});

test('files live in memory and every run starts without them', () => {
  const source = `import java.io.*;
import java.nio.file.*;
void main() throws IOException {
    Path path = Path.of("memo.txt");
    IO.println(Files.exists(path));
    Files.writeString(path, "メモ\\n");
    try (var reader = new BufferedReader(new FileReader("memo.txt"))) {
        IO.println(reader.readLine());
    }
}`;
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(runDemitasse(source), { kind: 'run', ok: true, stdout: 'false\nメモ\n', stderr: '', timedOut: false, oom: false });
  }
});

test('a thread is a compile error that says it is not supported', () => {
  const result = runDemitasse('void main() {\n    new Thread(() -> IO.println("a")).start();\n}');
  assert.equal(result.kind, 'compile_error');
  assert.match(JSON.stringify(result), /スレッドなどの並行処理に対応していない/);
});
