import { apiLogin, apiLoginTeacher, setEditorCode, waitForEditor } from './helpers';
import { expect, test } from './test';

// The teacher answers a practice submission, the student reads it, solves the
// task and opens the explanation; then an exam that asks for the 合言葉.

test('a comment on a practice submission, the explanation after solving, and the start code', async ({ page, browser, playwright, baseURL }) => {
  test.setTimeout(120_000);
  const teacher = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(teacher);
  const send = async (url: string, data: unknown, method: 'post' | 'patch' | 'put' = 'post') => {
    const res = await teacher[method](url, { data });
    expect(res.ok(), `${url} → ${res.status()} ${await res.text()}`).toBeTruthy();
    return res.json();
  };
  const make = async (data: object) => {
    const { exam } = await send('/api/exams', data);
    const { task } = await send(`/api/exams/${exam.id}/tasks`, { title: '足し算', statementMarkdown: '1 を出力', points: 10, language: 'JS' });
    const { testCases } = await send(`/api/tasks/${task.id}/test-cases/bulk`, { cases: [{ input: '', expectedOutput: '1', isSample: true }] });
    await send(`/api/tasks/${task.id}/solutions/JS`, { code: 'print(1); // 解答例' }, 'put');
    return { examId: exam.id as string, taskId: task.id as string, testCaseId: testCases[0].id as string };
  };
  const { course } = await send('/api/courses', { name: 'E2E 個別指導クラス' });
  const set = await make({ title: 'E2E コメントの演習', mode: 'PRACTICE', courseId: course.id });
  const exam = await make({ title: 'E2E 合言葉の試験', mode: 'EXAM', timeLimitMinutes: 10, courseId: course.id });

  // The author writes the explanation in the editor and the code in the settings.
  const author = await browser.newPage({ baseURL });
  await apiLoginTeacher(author.request);
  await author.goto(`/teacher/exams/${set.examId}/tasks/${set.taskId}`);
  await author.getByText('正解した生徒に見せる解説').click();
  await author.getByLabel('解説（Markdown）').fill('**そのまま**出力するだけです。');
  await author.getByLabel('正解した生徒に解答例も見せる').check();
  await author.getByRole('button', { name: '基本情報を保存' }).click();
  await expect(author.getByText('保存しました').first()).toBeVisible();
  await author.goto(`/teacher/exams/${exam.examId}/settings`);
  await author.getByLabel('開始の合言葉（任意）').fill('さくら7');
  await author.getByRole('button', { name: '保存', exact: true }).click();
  await expect(author.getByText('保存しました').first()).toBeVisible();
  for (const { examId } of [set, exam]) await send(`/api/exams/${examId}`, { status: 'PUBLISHED' }, 'patch');

  await apiLogin(page.request, 'pcomment01');
  await send(`/api/courses/${course.id}/enrollments`, { studentNumbers: ['pcomment01'] });
  await page.request.post(`/api/student/practice/tasks/${set.taskId}/submit`, {
    data: { code: 'print(0)', compileFailed: false, outcomes: [{ testCaseId: set.testCaseId, stage: 'success', stdout: '0\n' }] },
  });

  await author.goto(`/teacher/exams/${set.examId}/practice-stats`);
  await author.getByRole('button', { name: /1回/ }).click();
  await author.getByLabel(/#1 へのコメント/).fill('0 ではなく 1 です。');
  await author.screenshot({ path: test.info().outputPath('teacher.png'), fullPage: true });
  await author.getByRole('button', { name: 'コメントを保存' }).click();
  await expect(author.getByText('保存しました').first()).toBeVisible();

  await page.goto('/student/practice');
  const row = page.locator(`a[href="/student/practice/exams/${set.examId}"]`);
  await expect(row.getByText('コメントあり')).toBeVisible();
  await row.click();
  await expect(page.getByText('先生からのコメント 1件')).toBeVisible();
  await page.getByRole('link', { name: /足し算/ }).click();
  await expect(page.getByText('0 ではなく 1 です。')).toBeVisible();
  await expect(page.getByText('先生の解説を読む')).toHaveCount(0);
  await waitForEditor(page);
  await setEditorCode(page, 'print(1)');
  await page.getByRole('button', { name: '提出する' }).click();
  await page.getByText('先生の解説を読む').click();
  await expect(page.getByText('出力するだけです。')).toBeVisible();
  await expect(page.getByText('print(1); // 解答例')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('student.png'), fullPage: true });

  await page.goto('/student/exams');
  await page.getByRole('listitem').filter({ hasText: 'E2E 合言葉の試験' }).getByRole('button', { name: '受験する' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: '開始する' })).toBeDisabled();
  await dialog.getByLabel('開始の合言葉').fill('さくら');
  await dialog.getByRole('button', { name: '開始する' }).click();
  await expect(dialog.getByRole('alert')).toContainText('合言葉が違います');
  await page.screenshot({ path: test.info().outputPath('start.png') });
  await dialog.getByLabel('開始の合言葉').fill('さくら７');
  await dialog.getByRole('button', { name: '開始する' }).click();
  await expect(page).toHaveURL(new RegExp(`/student/exams/${exam.examId}/tasks/`));

  // パスワード再発行 from the class list: the new password in a dialog.
  await author.goto(`/teacher/courses/${course.id}`);
  await author.getByRole('button', { name: /pcomment01 .*の操作/ }).click();
  await author.getByRole('menuitem', { name: 'パスワード再発行' }).click();
  await author.getByRole('alertdialog').getByRole('button', { name: '再発行する' }).click();
  const issued = author.getByRole('dialog', { name: '初期パスワードを再発行しました' });
  await expect(issued).toContainText('pcomment01');
  await author.screenshot({ path: test.info().outputPath('issued.png') });
  await issued.getByRole('button', { name: '閉じる' }).click();
  // 配布用のカード opens in its own window.
  const popup = author.waitForEvent('popup');
  await author.getByRole('button', { name: 'クラスのその他の操作' }).click();
  await author.getByRole('menuitem', { name: /初期パスワードのカードを印刷/ }).click();
  const cards = await popup;
  await expect(cards.getByText('pcomment01').first()).toBeVisible();
  await cards.screenshot({ path: test.info().outputPath('cards.png') });
  await author.close();
  await teacher.dispose();
});
