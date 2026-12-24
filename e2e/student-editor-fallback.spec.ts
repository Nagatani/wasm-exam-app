import { expect, test } from './test';
import { apiLogin, apiLoginTeacher } from './helpers';

// What a student sees when a part of the app doesn't load or breaks.

// The broken answer below makes the page throw, on purpose.
test.use({ expectedProblems: [/reading 'length'/] });

test('without the editor a plain field works, and a broken page leaves a way out', async ({
  page,
  playwright,
  baseURL,
}) => {
  const teacher = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(teacher);
  const { exam } = await (
    await teacher.post('/api/exams', { data: { title: 'E2E エディタなし', mode: 'PRACTICE' } })
  ).json();
  const { task } = await (
    await teacher.post(`/api/exams/${exam.id}/tasks`, {
      data: { order: 0, title: '三', points: 10, language: 'JS', starterCode: '// ここから', statementMarkdown: '三' },
    })
  ).json();
  await teacher.post(`/api/tasks/${task.id}/test-cases`, {
    data: { input: '', expectedOutput: '3', isSample: true, order: 0 },
  });
  expect((await teacher.patch(`/api/exams/${exam.id}`, { data: { status: 'PUBLISHED' } })).ok()).toBeTruthy();

  let blocked = true;
  await page.route(/monaco-editor.*\/loader\.js/, (route) => (blocked ? route.abort() : route.continue()));
  await apiLogin(page.request, 'fallback01');
  await page.goto(`/student/practice/exams/${exam.id}/tasks/${task.id}`);

  const plain = page.locator('textarea.plain-editor');
  await expect(plain).toHaveValue('// ここから', { timeout: 15_000 });
  await plain.fill('print(3);');
  await page.getByRole('button', { name: '▶ 実行', exact: true }).click();
  await expect(page.getByText('全テストケース正解（AC）')).toBeVisible();

  // Reachable again: the editor opens with the code typed meanwhile.
  blocked = false;
  await page.getByRole('button', { name: 'エディタを読み込み直す' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).monaco?.editor.getModels()[0]?.getValue() ?? null), { timeout: 15_000 })
    .toBe('print(3);');

  // Data no page expects: a message and a way back, not a white screen.
  await page.route(/\/api\/student\/practice\/exams\/[^/]+$/, (route) =>
    route.fulfill({ json: { exam: { id: exam.id, title: 'x', tasks: null }, tasks: null } }),
  );
  await page.goto(`/student/practice/exams/${exam.id}`);
  await expect(page.getByRole('heading', { name: '画面を表示できませんでした' })).toBeVisible();
  await page.getByRole('link', { name: 'ダッシュボードへ戻る' }).click();
  await expect(page.getByRole('heading', { name: '生徒ダッシュボード' })).toBeVisible();
});
