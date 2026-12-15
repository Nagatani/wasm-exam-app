import { expect, test } from '@playwright/test';
import { apiLoginTeacher } from './helpers';

// 学習のねらい: ねらいから問題枠を作る on an exam's 問題 tab, editing the list,
// and choosing a task's ねらい in the task editor.

test('the teacher plans ねらい, gets placeholder tasks, and links a task to a ねらい', async ({ page }) => {
  await apiLoginTeacher(page.request);
  const res = await page.request.post('/api/exams', {
    data: { title: 'E2E ねらい', mode: 'PRACTICE', defaultLanguage: 'PYTHON' },
  });
  expect(res.ok()).toBeTruthy();
  const { exam } = await res.json();

  await page.goto(`/teacher/exams/${exam.id}`);
  const objectives = page.getByRole('region', { name: /^学習のねらい/ });
  await expect(objectives).toContainText('まだねらいがありません');

  // ねらいから問題枠を作る: 条件分岐 × 2 (an example ねらい) + a free 単元 × 1.
  await objectives.getByRole('button', { name: 'ねらいから問題枠を作る' }).click();
  const dialog = page.getByRole('dialog', { name: 'ねらいから問題枠を作る' });
  await expect(dialog).toContainText('Python');
  await expect(dialog.getByRole('button', { name: '作成する' })).toBeDisabled();
  await dialog.getByLabel('ねらい1 の単元').selectOption('条件分岐');
  await dialog.getByRole('button', { name: '境界の値（等号を含むかどうか）を意識して条件を書ける' }).click();
  await dialog.getByLabel('問題数').first().fill('2');
  await dialog.getByRole('button', { name: '+ ねらいを追加' }).click();
  await dialog.getByLabel('ねらい2 の単元').selectOption('その他（入力する）');
  await dialog.getByLabel('単元名').fill('総合');
  await dialog.getByLabel('ねらい（この問題で何ができるようになってほしいか）').nth(1).fill('学んだ内容を組み合わせて使える');
  await expect(dialog).toContainText('ねらい 2 件・問題 3 問・合計 30 点');
  await dialog.getByRole('button', { name: '作成する' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('ねらい 2 件と問題枠 3 問を作成しました')).toBeVisible();

  // The list shows each ねらい with its task count; the task rows name theirs.
  await expect(objectives).toContainText('境界の値（等号を含むかどうか）を意識して条件を書ける');
  await expect(objectives).toContainText('問題 2問');
  const taskList = page.getByRole('region', { name: '問題', exact: true });
  await expect(taskList.getByRole('link', { name: /条件分岐 2/ })).toContainText('ねらい1（条件分岐）');
  await expect(taskList.getByRole('link', { name: /総合 1/ })).toContainText('ねらい2（総合）');
  // The publish check points at the placeholders.
  await expect(page.getByRole('region', { name: '公開前チェック' })).toContainText(
    '問題「条件分岐 1」: 問題文に未記入の箇所（【要記入】）が残っています。',
  );

  // Edit the list: add a third ねらい. No task serves it yet.
  await objectives.getByRole('button', { name: 'ねらいを編集' }).click();
  await objectives.getByRole('button', { name: '+ ねらいを追加' }).click();
  await objectives.getByLabel('ねらい3 の単元').fill('繰り返し');
  await objectives.getByLabel('ねらい3', { exact: true }).fill('for 文で合計を求められる');
  await objectives.getByRole('button', { name: 'ねらいを保存' }).click();
  await expect(objectives).toContainText('対応する問題なし');
  await expect(page.getByRole('region', { name: '公開前チェック' })).toContainText(
    'ねらい「for 文で合計を求められる」に対応する問題がありません。',
  );

  // In the task editor: the placeholder notice, and moving 総合 1 to ねらい3.
  await taskList.getByRole('link', { name: /総合 1/ }).click();
  await expect(page.getByText('この問題は問題枠として作られました')).toBeVisible();
  const select = page.locator('#task-objective');
  await expect(select).toHaveValue(/.+/);
  await select.selectOption({ label: 'ねらい3（繰り返し）: for 文で合計を求められる' });
  await page.getByRole('button', { name: '基本情報を保存' }).click();
  await expect(page.getByText('保存しました', { exact: true })).toBeVisible();

  await page.goto(`/teacher/exams/${exam.id}`);
  await expect(taskList.getByRole('link', { name: /総合 1/ })).toContainText('ねらい3（繰り返し）');
  // ねらい1: 2 tasks, ねらい2: none any more, ねらい3: 1.
  await expect(objectives.getByText('問題 2問')).toHaveCount(1);
  await expect(objectives.getByText('問題 1問')).toHaveCount(1);
  await expect(objectives.getByText('対応する問題なし')).toHaveCount(1);
});
