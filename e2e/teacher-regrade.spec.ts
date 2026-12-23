import { expect, test } from '@playwright/test';
import { apiLogin, apiLoginTeacher } from './helpers';

// A test case corrected after the exam: the editor and the results say that
// the submissions were graded with the old one, and a regrade fixes them.

test('correcting a test case after grading asks for a regrade', async ({ page, playwright, baseURL }) => {
  test.setTimeout(120_000);
  const teacher = page.request;
  await apiLoginTeacher(teacher);
  const post = async (url: string, data: unknown, method: 'post' | 'patch' = 'post') => {
    const res = await teacher[method](url, { data });
    expect(res.ok(), `${url} → ${res.status()} ${await res.text()}`).toBeTruthy();
    return res.json();
  };
  const { exam } = await post('/api/exams', { title: 'E2E 再採点', mode: 'EXAM', timeLimitMinutes: 30 });
  const { task } = await post(`/api/exams/${exam.id}/tasks`, {
    order: 0,
    title: '足し算',
    statementMarkdown: '和を出力してください。',
    points: 10,
    language: 'JS',
  });
  await post(`/api/tasks/${task.id}/test-cases`, { input: '1 2', expectedOutput: '4', isSample: true });
  await post(`/api/exams/${exam.id}`, { status: 'PUBLISHED' }, 'patch');

  const student = await playwright.request.newContext({ baseURL });
  await apiLogin(student, 'regrade01');
  expect((await student.post(`/api/student/exams/${exam.id}/attempts`)).ok()).toBeTruthy();
  const draft = await student.put(`/api/student/tasks/${task.id}/draft`, {
    data: { code: 'print(3);', keystrokeCount: 1, pasteCount: 0, pastedCharCount: 0, timeSpentSeconds: 1 },
  });
  expect(draft.ok()).toBeTruthy();
  expect((await student.post(`/api/student/exams/${exam.id}/submit`)).status()).toBe(202);

  await page.goto(`/teacher/exams/${exam.id}/results`);
  const row = page.getByRole('row').filter({ hasText: 'regrade01' }).first();
  await expect(row).toContainText('WA', { timeout: 60_000 });
  await expect(page.getByText('採点した後に変更された問題があります。')).toHaveCount(0);

  // Correct the expected output in the editor.
  await page.goto(`/teacher/exams/${exam.id}/tasks/${task.id}`);
  await expect(page.getByText('公開中の問題です。')).toBeVisible();
  await expect(page.getByText('提出 1件。')).toBeVisible();
  await page.getByRole('textbox', { name: /期待される出力/ }).first().fill('3');
  await page.getByRole('button', { name: 'このテストケースを保存' }).click();
  await expect(page.getByText(/採点後に配点・比較設定・テストケースが変更されています（1件/)).toBeVisible();

  // The results say so too, and regrade from there.
  await page.goto(`/teacher/exams/${exam.id}/results`);
  await expect(page.getByText('採点した後に変更された問題があります。')).toBeVisible();
  await row.getByRole('button', { name: /の詳細を開く$/ }).click();
  await page.getByRole('button', { name: '提出コードと結果を表示' }).click();
  await expect(page.getByText(/いまのテストケースとは合わないことがあります/)).toBeVisible();
  await page.getByRole('button', { name: '再採点する' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '再採点する' }).click();
  await expect(page.getByText('1 件を再採点、1 件で判定か得点が変わりました')).toBeVisible({ timeout: 30_000 });
  await page.getByText('変わった提出（1件）').click();
  await expect(page.getByText(/WA（0点）→ AC（10点）/)).toBeVisible();
  await expect(row).toContainText('AC');
  await expect(page.getByText('採点した後に変更された問題があります。')).toHaveCount(0);
  // The opened submission is offered anew.
  await page.getByRole('button', { name: '読み込む' }).click();
  await expect(page.getByText(/いまのテストケースとは合わないことがあります/)).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('regrade.png'), fullPage: true });
});
