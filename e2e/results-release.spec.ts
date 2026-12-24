import { expect, test } from './test';
import { apiLogin, apiLoginTeacher } from './helpers';

// A released exam result: the student opens a task's detail from the result
// page and sees their code, the verdicts (a hidden test case without its
// input / output), the teacher's comment and the model solution; then finds
// the attempt again in 成績・受験記録 from the menu.

const HIDDEN_INPUT = '40 2';
const SOLUTION = 'const [a, b] = readline().split(" ").map(Number);\nprint(a + b); // 解答例';

test('the student reads a released result, comment and solution', async ({ page, browser, playwright, baseURL }) => {
  test.setTimeout(120_000);
  const teacher = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(teacher);
  const post = async (url: string, data: unknown, method: 'post' | 'put' | 'patch' = 'post') => {
    const res = await teacher[method](url, { data });
    expect(res.ok(), `${url} → ${res.status()} ${await res.text()}`).toBeTruthy();
    return res.json();
  };
  const { exam } = await post('/api/exams', { title: 'E2E 結果の公開', mode: 'EXAM', timeLimitMinutes: 30, maxAttempts: 1 });
  const { task } = await post(`/api/exams/${exam.id}/tasks`, {
    order: 0,
    title: '足し算',
    statementMarkdown: '2つの整数の和を出力してください。',
    points: 10,
    language: 'JS',
  });
  await post(`/api/tasks/${task.id}/test-cases/bulk`, {
    cases: [
      { input: '1 2', expectedOutput: '3', isSample: true },
      { input: HIDDEN_INPUT, expectedOutput: '42', isSample: false },
    ],
  });
  await post(`/api/tasks/${task.id}/solutions/JS`, { code: SOLUTION }, 'put');
  await post(`/api/exams/${exam.id}`, { status: 'PUBLISHED', scoresHeld: true }, 'patch');

  // The student takes it through the API (the exam UI has its own specs).
  await apiLogin(page.request, 'release01');
  expect((await page.request.post(`/api/student/exams/${exam.id}/attempts`)).ok()).toBeTruthy();
  const code = 'const [a, b] = readline().split(" ").map(Number);\nprint(a - b);';
  const draft = await page.request.put(`/api/student/tasks/${task.id}/draft`, {
    data: { code, keystrokeCount: 10, pasteCount: 0, pastedCharCount: 0, timeSpentSeconds: 30 },
  });
  expect(draft.ok()).toBeTruthy();
  expect((await page.request.post(`/api/student/exams/${exam.id}/submit`)).status()).toBe(202);
  await expect
    .poll(async () => (await (await page.request.get(`/api/student/exams/${exam.id}/result`)).json()).grading, {
      timeout: 60_000,
    })
    .toBe(false);

  // Held: only that it was submitted, until the teacher returns the scores.
  await page.goto(`/student/exams/${exam.id}/finished`);
  await expect(page.getByText('提出済み・返却待ちです。')).toBeVisible();
  await expect(page.getByText('合計:')).toHaveCount(0);
  await page.goto('/student/exams');
  await expect(page.getByText('提出済み・返却待ち')).toBeVisible();
  const returning = await browser.newContext({ baseURL, storageState: await teacher.storageState() });
  const returningPage = await returning.newPage();
  await returningPage.goto('/teacher');
  await returningPage.getByRole('link', { name: 'E2E 結果の公開（1人）' }).click();
  await returningPage.getByRole('button', { name: '得点を返却する' }).click();
  await returningPage.screenshot({ path: test.info().outputPath('return.png') });
  await returningPage.getByRole('alertdialog').getByRole('button', { name: '返却する' }).click();
  await expect(returningPage.getByText('生徒に表示中')).toBeVisible();
  await returning.close();
  await page.goto('/student');
  await expect(page.getByText('返却あり')).toBeVisible();

  // Not released yet: no detail link.
  await page.goto(`/student/exams/${exam.id}/finished`);
  await expect(page.getByText('合計: 0 / 10 点')).toBeVisible();
  await expect(page.getByRole('link', { name: '足し算 の詳細を見る' })).toHaveCount(0);

  // The teacher releases results + solutions and leaves a comment.
  await post(`/api/exams/${exam.id}`, { resultsReleased: true, solutionsReleased: true }, 'patch');
  const results = await (await teacher.get(`/api/exams/${exam.id}/results`)).json();
  const studentId = results.students.find((s: { studentNumber: string }) => s.studentNumber === 'release01').id;
  const studentName = results.students.find((s: { id: string }) => s.id === studentId).displayName;
  const teacherContext = await browser.newContext({ baseURL, storageState: await teacher.storageState() });
  const teacherPage = await teacherContext.newPage();
  await teacherPage.goto(`/teacher/exams/${exam.id}/results`);
  await teacherPage.getByRole('button', { name: `${studentName}の詳細を開く` }).click();
  await teacherPage.getByRole('button', { name: '提出コードと結果を表示' }).click();
  const comment = teacherPage.getByRole('textbox', { name: '足し算への生徒へのコメント' });
  await comment.fill('引き算になっています。');
  // The first one belongs to the comment on the whole attempt.
  await teacherPage.getByRole('button', { name: 'コメントを保存' }).last().click();
  await expect(teacherPage.getByText('保存しました')).toBeVisible();
  // Closing and reopening the row still shows the saved comment.
  await teacherPage.getByRole('button', { name: `${studentName}の詳細を閉じる` }).click();
  await expect(comment).toHaveCount(0);
  await teacherPage.getByRole('button', { name: `${studentName}の詳細を開く` }).click();
  await expect(comment).toHaveValue('引き算になっています。');
  await teacherContext.close();

  await page.reload();
  await expect(page.getByText('先生からのコメント: 引き算になっています。')).toBeVisible();
  await page.getByRole('link', { name: '足し算 の詳細を見る' }).click();
  await expect(page.getByRole('heading', { name: '1. 足し算', level: 1 })).toBeVisible();
  await expect(page.getByText('2つの整数の和を出力してください。')).toBeVisible();
  await expect(page.getByText('print(a - b);')).toBeVisible();
  await expect(page.getByText('非公開テストケース: 0 / 1 件 正解')).toBeVisible();
  await expect(page.getByText('非公開テストケースの入力と出力は表示されません。')).toBeVisible();
  await expect(page.getByText(HIDDEN_INPUT)).toHaveCount(0);
  await expect(page.getByText('引き算になっています。')).toBeVisible();
  await expect(page.getByText('print(a + b); // 解答例')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('result-detail.png'), fullPage: true });

  // Looked at: no longer marked.
  await page.goto('/student/exams');
  await expect(page.getByText('E2E 結果の公開')).toBeVisible();
  await expect(page.getByText('返却あり')).toHaveCount(0);

  // The menu leads to every student page; 成績・受験記録 lists the attempt.
  await page.goto('/student');
  await expect(page.getByRole('heading', { name: '生徒ダッシュボード' })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('dashboard.png'), fullPage: true });
  await page.getByRole('button', { name: 'メニューを開く', exact: true }).click();
  const menu = page.getByRole('dialog', { name: 'メニュー', exact: true });
  for (const name of ['試験', '演習', 'お知らせ', '自由に試す']) {
    await expect(menu.getByRole('link', { name, exact: true })).toBeVisible();
  }
  await menu.getByRole('link', { name: '成績・受験記録' }).click();
  await expect(page.getByRole('heading', { name: '成績・受験記録', level: 1 })).toBeVisible();
  const row = page.getByRole('table', { name: '受験の記録' }).getByRole('row', { name: /E2E 結果の公開/ });
  await expect(row).toContainText('1回目');
  await expect(row).toContainText('0 / 10点');
  await page.screenshot({ path: test.info().outputPath('records.png'), fullPage: true });
  await row.getByRole('link', { name: '結果を見る' }).click();
  await expect(page.getByText('合計: 0 / 10 点')).toBeVisible();

  // The closed-to-retakes exam is still on the 試験 page.
  await page.goto('/student/exams');
  await expect(page.getByRole('heading', { name: '試験', level: 1 })).toBeVisible();
  await expect(page.getByText('E2E 結果の公開')).toBeVisible();
  await teacher.dispose();
});
