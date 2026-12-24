import { type Page } from '@playwright/test';
import { expect, test } from './test';
import { apiLogin, apiLoginTeacher, PASSWORD, setEditorCode } from './helpers';

const TITLE = 'E2E 途中で切れても続けられる試験';

const editorCode = (page: Page) =>
  page.evaluate(() => (window as any).monaco?.editor.getModels()[0]?.getValue() ?? null);

test('exam: a lost session and an unreachable finished page can both be recovered from', async ({
  page,
  playwright,
  baseURL,
}) => {
  const teacher = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(teacher);
  const { exam } = await (
    await teacher.post('/api/exams', {
      data: { title: TITLE, description: '1行目\n2行目', mode: 'EXAM', timeLimitMinutes: 30, maxAttempts: 2 },
    })
  ).json();
  const { task } = await (
    await teacher.post(`/api/exams/${exam.id}/tasks`, {
      data: { order: 0, title: '二行出力', points: 10, language: 'JS', starterCode: '', statementMarkdown: '二行' },
    })
  ).json();
  await teacher.post(`/api/tasks/${task.id}/test-cases`, {
    data: { input: '1\n2\n', expectedOutput: '1\n2', isSample: true, order: 0 },
  });
  expect((await teacher.patch(`/api/exams/${exam.id}`, { data: { status: 'PUBLISHED' } })).ok()).toBeTruthy();
  const student = await playwright.request.newContext({ baseURL });
  await apiLogin(student, 'recover01');
  await student.dispose();

  await page.goto('/login');
  await page.getByLabel('学籍番号').fill('recover01');
  await page.getByLabel('パスワード', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await page.locator('li', { hasText: TITLE }).getByRole('button', { name: '受験する' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '開始する' }).click();
  await expect(page.getByText('問題 1: 二行出力')).toBeVisible();

  // The teacher signs the student out: the next autosave is refused, the page
  // asks for the password and keeps the code, and the save then goes through.
  await teacher.post('/api/students/force-logout', { data: { studentNumber: 'recover01' } });
  await setEditorCode(page, 'print("1\\n2");');
  const dialog = page.getByRole('dialog', { name: 'もう一度ログインしてください' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('パスワード', { exact: true }).fill('wrong-password');
  await dialog.getByRole('button', { name: 'ログインして続ける' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await dialog.getByLabel('パスワード', { exact: true }).fill(PASSWORD);
  await dialog.getByRole('button', { name: 'ログインして続ける' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await editorCode(page)).toBe('print("1\\n2");');
  await expect(page.getByText('✓ 下書きを保存しました')).toBeVisible();

  // Multi-line sample input and output keep their line breaks in the results.
  await page.getByRole('button', { name: '▶ 実行', exact: true }).click();
  await expect(page.getByText('全テストケース正解（AC）')).toBeVisible();
  await expect(page.locator('pre', { hasText: /^1\n2$/ }).last()).toBeVisible();

  // The review page can't be loaded at first: it says so and tries again.
  await page.route('**/attempt', (route) => route.abort());
  await page.getByRole('button', { name: '提出前の確認へ →' }).click();
  await expect(page.getByRole('heading', { name: '読み込めませんでした' })).toBeVisible();
  await page.unroute('**/attempt');
  await expect(page.getByRole('heading', { name: '提出前の確認' })).toBeVisible();
  await page.getByRole('button', { name: '最終提出する' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '提出する' }).click();
  await expect(page.getByText('合計: 10 / 10 点')).toBeVisible();

  // A retake never starts from here directly: only from the list's dialog.
  await page.getByRole('button', { name: '試験一覧からもう一度受験する' }).click();
  await page.locator('li', { hasText: TITLE }).getByRole('button', { name: 'もう一度受験する' }).click();
  await expect(page.getByRole('dialog', { name: `「${TITLE}」を開始します` })).toContainText('2回目 / 2回まで');

  // Leave nothing published for the specs that run after this one.
  await teacher.delete(`/api/exams/${exam.id}`);
  await teacher.dispose();
});
