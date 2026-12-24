import { expect, test } from './test';
import { apiLogin, apiLoginTeacher, setEditorCode } from './helpers';

// Half a laptop screen: the page scrolls, and the time and 提出 stay in view.
test('narrow window: the time stays, a run shows its result, and the last 5 minutes are announced', async ({
  page,
  playwright,
  baseURL,
}) => {
  const teacher = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(teacher);
  const post = async (url: string, data: unknown) => (await teacher.post(url, { data })).json();
  const { exam } = await post('/api/exams', { title: 'E2E 狭い画面', mode: 'EXAM', timeLimitMinutes: 4 });
  for (const title of ['一問目', '二問目']) {
    const { task } = await post(`/api/exams/${exam.id}/tasks`, {
      title, points: 10, language: 'JS', statementMarkdown: '1 を出力してください。\n\n'.repeat(12),
    });
    await post(`/api/tasks/${task.id}/test-cases`, { input: '1\n', expectedOutput: '1', isSample: true });
  }
  expect((await teacher.patch(`/api/exams/${exam.id}`, { data: { status: 'PUBLISHED' } })).ok()).toBeTruthy();

  await apiLogin(page.request, 'narrow01');
  await page.request.post(`/api/student/exams/${exam.id}/attempts`);
  const { exam: view } = await (await page.request.get(`/api/student/exams/${exam.id}`)).json();
  await page.setViewportSize({ width: 700, height: 700 });
  await page.goto(`/student/exams/${exam.id}/tasks/${view.tasks[0].id}`);
  await expect(page.locator('.timer-toast')).toHaveText(/残り時間5分未満です/);

  await setEditorCode(page, 'print(1);');
  await page.locator('.monaco-editor').first().scrollIntoViewIfNeeded();
  const time = page.locator('header').getByText(/残り時間:/);
  const submit = page.getByRole('button', { name: '試験を提出する' });
  await expect(time).toBeInViewport({ ratio: 1 });
  await expect(submit).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: test.info().outputPath('editor.png') });

  await page.locator('.monaco-editor .view-lines').first().click();
  await page.keyboard.press('Control+Enter');
  await expect(page.getByText('全テストケース正解（AC）')).toBeInViewport({ ratio: 1 });
  await expect(time).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: test.info().outputPath('result.png') });
  await expect(page.locator('.timer-toast')).toBeHidden({ timeout: 15_000 });

  await page.setViewportSize({ width: 390, height: 800 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: test.info().outputPath('phone.png') });
});
