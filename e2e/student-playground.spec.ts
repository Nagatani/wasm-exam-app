import { expect, test } from './test';
import { apiLogin, apiLoginTeacher, PASSWORD, editorCode, setEditorCode } from './helpers';

// 自由に試す: a student writes a program, runs it with their own input, and
// finds it again after a reload; logging out wipes it. (Named to run after
// exam-flow.spec.ts, which counts on s001 being the only student.)

test('the playground runs code with your own input and keeps it until logout', async ({ page, playwright, baseURL }) => {
  // The first account is the teacher; make sure play01 isn't it.
  const teacher = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(teacher);
  await teacher.dispose();
  await apiLogin(page.request, 'play01');
  await page.goto('/student');
  await page.getByRole('button', { name: 'メニューを開く', exact: true }).click();
  await page.getByRole('dialog', { name: 'メニュー', exact: true }).getByRole('link', { name: '自由に試す' }).click();
  await expect(page.getByRole('heading', { name: '自由に試す', level: 1 })).toBeVisible();

  await page.getByRole('group', { name: '言語' }).getByRole('button', { name: 'JavaScript' }).click();
  await setEditorCode(page, 'const [a, b] = readline().split(" ").map(Number);\nprint(a * b);\n');
  await page.getByLabel('標準入力').fill('6 7\n');
  await page.getByRole('button', { name: /実行（Ctrl/ }).click();
  const output = page.getByRole('status', { name: '実行結果' });
  await expect(output).toContainText('正常終了');
  await expect(output.locator('pre')).toHaveText('42\n');

  await page.reload();
  await expect(page.getByRole('group', { name: '言語' }).getByRole('button', { name: 'JavaScript' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByLabel('標準入力')).toHaveValue('6 7\n');
  await expect.poll(() => editorCode(page)).toContain('print(a * b)');

  await page.getByRole('button', { name: 'メニューを開く', exact: true }).click();
  await page.getByRole('button', { name: 'ログアウト' }).click();
  await expect(page).toHaveURL(/\/login/);
  const left = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('wasm-exam-playground:')));
  expect(left).toEqual([]);
  // Logging back in starts from the template.
  await page.getByLabel('学籍番号').fill('play01');
  await page.getByLabel('パスワード', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await expect(page.getByRole('heading', { name: '生徒ダッシュボード' })).toBeVisible();
  await page.goto('/playground');
  await expect(page.getByLabel('標準入力')).toHaveValue('');
});

test('the playground closes while an exam is taken, and keeps the work', async ({ page, playwright, baseURL }) => {
  const teacher = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(teacher);
  const { exam } = await (
    await teacher.post('/api/exams', { data: { title: 'E2E 受験中', mode: 'EXAM', timeLimitMinutes: 30, defaultLanguage: 'JS' } })
  ).json();
  await teacher.post(`/api/exams/${exam.id}/tasks`, { data: { title: '一', points: 1 } });
  await teacher.patch(`/api/exams/${exam.id}`, { data: { status: 'PUBLISHED' } });
  await apiLogin(page.request, 'play02');
  await page.goto('/playground');
  await page.getByLabel('標準入力').fill('書きかけ');

  // Opened before the start: closed on coming back to the tab.
  expect((await page.request.post(`/api/student/exams/${exam.id}/attempts`)).ok()).toBeTruthy();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText('「E2E 受験中」の受験中は')).toBeVisible();
  await expect(page.getByLabel('標準入力')).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('「E2E 受験中」の受験中は')).toBeVisible();

  // The exam allows it: open again, with what was written.
  await teacher.patch(`/api/exams/${exam.id}`, { data: { practiceDuringExam: true } });
  await page.getByRole('button', { name: '再読み込み' }).click();
  await expect(page.getByLabel('標準入力')).toHaveValue('書きかけ');
  await teacher.delete(`/api/exams/${exam.id}`);
  await teacher.dispose();
});

const READS_A_FILE = `import java.nio.file.*;
void main() throws Exception {
    int sum = 0;
    for (String line : Files.readAllLines(Path.of("点数.csv"))) sum += Integer.parseInt(line.split(",")[1]);
    IO.println(sum);
}
`;

test('Java and JavaScript programs read files prepared on the playground', async ({ page, playwright, baseURL }) => {
  const teacher = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(teacher);
  await teacher.dispose();
  await apiLogin(page.request, 'play04');
  await page.goto('/playground');
  const language = (name: string) => page.getByRole('group', { name: '言語' }).getByRole('button', { name, exact: true });
  await language('Java').click();
  await setEditorCode(page, READS_A_FILE);
  const run = () => page.getByRole('button', { name: /実行（Ctrl/ }).click();
  const output = page.getByRole('status', { name: '実行結果' });

  await page.getByRole('button', { name: '+ 入力ファイルを追加' }).click();
  await run();
  await expect(output).toContainText('ファイル名を入力してください');
  await page.getByRole('button', { name: '入力ファイル 1 を削除' }).click();

  // What Excel on Windows saves: Shift_JIS, CRLF.
  const csv = Buffer.from([0x88, 0xc0, ...Buffer.from(',40\r\nb,2\r\n')]);
  await page.getByLabel('手元のファイルを入力ファイルにする').setInputFiles({ name: '点数.csv', mimeType: 'text/csv', buffer: csv });
  await expect(page.getByLabel('入力ファイル 1 の内容')).toHaveValue('安,40\nb,2\n');
  await run();
  await expect(output.locator('pre').first()).toHaveText('42\n');
  await page.screenshot({ path: test.info().outputPath('files.png'), fullPage: true });

  await page.getByLabel('入力ファイル 1 の内容').fill('a,1\nb,2\n');
  await page.reload();
  await expect(page.getByLabel('入力ファイル 1 のファイル名')).toHaveValue('点数.csv');
  await run();
  await expect(output.locator('pre').first()).toHaveText('3\n');

  // The same files for another language.
  await language('JavaScript').click();
  await setEditorCode(page, 'print(fs.readFileSync("点数.csv", "utf8").trim().split("\\n").length, "行");');
  await run();
  await expect(output.locator('pre').first()).toHaveText('2 行\n');
});

const WRITES_A_FILE = `import java.nio.file.*;
void main() throws Exception {
    String line = IO.readln();
    Files.writeString(Path.of("result.txt"), "wrote " + line + "\\n");
    Files.write(Path.of("data.bin"), new byte[]{0, 1, (byte) 255});
    IO.println("done");
}
`;

test('the files a Java program writes are shown, but not for a hidden test and not to the server', async ({
  page,
  playwright,
  baseURL,
}) => {
  const teacher = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(teacher);
  const { exam } = await (
    await teacher.post('/api/exams', { data: { title: 'E2E ファイル', mode: 'PRACTICE', defaultLanguage: 'JAVA' } })
  ).json();
  const { task } = await (await teacher.post(`/api/exams/${exam.id}/tasks`, { data: { title: '書き込み', points: 1 } })).json();
  for (const [input, isSample] of [['sample', true], ['secret', false]] as const) {
    const res = await teacher.post(`/api/tasks/${task.id}/test-cases`, { data: { input, expectedOutput: 'done', isSample } });
    expect(res.ok()).toBeTruthy();
  }
  await teacher.patch(`/api/exams/${exam.id}`, { data: { status: 'PUBLISHED' } });

  await apiLogin(page.request, 'play03');
  await page.goto('/playground');
  await page.getByRole('group', { name: '言語' }).getByRole('button', { name: 'Java', exact: true }).click();
  await setEditorCode(page, WRITES_A_FILE);
  await page.getByLabel('標準入力').fill('hello');
  await page.getByRole('button', { name: /実行（Ctrl/ }).click();
  const output = page.getByRole('status', { name: '実行結果' });
  await expect(output.getByText('プログラムが書いたファイル')).toBeVisible();
  await expect(output.locator('details', { hasText: 'result.txt' }).locator('pre')).toHaveText('wrote hello\n');
  await expect(output.locator('details', { hasText: 'data.bin' }).locator('pre')).toHaveText('00 01 ff');

  await page.goto(`/student/practice/exams/${exam.id}/tasks/${task.id}`);
  await setEditorCode(page, WRITES_A_FILE);
  const request = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/practice/tasks/${task.id}/run`));
  await page.getByRole('button', { name: /^▶ 実行/ }).first().click();
  const sent = (await request).postDataJSON() as { outcomes: object[] };
  expect(sent.outcomes.map((o) => Object.keys(o).sort())).toEqual(Array(2).fill(['stage', 'stdout', 'testCaseId', 'timeMs']));
  await expect(page.getByText('テストケース 2 / 2 件 通過')).toBeVisible();
  await expect(page.getByText('wrote sample')).toBeVisible();
  await expect(page.getByText('wrote secret')).toHaveCount(0);
  await teacher.delete(`/api/exams/${exam.id}`);
  await teacher.dispose();
});
