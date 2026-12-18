import { expect, test } from '@playwright/test';
import { apiLogin, apiLoginTeacher, PASSWORD } from './helpers';

// The dashboard's practice support (新着, filter, 続きから, 復習リスト) and the
// practice task page's diff of two submissions and private note.

test('practice support on the dashboard, the 演習 page and the task page', async ({ page, playwright, baseURL }) => {
  test.setTimeout(120_000);
  const teacher = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(teacher);
  const post = async (url: string, data: unknown, method: 'post' | 'patch' = 'post') => {
    const res = await teacher[method](url, { data });
    expect(res.ok(), `${url} → ${res.status()} ${await res.text()}`).toBeTruthy();
    return res.json();
  };
  const make = async (title: string, taskTitles: string[]) => {
    const { exam } = await post('/api/exams', { title, mode: 'PRACTICE' });
    const tasks: { id: string; testCaseIds: string[] }[] = [];
    for (const [i, t] of taskTitles.entries()) {
      const { task } = await post(`/api/exams/${exam.id}/tasks`, {
        order: i,
        title: t,
        statementMarkdown: '1 を出力してください。',
        points: 10,
        language: 'JS',
      });
      const { testCases } = await post(`/api/tasks/${task.id}/test-cases/bulk`, {
        cases: [{ input: '', expectedOutput: '1', isSample: true }],
      });
      tasks.push({ id: task.id, testCaseIds: testCases.map((tc: { id: string }) => tc.id) });
    }
    await post(`/api/exams/${exam.id}`, { status: 'PUBLISHED' }, 'patch');
    return { examId: exam.id as string, tasks };
  };
  const tried = await make('E2E 演習サポート（挑戦中）', ['出力の練習']);
  await make('E2E 演習サポート（未着手）', ['手つかずの問題']);
  await teacher.dispose();

  // Two wrong submissions to the first set (the browser would report these
  // outcomes; the server judges them).
  await apiLogin(page.request, 'psupport01');
  const task = tried.tasks[0]!;
  for (const out of ['0', '2']) {
    const res = await page.request.post(`/api/student/practice/tasks/${task.id}/submit`, {
      data: {
        code: `print(${out});\n// 提出 ${out}`,
        compileFailed: false,
        outcomes: task.testCaseIds.map((id) => ({ testCaseId: id, stage: 'success', stdout: `${out}\n` })),
      },
    });
    expect(res.status()).toBe(201);
  }

  await page.goto('/login');
  await page.getByLabel('学籍番号').fill('psupport01');
  await page.getByLabel('パスワード', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await expect(page.getByRole('heading', { name: '生徒ダッシュボード' })).toBeVisible();

  // The dashboard's 演習 block shows the 復習リスト and every set; the same
  // list is also the 演習 page in the menu.
  const dashboardPractice = page.getByRole('region', { name: '演習', exact: true });
  await expect(dashboardPractice.getByRole('region', { name: '復習リスト' })).toBeVisible();
  await expect(dashboardPractice.getByRole('link', { name: /E2E 演習サポート（未着手）/ })).toBeVisible();
  await page.getByRole('button', { name: 'メニューを開く', exact: true }).click();
  await page.getByRole('dialog', { name: 'メニュー', exact: true }).getByRole('link', { name: '演習', exact: true }).click();
  await expect(page.getByRole('heading', { name: '演習', level: 1 })).toBeVisible();

  // 新着 only on the untouched set; the 復習リスト has the unsolved task.
  const practice = page.getByRole('region', { name: '演習セット', exact: true });
  const untouched = practice.getByRole('link', { name: /E2E 演習サポート（未着手）/ });
  const triedRow = practice.getByRole('link', { name: /E2E 演習サポート（挑戦中）.*問題数/ });
  await expect(untouched.getByText('新着')).toBeVisible();
  await expect(triedRow.getByText('新着')).toHaveCount(0);
  const review = page.getByRole('region', { name: '復習リスト' });
  await expect(review.getByRole('link', { name: /出力の練習/ })).toBeVisible();

  // The filter.
  const filter = page.getByRole('group', { name: '演習の絞り込み' });
  await filter.getByRole('button', { name: '未着手' }).click();
  await expect(untouched).toBeVisible();
  await expect(triedRow).toHaveCount(0);
  await filter.getByRole('button', { name: 'すべて' }).click();
  await page.screenshot({ path: test.info().outputPath('dashboard.png'), fullPage: true });

  // Open the task from the 復習リスト: diff and note.
  await review.getByRole('link', { name: /出力の練習/ }).click();
  await expect(page.getByRole('heading', { name: '提出履歴' })).toBeVisible();
  await page.getByRole('button', { name: /の提出と、その前の提出との差分/ }).click();
  const diff = page.getByRole('dialog', { name: '前の提出との差分' });
  await expect(diff).toContainText('追加 2 行');
  await expect(diff).toContainText('削除 2 行');
  await page.screenshot({ path: test.info().outputPath('diff.png') });
  await diff.getByRole('button', { name: '閉じる' }).click();
  await expect(diff).toBeHidden();

  const note = page.getByLabel('自分用メモ');
  await note.fill('改行を忘れない');
  await page.getByRole('button', { name: 'メモを保存' }).click();
  await expect(page.getByText('保存しました')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('自分用メモ')).toHaveValue('改行を忘れない');

  // 続きから on the dashboard.
  await page.goto('/student');
  await expect(page.getByRole('link', { name: /続きから.*E2E 演習サポート（挑戦中） \/ 出力の練習/ })).toBeVisible();
});
