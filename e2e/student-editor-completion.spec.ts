import { type Page } from '@playwright/test';
import { expect, test } from './test';
import { apiLogin, apiLoginTeacher, PASSWORD, setEditorCode, TEACHER } from './helpers';

// (Named to run after exam-flow.spec.ts, which counts on s001 being the only
// student while it runs.)
//
// 入力補完: a teacher turns it off for one practice set on its 設定 tab; the
// student's editor then offers nothing even on Ctrl+Space, while the other
// set's Java editor offers IO's methods after `IO.`.

async function login(page: Page, studentNumber: string) {
  await page.goto('/login');
  await page.getByLabel('学籍番号').fill(studentNumber);
  await page.getByLabel('パスワード', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'ログイン' }).click();
}

// The labels of the suggestion list opened at the end of `code`.
async function suggestionsAt(page: Page, code: string): Promise<string[]> {
  await setEditorCode(page, code);
  await page.evaluate(() => {
    const editor = (window as any).monaco.editor.getEditors()[0];
    const model = editor.getModel();
    const line = model.getLineCount();
    editor.setPosition({ lineNumber: line, column: model.getLineMaxColumn(line) });
    editor.focus();
    editor.trigger('e2e', 'editor.action.triggerSuggest', {});
  });
  await page.waitForTimeout(1000);
  return page
    .locator('.suggest-widget .monaco-list-row')
    .evaluateAll((rows) => rows.map((r) => (r.getAttribute('aria-label') ?? '').split(',')[0]!));
}

test('the per-exam completion switch reaches the student editor', async ({ page, playwright, baseURL }) => {
  const request = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(request);
  const sets: { examId: string; taskId: string }[] = [];
  for (const title of ['E2E 補完あり', 'E2E 補完なし']) {
    const { exam } = await (await request.post('/api/exams', { data: { title, mode: 'PRACTICE' } })).json();
    const { task } = await (
      await request.post(`/api/exams/${exam.id}/tasks`, { data: { order: 0, title: '出力', points: 10, language: 'JAVA' } })
    ).json();
    await request.post(`/api/tasks/${task.id}/test-cases`, { data: { input: '', expectedOutput: '1', isSample: true, order: 0 } });
    expect((await request.patch(`/api/exams/${exam.id}`, { data: { status: 'PUBLISHED' } })).ok()).toBeTruthy();
    sets.push({ examId: exam.id, taskId: task.id });
  }
  await request.post('/api/auth/logout');
  await apiLogin(request, 'compl01');
  await request.dispose();
  const [withCompletion, withoutCompletion] = sets as [(typeof sets)[0], (typeof sets)[0]];

  // The teacher turns it off on the 設定 tab.
  await login(page, TEACHER);
  await expect(page.getByRole('heading', { name: '教員ダッシュボード' })).toBeVisible();
  await page.goto(`/teacher/exams/${withoutCompletion.examId}/settings`);
  const checkbox = page.getByLabel('コードエディタの入力補完を使えるようにする');
  await expect(checkbox).toBeChecked();
  await checkbox.uncheck();
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByText('● 未保存の変更があります')).toBeHidden();
  await page.reload();
  await expect(page.getByLabel('コードエディタの入力補完を使えるようにする')).not.toBeChecked();
  await page.getByRole('button', { name: 'メニューを開く', exact: true }).click();
  await page.getByRole('button', { name: 'ログアウト' }).click();

  await login(page, 'compl01');
  await expect(page.getByRole('heading', { name: '生徒ダッシュボード' })).toBeVisible();

  await page.goto(`/student/practice/exams/${withCompletion.examId}/tasks/${withCompletion.taskId}`);
  await expect.poll(() => suggestionsAt(page, 'void main() {\n    IO.')).toEqual(['println', 'print', 'readln']);
  await page.screenshot({ path: test.info().outputPath('completion-on.png') });

  await page.goto(`/student/practice/exams/${withoutCompletion.examId}/tasks/${withoutCompletion.taskId}`);
  // Wait for this page's task before asking (the editor exists before it loads).
  await expect(page.getByText('演習 1: 出力（10点）')).toBeVisible();
  expect(await suggestionsAt(page, 'void main() {\n    IO.')).toEqual([]);
});
