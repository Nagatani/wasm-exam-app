import { type Page } from '@playwright/test';
import { expect, test } from './test';
import { apiLogin, apiLoginTeacher, PASSWORD, setEditorCode } from './helpers';

// (Named to run after exam-flow.spec.ts, which counts on s001 being the only
// student while it runs.)

const editorCode = (page: Page) =>
  page.evaluate(() => (window as any).monaco?.editor.getModels()[0]?.getValue() ?? null);

test('exam: the browser’s Back saves the task left, and an unsaved edit is offered after a reload', async ({
  page,
  playwright,
  baseURL,
}) => {
  const request = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(request);
  const { exam } = await (
    await request.post('/api/exams', { data: { title: 'E2E 問題の切り替え', mode: 'EXAM', timeLimitMinutes: 30 } })
  ).json();
  for (const [order, title] of ['一問目', '二問目'].entries()) {
    const { task } = await (
      await request.post(`/api/exams/${exam.id}/tasks`, {
        data: { order, title, points: 10, language: 'JS', starterCode: `// ${title}\n`, statementMarkdown: title },
      })
    ).json();
    await request.post(`/api/tasks/${task.id}/test-cases`, {
      data: { input: '1\n', expectedOutput: '1', isSample: true, order: 0 },
    });
  }
  expect((await request.patch(`/api/exams/${exam.id}`, { data: { status: 'PUBLISHED' } })).ok()).toBeTruthy();
  await request.post('/api/auth/logout');
  await apiLogin(request, 'switch01');
  await request.dispose();

  await page.goto('/login');
  await page.getByLabel('学籍番号').fill('switch01');
  await page.getByLabel('パスワード', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await page.locator('li', { hasText: 'E2E 問題の切り替え' }).getByRole('button', { name: '受験する' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '開始する' }).click();
  await expect(page.getByText('問題 1: 一問目')).toBeVisible();
  await setEditorCode(page, 'print("one");');
  await page.getByRole('button', { name: '次の問題へ →' }).click();
  await expect(page.getByText('問題 2: 二問目')).toBeVisible();
  await expect.poll(() => editorCode(page)).toBe('// 二問目\n');

  // A result of this task must not stay on the other one.
  await setEditorCode(page, 'print("two");');
  await page.getByRole('button', { name: '▶ 実行', exact: true }).click();
  await expect(page.getByText('不正解（WA）').first()).toBeVisible();
  await setEditorCode(page, 'print("two!");');

  // Back skips the page's own save-before-leave: the edit is saved anyway.
  const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith('/draft'));
  await page.goBack();
  expect((await saved).ok()).toBeTruthy();
  await expect(page.getByText('問題 1: 一問目')).toBeVisible();
  await expect.poll(() => editorCode(page)).toBe('print("one");');
  await expect(page.getByText('不正解（WA）')).toHaveCount(0);
  await expect(page.getByText('● 未保存の変更があります（まもなく自動保存）')).toHaveCount(0);
  await page.goForward();
  await expect(page.getByText('問題 2: 二問目')).toBeVisible();
  await expect.poll(() => editorCode(page)).toBe('print("two!");');
  await expect(page.getByRole('button', { name: '復元する' })).toHaveCount(0);

  // Back and forward again before a slow save has finished: the task waits for
  // it, instead of showing (and then saving again) the draft from before.
  await page.route('**/draft', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    await route.continue();
  });
  await setEditorCode(page, 'print("slow");');
  await page.goBack();
  await expect(page.getByText('問題 1: 一問目')).toBeVisible();
  await page.goForward();
  await expect(page.getByText('問題 2: 二問目')).toBeVisible();
  await expect.poll(() => editorCode(page)).toBe('print("slow");');
  await expect(page.getByText('● 未保存の変更があります（まもなく自動保存）')).toHaveCount(0);
  await page.unroute('**/draft');

  // 受験を再開する goes back to the task that was open, not the first one.
  await page.goto('/student');
  await page.getByRole('button', { name: '受験を再開する' }).click();
  await expect(page.getByText('問題 2: 二問目')).toBeVisible();
  await expect.poll(() => editorCode(page)).toBe('print("slow");');

  // Saving fails and the page is reloaded: this browser's copy is offered.
  await page.route('**/draft', (route) => route.abort());
  await setEditorCode(page, 'print("three");');
  await page.waitForTimeout(800); // the backup's debounce
  await page.reload();
  await expect.poll(() => editorCode(page)).toBe('print("slow");');
  await page.getByRole('button', { name: '復元する' }).click();
  await expect.poll(() => editorCode(page)).toBe('print("three");');
  await page.unroute('**/draft');
  await page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith('/draft') && r.ok());

  // The server is away while the page loads: no login page, and it comes back
  // by itself.
  await page.route('**/api/auth/me', (route) => route.abort());
  await page.reload();
  await expect(page.getByText('自動で再接続を試みています')).toBeVisible();
  await page.unroute('**/api/auth/me');
  await expect(page.getByText('問題 2: 二問目')).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => editorCode(page)).toBe('print("three");');
});
