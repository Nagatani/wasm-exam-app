import { expect, test } from './test';
import { apiLogin, apiLoginTeacher, PASSWORD, setEditorCode, waitForEditor } from './helpers';

// What a student sees when something other than their program fails.

test.use({ expectedProblems: [/^503 from|pyodide/i] });

test('exam: a failed save is seen with the results hidden, and a task that failed to load can be opened', async ({ page, playwright, baseURL }) => {
  const teacher = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(teacher);
  const post = async (url: string, data: unknown) => (await teacher.post(url, { data })).json();
  const TITLE = 'E2E 通信の失敗';
  const { exam } = await post('/api/exams', { title: TITLE, mode: 'EXAM', timeLimitMinutes: 30 });
  for (const title of ['一問目', '二問目', '三問目']) {
    const { task } = await post(`/api/exams/${exam.id}/tasks`, { title, points: 10, language: 'JS', starterCode: `// ${title}\n` });
    await post(`/api/tasks/${task.id}/test-cases`, { input: '', expectedOutput: 'ok', isSample: true, order: 0 });
  }
  await teacher.patch(`/api/exams/${exam.id}`, { data: { status: 'PUBLISHED' } });
  await apiLogin(await playwright.request.newContext({ baseURL }), 'failures01');

  await page.goto('/login');
  await page.getByLabel('学籍番号').fill('failures01');
  await page.getByLabel('パスワード', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await page.locator('li', { hasText: TITLE }).getByRole('button', { name: '受験する' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '開始する' }).click();
  await waitForEditor(page);

  // With the results column hidden, a failed save and a stopped move show
  // above the editor.
  await page.getByRole('button', { name: /実行結果/ }).first().click();
  await expect(page.getByRole('button', { name: '▶ 実行', exact: true })).toBeHidden();
  const saveFailure = page.getByText(/下書きを保存できませんでした/).filter({ visible: true });
  await page.route('**/draft', (route) => route.fulfill({ status: 503, json: { error: '混み合っています。' } }));
  await setEditorCode(page, 'print("one");');
  await expect(saveFailure).toBeVisible();
  await page.getByRole('button', { name: '次の問題へ →' }).click();
  await expect(page.getByText(/移動を中止しました/).filter({ visible: true })).toBeVisible();
  await page.unroute('**/draft');
  await page.getByRole('button', { name: '今すぐ再試行' }).filter({ visible: true }).click();
  await expect(saveFailure).toHaveCount(0);

  // The next task doesn't load once: the page says so instead of showing the
  // previous task, and loads it by itself.
  await page.route('**/api/student/tasks/*', (route) => route.fulfill({ status: 503, json: { error: '混み合っています。' } }), { times: 1 });
  await page.getByRole('button', { name: '次の問題へ →' }).click();
  await expect(page.getByRole('heading', { name: '表示できませんでした' })).toBeVisible();
  await expect(page.getByText('問題 1: 一問目')).toHaveCount(0);
  await expect(page.getByText('問題 2: 二問目')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: /^問題 1/ }).click();
  await expect(page.getByText('問題 1: 一問目')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).monaco?.editor.getModels()[0]?.getValue())).toBe('print("one");');
});

test('practice: Python that failed to load is no compile error and is not recorded', async ({ page, playwright, baseURL }) => {
  const teacher = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(teacher);
  const post = async (url: string, data: unknown) => (await teacher.post(url, { data })).json();
  const { exam } = await post('/api/exams', { title: 'E2E 読み込み失敗の演習', mode: 'PRACTICE' });
  const { task } = await post(`/api/exams/${exam.id}/tasks`, { title: '足し算', points: 10, language: 'PYTHON' });
  await post(`/api/tasks/${task.id}/test-cases`, { input: '1', expectedOutput: '1', isSample: true, order: 0 });
  await teacher.patch(`/api/exams/${exam.id}`, { data: { status: 'PUBLISHED' } });
  await apiLogin(await playwright.request.newContext({ baseURL }), 'failures02');

  await page.context().route(/pyodide/, (route) => route.abort());
  await page.goto(`/login?next=/student/practice/exams/${exam.id}/tasks/${task.id}`);
  await page.getByLabel('学籍番号').fill('failures02');
  await page.getByLabel('パスワード', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await waitForEditor(page);
  await setEditorCode(page, 'print(input())');
  let submitted = 0;
  page.on('request', (r) => {
    if (r.url().endsWith('/submit')) submitted += 1;
  });
  await page.getByRole('button', { name: '提出する' }).click();
  await expect(page.getByText(/Pyodide）の読み込みに失敗しました/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/コンパイルエラー/)).toHaveCount(0);
  expect(submitted).toBe(0);
});
