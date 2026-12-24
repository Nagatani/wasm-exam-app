import { expect, test } from './test';
import { apiLoginTeacher, setEditorCode, waitForEditor } from './helpers';

// Two people on one task, saving and then previewing, and what 新規作成 and
// 複製 lead to.

test.use({ expectedProblems: [/409/] });

test('a conflicting edit is compared, and saving leads to the preview', async ({ page }) => {
  await apiLoginTeacher(page.request);
  const send = async (method: 'post' | 'put' | 'patch', url: string, data: unknown) => {
    const res = await page.request[method](url, { data });
    expect(res.ok(), `${url} → ${res.status()}`).toBeTruthy();
    return res.json();
  };
  const { exam } = await send('post', '/api/exams', {
    title: 'E2E 競合', mode: 'EXAM', timeLimitMinutes: 30, defaultLanguage: 'JS',
  });
  const { task } = await send('post', `/api/exams/${exam.id}/tasks`, {
    title: '和', points: 10, statementMarkdown: '最初の文\n2行目', starterCode: '// 初期コード',
  });
  await send('post', `/api/tasks/${task.id}/test-cases/bulk`, { cases: [{ input: '1 2\n', expectedOutput: '3', isSample: true }] });
  await send('put', `/api/tasks/${task.id}/solutions/JS`, { code: "const [a, b] = readline().split(' ').map(Number);\nprint(a + b);" });

  await page.goto(`/teacher/exams/${exam.id}/tasks/${task.id}`);
  await waitForEditor(page);
  const statement = page.locator('#task-statement');
  const title = page.getByLabel('タイトル');
  const dialog = page.getByRole('alertdialog', { name: '同じ項目が、先に変更されています' });

  // Decide later: nothing is saved, and the banner says why.
  await send('patch', `/api/tasks/${task.id}`, { title: '相手の題名', statementMarkdown: '最初の文\n相手の2行目' });
  await title.fill('自分の題名');
  await page.getByRole('button', { name: 'すべて保存' }).click();
  await expect(dialog).toContainText('相手の題名');
  await page.screenshot({ path: test.info().outputPath('conflict-short.png') });
  await dialog.getByRole('button', { name: 'あとで決める' }).click();
  await expect(page.getByText(/基本情報（.*先に変更しています/)).toBeVisible();

  // Mine wins.
  await page.getByRole('button', { name: 'すべて保存' }).click();
  await dialog.getByRole('button', { name: '自分の内容で保存' }).click();
  await expect(page.getByText(/未保存の変更があります/)).toHaveCount(0);
  await expect(title).toHaveValue('自分の題名');

  // Theirs wins; the diff is of the two statements.
  await expect(statement).toHaveValue('最初の文\n相手の2行目');
  await send('patch', `/api/tasks/${task.id}`, { statementMarkdown: '最初の文\n相手がまた変えた2行目' });
  await statement.fill('最初の文\n自分の2行目');
  await page.getByRole('button', { name: 'すべて保存' }).click();
  await expect(dialog.getByRole('table')).toContainText('相手がまた変えた2行目');
  await page.screenshot({ path: test.info().outputPath('conflict-diff.png') });
  await dialog.getByRole('button', { name: '相手の内容にする' }).click();
  await expect(statement).toHaveValue('最初の文\n相手がまた変えた2行目');
  await expect(page.getByText(/未保存の変更があります/)).toHaveCount(0);

  // Unsaved → 保存してプレビュー, where the solution can be tried.
  await title.fill('プレビューする題名');
  await page.getByRole('button', { name: '生徒画面でプレビュー' }).click();
  await page.getByRole('button', { name: '保存してプレビュー' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /プレビューする題名/ })).toBeVisible();
  await waitForEditor(page);
  await expect(page.getByRole('list', { name: '問題の条件' })).toContainText('配点: 10点');
  await setEditorCode(page, '// 書きかけ');
  await page.getByRole('button', { name: '解答例を入れる' }).click();
  await page.getByRole('button', { name: /実行（プレビュー）/ }).click();
  await expect(page.getByText('AC').first()).toBeVisible();
  await expect(page.getByRole('button', { name: '初期コードに戻す' })).toBeVisible();
  await page.getByText('自由入力で実行').first().click();
  await page.screenshot({ path: test.info().outputPath('preview.png') });
});

test('selecting text in a test case never moves the row; the handle does', async ({ page }) => {
  await apiLoginTeacher(page.request);
  const { exam } = await (await page.request.post('/api/exams', { data: { title: 'E2E 並び替え', mode: 'PRACTICE', defaultLanguage: 'JS' } })).json();
  const { task } = await (await page.request.post(`/api/exams/${exam.id}/tasks`, { data: { title: '並び', points: 1 } })).json();
  await page.request.post(`/api/tasks/${task.id}/test-cases/bulk`, {
    data: { cases: ['first', 'second'].map((input) => ({ input, expectedOutput: 'x' })) },
  });
  await page.goto(`/teacher/exams/${exam.id}/tasks/${task.id}`);
  const inputs = page.locator('[data-case-row]').getByLabel('入力', { exact: false });
  await expect(inputs.first()).toHaveValue('first');
  const order = async () => {
    const res = await (await page.request.get(`/api/tasks/${task.id}`)).json();
    return res.task.testCases.map((c: { input: string }) => c.input);
  };
  await inputs.first().selectText();
  await inputs.first().dragTo(page.locator('[data-case-row]').nth(1));
  expect(await order()).toEqual(expect.arrayContaining(['first', 'second']));
  expect((await order())[0]).toBe('first');
  await page.getByTitle('ドラッグして並び替え').first().dragTo(page.locator('[data-case-row]').nth(1));
  await expect.poll(order).toEqual(['second', 'first']);
});

test('a copy says so, and forgetting the password starts with one question', async ({ page }) => {
  await apiLoginTeacher(page.request);
  await page.request.post('/api/exams', { data: { title: 'E2E 複製元', mode: 'PRACTICE', defaultLanguage: 'JS' } });
  await page.goto('/teacher/exams');
  const row = page.getByRole('listitem').filter({ hasText: 'E2E 複製元' }).first();
  await row.getByRole('button', { name: /操作|その他/ }).click();
  await page.getByRole('menuitem', { name: /^複製/ }).click();
  const notice = page.getByRole('status').filter({ hasText: '非公開（下書き）で複製しました' });
  await notice.getByRole('link', { name: '開く' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /E2E 複製元/ })).toBeVisible();

  await page.request.post('/api/auth/logout');
  await page.goto('/forgot-password');
  await expect(page.getByRole('heading', { name: 'リカバリーコードを控えていますか？' })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('forgot.png') });
  await page.getByRole('button', { name: /はい/ }).click();
  await page.getByLabel(/学籍番号/).fill('s999');
  await page.getByRole('button', { name: 'コードがないので、先生に申請する' }).click();
  await expect(page.getByLabel(/学籍番号/)).toHaveValue('s999');
});
