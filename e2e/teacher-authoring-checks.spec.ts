import { expect, test } from './test';
import { apiLoginTeacher, waitForEditor } from './helpers';

// The checks around a task: boundary inputs from the solution, 誤答例, the
// next task, and the same grading settings for every task.

const SOLUTION = 'const n = Number(readline());\nprint(n >= 20 ? "大人" : "子供");';

test('boundary cases, a wrong answer that passes, and settings for every task', async ({ page }) => {
  await apiLoginTeacher(page.request);
  const send = async (method: 'post' | 'put', url: string, data: unknown) => {
    const res = await page.request[method](url, { data });
    expect(res.ok(), `${url} → ${res.status()}`).toBeTruthy();
    return res.json();
  };
  const { exam } = await send('post', '/api/exams', {
    title: 'E2E 作問チェック', mode: 'EXAM', timeLimitMinutes: 30, defaultLanguage: 'JS',
  });
  const { task } = await send('post', `/api/exams/${exam.id}/tasks`, {
    title: '年齢', points: 10, statementMarkdown: '年齢を読み、区分を出力してください。', starterCode: 'print("子供");',
  });
  await send('post', `/api/tasks/${task.id}/test-cases/bulk`, {
    cases: [
      { input: '10\n', expectedOutput: '子供', isSample: true },
      { input: '30\n', expectedOutput: '大人' },
    ],
  });
  await send('put', `/api/tasks/${task.id}/solutions/JS`, { code: SOLUTION });

  await page.goto(`/teacher/exams/${exam.id}/tasks/${task.id}`);
  await waitForEditor(page);

  // `>` for `>=` passes both cases.
  await page.locator('summary').filter({ hasText: '誤答例' }).click();
  await page.getByRole('button', { name: '+ 誤答例を追加' }).click();
  await page.getByLabel('誤答例 1 の説明').fill('>= を > と書いた');
  await page.getByLabel('誤答例 1 のコード').fill(SOLUTION.replace('>=', '>'));
  await expect(page.getByText(/未保存の変更があります： 誤答例/)).toBeVisible();
  await page.getByRole('button', { name: '誤答例を保存' }).click();
  await expect(page.getByText(/未保存の変更があります/)).toHaveCount(0);
  await page.getByRole('button', { name: '解答例でテストケースを検証' }).click();
  await expect(page.getByText(/初期コードのままで、テストケース 2 件のうち 1 件が正解/)).toBeVisible();
  await expect(page.getByText(/誤答例 1「>= を > と書いた」が、すべてのテストケースで正解/)).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('weak.png'), fullPage: true });

  // The suggested 20 catches it.
  await page.getByRole('button', { name: '解答例から境界値を提案' }).click();
  const dialog = page.getByRole('alertdialog', { name: '解答例から境界値を提案' });
  await dialog.getByRole('checkbox', { name: '19' }).uncheck();
  await page.screenshot({ path: test.info().outputPath('boundary.png') });
  await dialog.getByRole('button', { name: '2件を追加' }).click();
  await expect(page.getByText('境界値のテストケースを 2 件追加しました。')).toBeVisible();
  await page.getByRole('button', { name: '解答例でテストケースを検証' }).click();
  await expect(page.getByText(/誤答例 1「>= を > と書いた」は、1 件のテストケースで不正解/)).toBeVisible();

  // The next task, straight from here.
  await page.getByRole('button', { name: '+ 問題を追加' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '問題2' })).toBeVisible();

  await page.goto(`/teacher/exams/${exam.id}`);
  await page.getByRole('button', { name: '試験のその他の操作' }).click();
  await page.getByRole('menuitem', { name: /採点設定をまとめて変更/ }).click();
  const settings = page.getByRole('alertdialog', { name: '採点設定をまとめて変更' });
  await settings.getByLabel('出力の比較方法').selectOption('FLOAT');
  await settings.getByRole('spinbutton', { name: '許容誤差' }).fill('0.01');
  await settings.getByLabel('部分点').selectOption('on');
  await settings.getByRole('button', { name: '変更する' }).click();
  await expect(page.getByText('2 問の採点設定を変更しました。')).toBeVisible();
  await expect(page.getByText(/誤差 0\.01 ・ 部分点あり/)).toHaveCount(2);
  await page.screenshot({ path: test.info().outputPath('list.png'), fullPage: true });

  await page.goto(`/teacher/exams/${exam.id}/settings`);
  await page.getByLabel('公開ステータス').selectOption('PUBLISHED');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('alertdialog', { name: '試験を公開' })).toContainText('2 問 ・ 合計 20 点');
  await page.screenshot({ path: test.info().outputPath('publish.png') });
});
