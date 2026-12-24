import type { Page } from '@playwright/test';
import { expect, test } from './test';
import { apiLogin, apiLoginTeacher, PASSWORD, setEditorCode, waitForEditor } from './helpers';

const TITLE = 'E2E 2つの画面で開く試験';
const editorCode = (page: Page) =>
  page.evaluate(() => (window as any).monaco?.editor.getModels()[0]?.getValue() ?? null);
const saved = (page: Page) => expect(page.getByText('✓ 下書きを保存しました')).toBeVisible();

// The same task open twice: the older screen never replaces the newer answer
// by itself; the student picks, and at time-up the server's draft counts.
test('a draft changed on another screen is not overwritten: the student chooses', async ({ page, playwright, baseURL }, testInfo) => {
  const teacher = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(teacher);
  const post = async (url: string, data: unknown) => (await teacher.post(url, { data })).json();
  const { exam } = await post('/api/exams', { title: TITLE, mode: 'EXAM', timeLimitMinutes: 30, maxAttempts: 1 });
  for (const title of ['一問目', '二問目']) {
    const { task } = await post(`/api/exams/${exam.id}/tasks`, { title, points: 10, language: 'JS', starterCode: '// はじめ\n' });
    await post(`/api/tasks/${task.id}/test-cases`, { input: '', expectedOutput: 'ok', isSample: true, order: 0 });
  }
  await teacher.patch(`/api/exams/${exam.id}`, { data: { status: 'PUBLISHED' } });
  const seed = await playwright.request.newContext({ baseURL });
  await apiLogin(seed, 'twotabs01');

  await page.clock.install();
  await page.goto('/login');
  await page.getByLabel('学籍番号').fill('twotabs01');
  await page.getByLabel('パスワード', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await page.locator('li', { hasText: TITLE }).getByRole('button', { name: '受験する' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '開始する' }).click();
  await waitForEditor(page);

  // Another computer: its own storage, the same student.
  const other = await (await page.context().browser()!.newContext({ baseURL, storageState: await seed.storageState() })).newPage();
  await other.goto(page.url());
  await setEditorCode(other, 'print("new");');
  await saved(other);

  // The older screen, still at the starter code: a small edit asks.
  await setEditorCode(page, 'print("old");');
  const dialog = page.getByRole('alertdialog', { name: 'この問題は、別の画面でも編集されています' });
  await expect(dialog).toContainText('print("new");');
  await expect(dialog).toContainText('print("old");');
  await page.screenshot({ path: testInfo.outputPath('conflict.png') });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await other.reload();
  await expect.poll(() => editorCode(other)).toBe('print("new");');
  await dialog.getByRole('button', { name: '別の画面の内容を使う' }).click();
  await expect.poll(() => editorCode(page)).toBe('print("new");');
  // Nothing is left to save, so the refused save stops no move.
  await page.getByRole('button', { name: '次の問題へ →' }).click();
  await expect(page.getByText('問題 2: 二問目')).toBeVisible();
  await page.getByRole('button', { name: /^問題 1/ }).click();
  await expect(page.getByText('問題 1: 一問目')).toBeVisible();
  await expect.poll(() => editorCode(page)).toBe('print("new");');
  await setEditorCode(page, 'print("newer");');
  await saved(page);

  // Now the other one is behind: a move stops and asks; keeping its code saves it.
  await setEditorCode(other, 'print("kept");');
  await other.getByRole('button', { name: '次の問題へ →' }).click();
  await other.getByRole('alertdialog').getByRole('button', { name: 'この画面の内容を残す' }).click();
  await saved(other);
  await expect(other.getByText('問題 1: 一問目')).toBeVisible();
  await other.reload();
  await expect.poll(() => editorCode(other)).toBe('print("kept");');

  // An answer that got lost is this screen's own save, not somebody else's.
  await other.route('**/draft', async (route) => {
    await route.fetch();
    await route.abort();
  }, { times: 1 });
  await setEditorCode(other, 'print("lost");');
  await expect(other.getByText(/下書きを保存できませんでした/)).toBeVisible();
  await setEditorCode(other, 'print("ok");');
  await saved(other);
  await expect(other.getByRole('alertdialog')).toHaveCount(0);

  // Time runs out while the first screen is asked.
  await setEditorCode(page, 'print("left");');
  await expect(dialog).toBeVisible();
  const SKIP_MS = 31 * 60_000;
  await page.route(/\/api\/student\/exams\/[^/]+(\/attempt)?$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json().catch(() => null);
    if (body && typeof body.serverNow === 'string') {
      body.serverNow = new Date(Date.parse(body.serverNow) + SKIP_MS).toISOString();
    }
    await route.fulfill({ response, json: body });
  });
  await page.clock.fastForward(SKIP_MS);
  await expect(page.getByText('合計: 10 / 20 点')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('heading', { name: /提出に含まれていないコード/ })).toBeVisible();
  // (Folded there until opened.)
  await expect(page.getByText('print("left");')).toHaveCount(1);
});
