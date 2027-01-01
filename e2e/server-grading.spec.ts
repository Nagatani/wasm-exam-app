import { expect, test } from './test';
import { apiLogin, apiLoginTeacher, PASSWORD, setEditorCode, TEACHER } from './helpers';

// Browser ↔ judge grading parity: the same programs are run by the browser ("実行" preview) and by the judge
// (final submit), and must get the same verdicts and byte-identical output.
// The programs deliberately touch behaviour that differs between runtimes if
// they aren't matched: C type sizes (wasm32 vs native), JS output
// formatting of objects/floats, Python float/bigint/rounding. Java is the one
// language whose browser runtime (Demitasse) isn't the judge's (JDK 25): its
// case covers long overflow, Double.toString, String.format, HashMap order
// and the default locale (a weekday / month name printed without naming one).

test.describe.configure({ mode: 'serial' });
// A student's PC; the judge is pinned to the same (Judge.java).
test.use({ locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });

const TITLE = 'E2E 判定一致テスト';

const CASES = [
  {
    language: 'C',
    title: 'C の型サイズ',
    // Files: both start in an empty folder of their own. The program's own
    // strlen must not be what starts it (cCompile.worker.ts PROLOGUE).
    code: [
      '#include <stdio.h>',
      '#include <errno.h>',
      '#include <string.h>',
      '#include <sys/stat.h>',
      '#include <unistd.h>',
      'size_t strlen(const char *s) { const char *e = s; while (*e) e++; return e - s; }',
      'int main(void) {',
      '  long x = 2147483647; x = x + 1;',
      '  printf("%zu %zu %ld %.2Lf\\n", sizeof(long), sizeof(void *), x, 1.25L);',
      '  char s[50];',
      '  FILE *f = fopen("none.txt", "r");',
      '  printf("%d %s\\n", f == NULL, strerror(errno));',
      '  f = fopen("a.txt", "w"); fputs("one\\ntwo\\n", f); fclose(f);',
      '  f = fopen("a.txt", "a+"); fputs("three\\n", f); rewind(f);',
      '  while (fgets(s, sizeof s, f)) fputs(s, stdout);',
      '  printf("%ld %d\\n", ftell(f), feof(f) != 0); fclose(f);',
      '  f = fopen("a.txt", "r+"); fseek(f, 4, SEEK_SET); fputc(\'T\', f); rewind(f);',
      '  fgets(s, sizeof s, f); fgets(s, sizeof s, f); fputs(s, stdout); fclose(f);',
      '  printf("%d ", mkdir("d", 0755)); printf("%d ", rename("a.txt", "d/b.txt")); printf("%d ", rmdir("d"));',
      '  printf("%s\\n", strerror(errno));',
      '  printf("%d %d %d\\n", fopen("a.txt", "r") == NULL, remove("d/b.txt"), rmdir("d"));',
      '  return 0;',
      '}',
      '',
    ].join('\n'),
    // wasm32: long is 4 bytes, so the addition wraps. %Lf needs its own library.
    expected: '4 4 -2147483648 1.25\n1 No such file or directory\none\ntwo\nthree\n14 1\nTwo\n0 0 -1 Directory not empty\n1 0 0',
  },
  {
    language: 'JS',
    title: 'JS の出力形式',
    code:
      'print({ a: 1, b: [1, 2] }, 1 / 3, 0.1 + 0.2, [1, "x"]);\n' +
      'print(new Date(0).getHours(), new Date(2025, 0, 1, 9).toLocaleString());\n' +
      'print(fs.readdirSync(".").length);\nfs.mkdirSync("d");\nfs.writeFileSync("d/a.txt", "あ\\n");\nfs.appendFileSync("d/a.txt", "b");\n' +
      'print(fs.readFileSync("d/a.txt", "utf8"), fs.readFileSync("d/a.txt").length);\n' +
      'try {\n  fs.readFileSync("none.txt", "utf8");\n} catch (e) {\n  print(e.message);\n}\n',
    expected:
      '{"a":1,"b":[1,2]} 0.3333333333333333 0.30000000000000004 [1,"x"]\n9 2025/1/1 9:00:00\n' +
      "0\nあ\nb 5\nENOENT: no such file or directory, open 'none.txt'",
  },
  {
    language: 'PYTHON',
    title: 'Python の数値',
    // The order of a set of strings depends on the hash seed (PYTHON_ENV);
    // both sides stop at the same memory limit (limitPythonMemory).
    code:
      'import datetime, os\nprint(1 / 3, 10 ** 20, round(2.5), round(3.5), 7 // -2)\n' +
      'print({"apple", "banana", "cherry"}, datetime.datetime.fromtimestamp(0).hour, os.listdir("."))\nopen("left.txt", "w").close()\n' +
      'a = []\ntry:\n    while True:\n        a.append(bytearray(10_000_000))\nexcept MemoryError:\n    n = len(a)\n    a = None\n    print(15 < n < 26)\n' +
      'import sys\nclass A:\n    def __del__(self):\n        print("del")\nkept = A()\nsys.stdout.flush()\nsys.stdout.buffer.write(b"raw\\n")\n',
    expected: "0.3333333333333333 100000000000000000000 2 4 -4\n{'apple', 'cherry', 'banana'} 9 []\nTrue\nraw\ndel",
  },
  {
    language: 'JAVA',
    title: 'Java の数値と HashMap',
    code: [
      'import java.util.*;',
      '',
      'void main() {',
      '    Map<String, Integer> m = new HashMap<>();',
      '    for (String s : new String[] { "banana", "apple", "cherry", "date" }) m.put(s, s.length());',
      '    IO.println(Long.MAX_VALUE + 1);',
      '    IO.println(1e10 + " " + 0.1f + " " + 1.0 / 3 + " " + String.format("%.2f|%,d", 2.345, 1234567));',
      '    IO.println(m);',
      '    IO.println(java.time.LocalDate.of(2025, 12, 23).format(java.time.format.DateTimeFormatter.ofPattern("E MMM")));',
      '}',
      '',
    ].join('\n'),
    expected: '-9223372036854775808\n1.0E10 0.1 0.3333333333333333 2.35|1,234,567\n{banana=6, date=4, apple=5, cherry=6}\n火 12月',
  },
] as const;

let examId = '';
// What the browser's run actually printed for each case (the preview's
// request body), compared byte for byte with the judge's stored output.
const browserStdout: string[] = [];

test.beforeAll(async ({ playwright, baseURL }) => {
  const request = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(request);
  const post = async (url: string, data: unknown) => {
    const res = await request.post(url, { data });
    expect(res.ok(), `${url} → ${res.status()} ${await res.text()}`).toBeTruthy();
    return res.json();
  };
  const { exam } = await post('/api/exams', { title: TITLE, mode: 'EXAM', timeLimitMinutes: 30, maxAttempts: 1 });
  examId = exam.id;
  for (const [i, c] of CASES.entries()) {
    const { task } = await post(`/api/exams/${exam.id}/tasks`, {
      order: i,
      title: c.title,
      statementMarkdown: '出力するだけの問題です。',
      points: 10,
      language: c.language,
    });
    await post(`/api/tasks/${task.id}/test-cases`, { input: '', expectedOutput: c.expected, isSample: true, order: 0 });
  }
  expect((await request.patch(`/api/exams/${exam.id}`, { data: { status: 'PUBLISHED' } })).ok()).toBeTruthy();
  await request.post('/api/auth/logout');
  await apiLogin(request, 'parity01');
  await request.dispose();
});

test('the browser preview and the judge agree on C / JS / Python / Java', async ({ page }) => {
  test.setTimeout(600_000); // first clang (~106MB) + Pyodide downloads
  await page.goto('/login');
  await page.getByLabel('学籍番号').fill('parity01');
  await page.getByLabel('パスワード', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await expect(page.getByRole('heading', { name: '生徒ダッシュボード' })).toBeVisible();

  // Start the exam directly (the dashboard's runtime gate would wait for
  // clang/Pyodide first; the task page downloads them on demand anyway).
  await page.evaluate(async (id) => {
    await fetch(`/api/student/exams/${id}/attempts`, { method: 'POST', credentials: 'include' });
  }, examId);
  const exam = await page.evaluate(async (id) => (await fetch(`/api/student/exams/${id}`)).json(), examId);

  for (const [i, c] of CASES.entries()) {
    await page.goto(`/student/exams/${examId}/tasks/${exam.exam.tasks[i].id}`);
    await setEditorCode(page, c.code);
    // Browser preview: must be AC with exactly the expected output.
    const runRequest = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/run'), {
      timeout: 540_000,
    });
    await page.getByRole('button', { name: '▶ 実行', exact: true }).click();
    const sent = (await runRequest).postDataJSON() as { outcomes: Array<{ stdout: string }> };
    browserStdout[i] = sent.outcomes[0].stdout;
    // The run is over once it was sent: a wrong output fails here at once.
    expect(browserStdout[i].trimEnd(), c.title).toBe(c.expected);
    await expect(page.getByText('全テストケース正解（AC）')).toBeVisible();
    await expect(page.getByText('✓ 下書きを保存しました')).toBeVisible();
  }

  // Final submit → graded on the judge in the background.
  await page.getByRole('button', { name: '試験を提出する' }).click();
  await page.getByRole('button', { name: '最終提出する' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '提出する' }).click();
  await expect(page.getByText('提出完了')).toBeVisible({ timeout: 120_000 });
  await expect(page.getByText(`合計: ${CASES.length * 10} / ${CASES.length * 10} 点`)).toBeVisible();
});

test('the judge’s stored output is byte-identical to what the browser printed', async ({ playwright, baseURL }) => {
  expect(browserStdout).toHaveLength(CASES.length); // the previous test captured them
  const request = await playwright.request.newContext({ baseURL });
  await apiLogin(request, TEACHER);
  const results = await (await request.get(`/api/exams/${examId}/results`)).json();
  const student = results.students.find((s: { studentNumber: string }) => s.studentNumber === 'parity01');
  const detail = await (await request.get(`/api/exams/${examId}/students/${student.id}/submission-detail`)).json();
  for (const [i, c] of CASES.entries()) {
    const t = detail.tasks[i];
    expect(t.overallStatus, c.title).toBe('AC');
    // Raw strings: a trailing newline or any other byte of difference fails.
    expect(t.results[0].actualOutput, c.title).toBe(browserStdout[i]);
    expect(browserStdout[i].trimEnd(), c.title).toBe(c.expected);
  }
  await request.dispose();
});
