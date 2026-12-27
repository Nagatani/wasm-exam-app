import { type Page } from '@playwright/test';
import { expect, test } from './test';
import { apiLoginTeacher } from './helpers';

// The exam's 問題 tab: points in the list, a task's … menu, the publish check
// (also on the 設定 tab) and the task bank picker.

async function api(page: Page, method: 'post' | 'patch' | 'put', url: string, data: unknown) {
  const res = await page.request[method](url, { data });
  expect(res.ok(), `${url} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return res.json();
}

async function seedExam(page: Page, title: string, tasks: { title: string; tags?: string[] }[]) {
  const { exam } = await api(page, 'post', '/api/exams', {
    title,
    mode: 'EXAM',
    timeLimitMinutes: 30,
    defaultLanguage: 'JS',
  });
  for (const t of tasks) {
    const { task } = await api(page, 'post', `/api/exams/${exam.id}/tasks`, {
      title: t.title,
      points: 5,
      statementMarkdown: '1行をそのまま出力してください。',
    });
    if (t.tags) await api(page, 'patch', `/api/tasks/${task.id}`, { tags: t.tags });
    await api(page, 'post', `/api/tasks/${task.id}/test-cases`, { input: 'a', expectedOutput: 'a', isSample: true });
    await api(page, 'post', `/api/tasks/${task.id}/test-cases`, { input: 'b', expectedOutput: 'b', isSample: false });
    await api(page, 'put', `/api/tasks/${task.id}/solutions/JS`, { code: 'print(readline());' });
  }
  return exam as { id: string; title: string };
}

test('points, copying and deleting from the task list, and publishing', async ({ page }) => {
  test.setTimeout(90_000);
  await apiLoginTeacher(page.request);
  const exam = await seedExam(page, 'E2E 問題一覧', [{ title: '一覧A' }, { title: '一覧B' }, { title: '一覧C' }]);
  const other = await seedExam(page, 'E2E コピー先', []);
  await page.goto(`/teacher/exams/${exam.id}`);

  await page.getByLabel('「一覧A」の配点').fill('20');
  await page.getByLabel('「一覧A」の配点').press('Enter');
  await expect(page.getByText('合計 30 点')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('「一覧A」の配点')).toHaveValue('20');
  const examMenu = page.getByRole('button', { name: '試験のその他の操作' });
  await examMenu.click();
  await page.getByRole('menuitem', { name: /均等に割り当て/ }).click();
  await expect(page.getByText('1問 33〜34 点')).toBeVisible();
  await page.getByRole('button', { name: '割り当てる' }).click();
  await expect(page.getByText('合計 100 点')).toBeVisible();

  const taskMenu = (title: string) => page.getByRole('button', { name: `問題「${title}」のその他の操作` });
  await taskMenu('一覧B').click();
  await page.getByRole('menuitem', { name: /別の試験へコピー/ }).click();
  await page.getByLabel('コピー先').selectOption({ label: other.title });
  await page.getByRole('button', { name: 'コピーする' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'にコピーしました' })).toBeVisible();
  await taskMenu('一覧C').click();
  await page.getByRole('menuitem', { name: '削除' }).click();
  await page.getByRole('button', { name: '削除する' }).click();
  await expect(page.getByText('「一覧C」を削除しました。')).toBeVisible();
  await expect(taskMenu('一覧C')).toHaveCount(0);

  // Verifying every solution clears the check's last point.
  const check = page.getByRole('region', { name: '公開前チェック' });
  await expect(check).toContainText('検証していない問題があります（問題1、問題2）');
  await examMenu.click();
  await page.getByRole('menuitem', { name: /一括検証/ }).click();
  await expect(page.getByText('公開前チェック：問題なし')).toBeVisible();

  // The copy keeps its title but has to be verified there.
  await page.goto(`/teacher/exams/${other.id}/settings`);
  await expect(page.getByText('公開前チェック：△ 注意 1 件')).toBeVisible();
  await page.getByLabel('公開ステータス').selectOption('PUBLISHED');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  const confirm = page.getByRole('alertdialog', { name: '試験を公開' });
  await expect(confirm).toContainText('すべての生徒に公開されます');
  await confirm.getByRole('button', { name: 'キャンセル' }).click();
  await expect(page.getByText('未保存の変更があります')).toBeVisible();
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await confirm.getByRole('button', { name: '公開する' }).click();
  await expect(page.getByText('公開中', { exact: true }).first()).toBeVisible();
  await api(page, 'patch', `/api/exams/${other.id}`, { status: 'DRAFT' });
});

test('the task bank: tags, what a task holds, and a wrong file', async ({ page }) => {
  await apiLoginTeacher(page.request);
  await seedExam(page, 'E2E バンク元', [
    { title: 'バンクX', tags: ['e2e甲', 'e2e乙'] },
    { title: 'バンクY', tags: ['e2e甲'] },
  ]);
  const target = await seedExam(page, 'E2E バンク先', []);
  await page.goto(`/teacher/exams/${target.id}`);
  await page.getByRole('button', { name: '問題バンクから追加' }).first().click();
  const picker = page.getByRole('dialog', { name: '問題バンクから追加' });
  const tags = picker.getByLabel('タグ', { exact: true });
  await tags.fill('e2e甲');
  await tags.press('Enter');
  await picker.getByRole('button', { name: '検索', exact: true }).click();
  await expect(picker.getByText('バンクY')).toBeVisible();
  await tags.fill('e2e乙');
  await tags.press('Enter');
  await picker.getByLabel('タグの条件').selectOption('all');
  await picker.getByRole('button', { name: '検索', exact: true }).click();
  await expect(picker.getByText('バンクY')).toHaveCount(0);
  await picker.getByRole('button', { name: 'プレビュー', exact: true }).click();
  await expect(picker.getByText('入力 2（非公開）')).toBeVisible();
  await expect(picker.getByText('print(readline());')).toBeVisible();
  await picker.getByRole('button', { name: 'この試験に追加' }).click();
  await expect(picker.getByText('「バンクX」を追加しました。')).toBeVisible();

  await picker.locator('input[type="file"]').setInputFiles({
    name: 'exam.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ format: 'wasm-exam/v1', exam: {}, tasks: [] })),
  });
  await expect(picker.getByText(/試験・演習のファイルです/)).toBeVisible();
  await picker.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(page.getByRole('link', { name: /バンクX/ })).toBeVisible();
  await expect(page.getByText('バンクX（コピー）')).toHaveCount(0);
});
