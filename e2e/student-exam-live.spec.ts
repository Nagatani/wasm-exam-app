import { expect, test } from './test';
import { apiLogin, apiLoginTeacher, PASSWORD, setEditorCode } from './helpers';

const TITLE = 'E2E 受験中の変更';

test('exam: a run can be stopped, and the teacher’s changes reach the page while answering', async ({
  page,
  playwright,
  baseURL,
}) => {
  const teacher = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(teacher);
  const { exam } = await (
    await teacher.post('/api/exams', { data: { title: TITLE, mode: 'EXAM', timeLimitMinutes: 30, maxAttempts: 1 } })
  ).json();
  const taskIds: string[] = [];
  for (const [order, title] of ['一問目', '二問目'].entries()) {
    const { task } = await (
      await teacher.post(`/api/exams/${exam.id}/tasks`, {
        data: { order, title, points: 10, language: 'JS', starterCode: '', statementMarkdown: `${title}の説明` },
      })
    ).json();
    taskIds.push(task.id);
    await teacher.post(`/api/tasks/${task.id}/test-cases`, {
      data: { input: '1\n', expectedOutput: '1', isSample: true, order: 0 },
    });
  }
  expect((await teacher.patch(`/api/exams/${exam.id}`, { data: { status: 'PUBLISHED' } })).ok()).toBeTruthy();
  const student = await playwright.request.newContext({ baseURL });
  await apiLogin(student, 'live01');
  const { user } = await (await student.get('/api/auth/me')).json();
  await student.dispose();

  await page.goto('/login');
  await page.getByLabel('学籍番号').fill('live01');
  await page.getByLabel('パスワード', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await page.locator('li', { hasText: TITLE }).getByRole('button', { name: '受験する' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '開始する' }).click();
  await expect(page.getByText('問題 1: 一問目')).toBeVisible();

  // An endless loop: 停止 ends it at once, and the next run works.
  const run = page.getByRole('button', { name: '▶ 実行', exact: true });
  await setEditorCode(page, 'while (true) {}');
  await run.click();
  await page.getByRole('button', { name: '■ 停止' }).click();
  await expect(page.getByText('実行を停止しました。')).toBeVisible();
  await setEditorCode(page, 'print(1);');
  await run.click();
  await expect(page.getByText('全テストケース正解（AC）')).toBeVisible();

  // Moving on doesn't wait for a run either.
  await setEditorCode(page, 'while (true) {}');
  await run.click();
  await expect(page.getByRole('button', { name: '■ 停止' })).toBeVisible();
  await page.getByRole('button', { name: '次の問題へ →' }).click();
  await expect(page.getByText('問題 2: 二問目')).toBeVisible();

  // More time and a corrected statement arrive with the next autosave.
  const extended = await teacher.put(`/api/exams/${exam.id}/students/${user.id}/time-extension`, {
    data: { extraMinutes: 60 },
  });
  expect(extended.ok()).toBeTruthy();
  await teacher.patch(`/api/tasks/${taskIds[1]}`, { data: { statementMarkdown: '訂正した説明' } });
  await setEditorCode(page, 'print(1); // 二問目');
  await expect(page.getByText('先生が試験時間を変更しました', { exact: false })).toBeVisible();
  await expect(page.getByText('先生がこの問題を修正しました', { exact: false })).toBeVisible();
  await expect(page.getByText('訂正した説明')).toBeVisible();
  await expect(page.getByText(/残り時間: 1:\d\d:\d\d/)).toBeVisible();
  expect(await page.evaluate(() => (window as any).monaco.editor.getModels()[0].getValue())).toContain('二問目');

  // A task read before it was corrected says so when opened again, and a
  // message from the results page is shown at once on coming back to the tab.
  await teacher.patch(`/api/tasks/${taskIds[0]}`, { data: { statementMarkdown: '訂正した一問目' } });
  expect((await teacher.post(`/api/exams/${exam.id}/notices`, { data: { body: '一問目を直しました' } })).ok()).toBeTruthy();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByText('一問目を直しました')).toBeVisible();
  await page.getByRole('button', { name: /^問題 1.*先生が修正しました/ }).click();
  await expect(page.getByText('訂正した一問目')).toBeVisible();
  await expect(page.getByText('先生がこの問題を修正しました', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: '次の問題へ →' }).click();
  await expect(page.getByText('問題 2: 二問目')).toBeVisible();
  await expect(page.getByText('先生がこの問題を修正しました', { exact: false })).toHaveCount(0);

  // The review page: the time left, a link to each task, and the way back to
  // the last one open.
  await page.getByRole('button', { name: '試験を提出する' }).click();
  await expect(page.getByRole('heading', { name: '提出前の確認' })).toBeVisible();
  await expect(page.getByText(/残り時間: 1:\d\d:\d\d/)).toBeVisible();
  await page.getByRole('link', { name: '1. 一問目' }).click();
  await expect(page.getByText('問題 1: 一問目')).toBeVisible();
  await page.getByRole('button', { name: '試験を提出する' }).click();
  await page.goto(page.url());
  await page.getByRole('button', { name: '受験に戻る' }).click();
  await expect(page.getByText('問題 1: 一問目')).toBeVisible();

  await teacher.delete(`/api/exams/${exam.id}`);
  await teacher.dispose();
});

test('an exam that opens while the list is shown can be started without a reload', async ({
  page,
  playwright,
  baseURL,
}) => {
  const teacher = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(teacher);
  const title = 'E2E もうすぐ始まる試験';
  const { exam } = await (
    await teacher.post('/api/exams', { data: { title, mode: 'EXAM', timeLimitMinutes: 30 } })
  ).json();
  await teacher.post(`/api/exams/${exam.id}/tasks`, {
    data: { order: 0, title: '一問', points: 1, language: 'JS', starterCode: '', statementMarkdown: '一問' },
  });
  const opensAt = new Date(Date.now() + 8_000).toISOString();
  expect((await teacher.patch(`/api/exams/${exam.id}`, { data: { status: 'PUBLISHED', opensAt } })).ok()).toBeTruthy();
  await apiLogin(await playwright.request.newContext({ baseURL }), 'live02');

  await page.goto('/login');
  await page.getByLabel('学籍番号').fill('live02');
  await page.getByLabel('パスワード', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'ログイン' }).click();
  const row = page.locator('li', { hasText: title });
  await expect(row).toBeVisible();
  await expect(row.getByRole('button', { name: '受験する' })).toBeEnabled({ timeout: 25_000 });

  await teacher.delete(`/api/exams/${exam.id}`);
  await teacher.dispose();
});

test('an unknown URL says so and leads home', async ({ page }) => {
  await page.goto('/no/such/page');
  await expect(page.getByRole('heading', { name: 'ページが見つかりません' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'ホームに戻る' })).toBeVisible();
});
