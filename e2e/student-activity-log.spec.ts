import { type Page } from '@playwright/test';
import { expect, test } from './test';
import { apiLogin, apiLoginTeacher, PASSWORD, setEditorCode } from './helpers';

// (Named to run after exam-flow.spec.ts, which counts on s001 being the only
// student while it runs.)
//
// 操作の記録: on a practice task page, a copy in the editor, a paste of it, a
// paste from outside, a copy of the statement and leaving the page reach
// the teacher's view of that student's task.

async function login(page: Page, studentNumber: string) {
  await page.goto('/login');
  await page.getByLabel('学籍番号').fill(studentNumber);
  await page.getByLabel('パスワード', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'ログイン' }).click();
}

// A paste of `text` into the focused element, as the browser would fire it.
async function paste(page: Page, text: string) {
  await page.evaluate((t) => {
    const data = new DataTransfer();
    data.setData('text/plain', t);
    (document.activeElement ?? document.body).dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, text);
}

test('copies, pastes and leaving the page are recorded for the teacher', async ({ page, playwright, baseURL }) => {
  const request = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(request);
  const { exam } = await (await request.post('/api/exams', { data: { title: 'E2E 操作の記録', mode: 'PRACTICE' } })).json();
  const { task } = await (
    await request.post(`/api/exams/${exam.id}/tasks`, {
      data: { order: 0, title: '足し算', points: 10, language: 'JS', statementMarkdown: '2つの整数の和を出力してください。' },
    })
  ).json();
  const { testCase } = await (
    await request.post(`/api/tasks/${task.id}/test-cases`, { data: { input: '1 2\n', expectedOutput: '3', isSample: true, order: 0 } })
  ).json();
  expect((await request.patch(`/api/exams/${exam.id}`, { data: { status: 'PUBLISHED' } })).ok()).toBeTruthy();
  await request.post('/api/auth/logout');
  // One submission, so the teacher's history panel opens for this task.
  await apiLogin(request, 'activity01');
  const submit = await request.post(`/api/student/practice/tasks/${task.id}/submit`, {
    data: { code: 'print(3)', compileFailed: false, outcomes: [{ testCaseId: testCase.id, stage: 'success', stdout: '3' }] },
  });
  expect(submit.ok()).toBeTruthy();
  await request.post('/api/auth/logout');

  await login(page, 'activity01');
  await expect(page.getByRole('heading', { name: '生徒ダッシュボード' })).toBeVisible();
  await page.goto(`/student/practice/exams/${exam.id}/tasks/${task.id}`);
  await expect(page.getByText('2つの整数の和を出力してください。')).toBeVisible();

  // Copy everything in the editor, paste it back, then paste something else.
  const code = 'const a = 1;';
  await setEditorCode(page, code);
  await page.evaluate(() => {
    const editor = (window as any).monaco.editor.getEditors()[0];
    editor.focus();
    editor.setSelection(editor.getModel().getFullModelRange());
  });
  await page.keyboard.press('ControlOrMeta+C');
  await paste(page, code);
  await paste(page, 'console.log(readline().split(" ").map(Number).reduce((a, b) => a + b));');

  // The same dragged in from another window, then a run.
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData('text/plain', '// dropped');
    document.querySelector('.monaco-editor .view-lines')!.dispatchEvent(
      new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }),
    );
  });
  await setEditorCode(page, 'print(3);');
  await page.getByRole('button', { name: '▶ 実行' }).click();
  await expect(page.getByText('全テストケース正解（AC）')).toBeVisible();

  // Copy the statement.
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    const statement = [...document.querySelectorAll('.markdown-body p')].find((p) =>
      p.textContent?.includes('2つの整数の和'),
    )!;
    const range = document.createRange();
    range.selectNodeContents(statement);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
  });
  await page.keyboard.press('ControlOrMeta+C');

  // Leave the page for a moment.
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.waitForTimeout(2100);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));

  // Leaving the task sends what is still queued.
  await page.goto(`/student/practice/exams/${exam.id}`);
  await expect(page.getByText('コピー・貼り付け・画面から離れた操作')).toBeVisible();

  await apiLoginTeacher(request);
  const stats = await (await request.get(`/api/exams/${exam.id}/practice-stats`)).json();
  const row = stats.students.find((s: { studentNumber: string }) => s.studentNumber === 'activity01');
  await expect
    .poll(async () => {
      const history = await (
        await request.get(`/api/exams/${exam.id}/practice-stats/students/${row.id}/tasks/${task.id}`)
      ).json();
      return history.activity?.events.map((e: { type: string }) => e.type) ?? [];
    })
    .toEqual(['COPY', 'PASTE_INTERNAL', 'PASTE_EXTERNAL', 'PASTE_EXTERNAL', 'RUN', 'PAGE_COPY', 'LEAVE']);
  const history = await (
    await request.get(`/api/exams/${exam.id}/practice-stats/students/${row.id}/tasks/${task.id}`)
  ).json();
  expect(history.activity.copyCount).toBe(1);
  expect(history.activity.externalPastedChars).toBeGreaterThan(50);
  expect([history.activity.runCount, history.activity.failedRunCount]).toEqual([1, 0]);
  expect(history.activity.leaveSeconds).toBeGreaterThanOrEqual(2);
  await request.dispose();

  // The teacher's 演習の状況: the column and the folded list of the task.
  await page.getByRole('button', { name: 'メニューを開く', exact: true }).click();
  await page.getByRole('button', { name: 'ログアウト' }).click();
  await login(page, 'teacher01');
  await expect(page.getByRole('heading', { name: '教員ダッシュボード' })).toBeVisible();
  await page.goto(`/teacher/exams/${exam.id}/practice-stats`);
  const studentRow = page.getByRole('row').filter({ hasText: 'activity01' });
  await expect(studentRow.getByText('外部貼付 2 ・ 離脱 1 ・ 問題文コピー 1')).toBeVisible();
  await studentRow.getByRole('button', { name: /1回/ }).click();
  const panel = page.getByRole('region', { name: '提出履歴' });
  await expect(panel.getByText('外部からの貼り付け 2回')).toBeVisible();
  await panel.getByText('記録の一覧（7件）').click();
  await expect(panel.getByRole('cell', { name: '問題文などをコピー' })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('activity-practice-stats.png'), fullPage: true });
});
