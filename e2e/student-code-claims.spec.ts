import { expect, test } from '@playwright/test';
import { apiLogin, apiLoginTeacher, PASSWORD, setEditorCode } from './helpers';

const TITLE = 'E2E 通信が切れた試験';
const SUM = 'const [a, b] = readline().split(" ").map(Number);\nprint(a + b);';

// The connection is lost until after the deadline: the code left in the
// browser goes to the teacher, who compares it and has it graded.
test('unsaved code is claimed by the student and accepted by the teacher', async ({ page, playwright, baseURL }, testInfo) => {
  const teacher = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(teacher);
  const post = async (url: string, data: unknown) => (await teacher.post(url, { data })).json();
  const { exam } = await post('/api/exams', { title: TITLE, mode: 'EXAM', timeLimitMinutes: 30, maxAttempts: 1 });
  const { task } = await post(`/api/exams/${exam.id}/tasks`, { title: '足し算', points: 10, language: 'JS' });
  await post(`/api/tasks/${task.id}/test-cases`, { input: '1 2', expectedOutput: '3', isSample: true, order: 0 });
  await teacher.patch(`/api/exams/${exam.id}`, { data: { status: 'PUBLISHED' } });
  const seed = await playwright.request.newContext({ baseURL });
  await apiLogin(seed, 'claim01');

  await page.clock.install();
  await page.goto('/login');
  await page.getByLabel('学籍番号').fill('claim01');
  await page.getByLabel('パスワード', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await page.locator('li', { hasText: TITLE }).getByRole('button', { name: '受験する' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '開始する' }).click();
  await setEditorCode(page, 'print(0);');
  await expect(page.getByText('✓ 下書きを保存しました')).toBeVisible();

  await page.route('**/draft', (route) => route.abort());
  await setEditorCode(page, SUM);
  await expect
    .poll(() => page.evaluate(() => Object.values(localStorage).some((v) => v.includes('readline().split'))))
    .toBe(true);
  // The deadline passes: the server's clock moves with the page's fake one.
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
  await expect(page.getByText('合計: 0 / 10 点')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('heading', { name: /提出に含まれていないコード/ })).toBeVisible();
  await page.getByRole('button', { name: '先生に申告する' }).click();
  await page.getByLabel('何があったか（任意）').fill('途中から保存できませんでした。');
  await page.screenshot({ path: testInfo.outputPath('student-claim.png'), fullPage: true });
  await page.getByRole('button', { name: 'このコードを申告する' }).click();
  await expect(page.getByText('申告済み（先生の確認を待っています）')).toBeVisible();
  await expect(page.getByRole('button', { name: '先生に申告する' })).toHaveCount(0);

  const context = await page.context().browser()!.newContext({ baseURL, storageState: await teacher.storageState() });
  const desk = await context.newPage();
  await desk.goto('/teacher');
  await desk.getByRole('link', { name: `${TITLE}（1件）` }).click();
  const claim = desk.getByRole('listitem', { name: /claim01 の申告/ });
  await expect(claim).toContainText('途中から保存できませんでした。');
  await claim.getByRole('button', { name: '提出との差分を見る' }).click();
  await expect(desk.getByRole('dialog')).toContainText('print(a + b);');
  await desk.getByRole('dialog').getByRole('button', { name: '閉じる' }).last().click();
  await claim.getByLabel(/生徒への返事/).fill('状況を確認しました。');
  await desk.screenshot({ path: testInfo.outputPath('teacher-claim.png'), fullPage: true });
  await claim.getByRole('button', { name: '採用して採点する' }).click();
  await desk.getByRole('alertdialog').getByRole('button', { name: '採用して採点する' }).click();
  await expect(desk.getByText('対応済みの申告（1件）')).toBeVisible({ timeout: 30_000 });
  const row = desk.getByRole('row').filter({ has: desk.getByRole('rowheader', { name: 'claim01' }) });
  await expect(row).toContainText('AC');

  // 講評 on the whole attempt, from the same row.
  await row.getByRole('button', { name: /の詳細を開く$/ }).click();
  await desk.getByRole('button', { name: '提出コードと結果を表示' }).click();
  await desk.getByLabel('試験全体への講評').fill('落ち着いて対応できました。');
  await desk.getByRole('button', { name: 'コメントを保存' }).first().click();
  await expect(desk.getByText('保存しました')).toBeVisible();
  await context.close();

  await page.reload();
  await expect(page.getByText('合計: 10 / 10 点')).toBeVisible();
  await expect(page.getByText(/採用されました/)).toBeVisible();
  await expect(page.getByText('先生から: 状況を確認しました。')).toBeVisible();
  await expect(page.getByText('落ち着いて対応できました。')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('student-accepted.png'), fullPage: true });
  await teacher.delete(`/api/exams/${exam.id}`);
});
