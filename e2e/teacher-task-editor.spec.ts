import { type Page } from '@playwright/test';
import { expect, test } from './test';
import { apiLogin, apiLoginTeacher } from './helpers';

// The task editor's everyday work: a new task is clean, several test cases at
// once, templates that replace, verification details, moving between tasks,
// and unsaved edits after a reload.

async function api(page: Page, method: 'post' | 'patch' | 'put', url: string, data: unknown) {
  const res = await page.request[method](url, { data });
  expect(res.ok(), `${url} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return res.json();
}

test('authoring a task', async ({ page }) => {
  test.setTimeout(120_000);
  await apiLoginTeacher(page.request);
  const { exam } = await api(page, 'post', '/api/exams', {
    title: 'E2E 問題編集',
    mode: 'EXAM',
    timeLimitMinutes: 30,
    defaultLanguage: 'JS',
  });

  // A task just added has its starter code saved: nothing is unsaved.
  await page.goto(`/teacher/exams/${exam.id}`);
  await page.getByRole('button', { name: /問題を追加/ }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: '問題1' })).toBeVisible();
  await expect(page.getByText('基本情報を保存')).toBeVisible();
  await expect(page.getByText('未保存の変更があります')).toHaveCount(0);
  await expect(page.getByLabel('表示順')).toHaveCount(0);

  // Six cases from a JSON file: the format follows the file.
  await page.getByRole('button', { name: '一括追加', exact: true }).click();
  const cases = [1, 2, 3, 4, 5, 6].map((n) => ({ input: `${n}`, expectedOutput: `${n}` }));
  await page
    .locator('input[type="file"][accept*=".json"]')
    .first()
    .setInputFiles({ name: 'cases.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(cases)) });
  await expect(page.getByRole('button', { name: 'この内容で追加（6件）' })).toBeVisible();
  // Pasted as the standard format, the same text is pointed out.
  await page.getByRole('button', { name: '標準書式' }).click();
  await page.getByRole('button', { name: 'JSON として読み込む' }).click();
  await page.getByRole('button', { name: 'この内容で追加（6件）' }).click();
  const inputs = page.getByLabel('入力（stdin）');
  await expect(inputs).toHaveCount(6);

  // Loaded with six they are folded; one added afterwards is open and focused.
  await page.reload();
  await expect(page.getByText('6件（サンプル 0件）')).toBeVisible();
  await expect(inputs).toHaveCount(0);
  await page.getByRole('button', { name: '+ テストケースを追加' }).click();
  await expect(inputs).toHaveCount(1);
  await expect(inputs).toBeFocused();
  // Saving a changed expected output leaves the row open.
  await page.getByLabel('期待される出力（stdout）').fill('x');
  await page.getByRole('button', { name: 'このテストケースを保存' }).click();
  await expect(page.getByText('● 未保存', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('期待される出力（stdout）')).toHaveValue('x');

  // Several at once.
  await page.getByLabel('テストケース 1 を選択').check();
  await page.getByLabel('テストケース 2 を選択').check();
  await page.getByRole('button', { name: 'サンプルにする' }).click();
  await expect(page.getByText('7件（サンプル 2件）')).toBeVisible();
  await page.getByLabel('テストケース 6 を選択').check();
  await page.getByLabel('テストケース 7 を選択').check();
  await page.getByRole('button', { name: '選択したものを削除' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '削除する' }).click();
  await expect(page.getByText('5件（サンプル 2件）')).toBeVisible();

  // A template replaces the old problem's test cases.
  await page.getByRole('button', { name: /^単一/ }).first().click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByRole('radio', { name: /新しいものに置き換える/ })).toBeChecked();
  await dialog.getByRole('button', { name: '上書きして適用' }).click();
  await expect(page.getByText(/^[1-4]件（サンプル/)).toBeVisible();

  // Its unsaved statement comes back after a reload.
  await expect(page.locator('#task-statement')).toHaveValue(/【問題】/);
  await page.waitForTimeout(800); // the backup's debounce
  page.once('dialog', (d) => void d.accept());
  await page.reload();
  await expect(page.locator('#task-statement')).toHaveValue('');
  await page.getByRole('button', { name: '復元する' }).first().click();
  await expect(page.locator('#task-statement')).toHaveValue(/【問題】/);
  await page.getByRole('button', { name: '基本情報を保存' }).click();
  await expect(page.getByText('保存しました').first()).toBeVisible();
});

test('verifying a solution says why it failed, and whether Java also runs for the students', async ({ page }) => {
  test.setTimeout(120_000);
  await apiLoginTeacher(page.request);
  const { exam } = await api(page, 'post', '/api/exams', { title: 'E2E 解答例の検証', mode: 'EXAM', timeLimitMinutes: 30 });
  const add = async (title: string, language: string, code: string, expectedOutput: string) => {
    const { task } = await api(page, 'post', `/api/exams/${exam.id}/tasks`, { title, language, points: 10, statementMarkdown: 'x' });
    await api(page, 'post', `/api/tasks/${task.id}/test-cases`, { input: '1 2\n', expectedOutput, isSample: true });
    await api(page, 'put', `/api/tasks/${task.id}/solutions/${language}`, { code });
    return task.id as string;
  };
  const js = await add('例外', 'JS', 'throw new Error("こわれた");', '3');
  await add('Java の和', 'JAVA', 'void main() { var p = IO.readln().split(" "); IO.println(Integer.parseInt(p[0]) + Integer.parseInt(p[1])); }', '3');
  await add('Java の実行環境', 'JAVA', 'void main() { IO.println(System.getProperty("java.vm.name")); }', 'x');

  await page.goto(`/teacher/exams/${exam.id}/tasks/${js}`);
  const verify = page.getByRole('button', { name: '解答例でテストケースを検証' });
  await verify.click();
  await expect(page.getByText(/Error: こわれた/)).toBeVisible();
  await expect(page.getByRole('button', { name: '実際の出力を期待値にする' })).toHaveCount(0);

  // On to the next task: nothing of this one stays.
  await page.getByRole('link', { name: '次の問題 →' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Java の和' })).toBeVisible();
  await expect(page.getByText(/Error: こわれた/)).toHaveCount(0);
  await verify.click();
  await expect(page.getByText('✓ 生徒の「実行」（ブラウザ内の簡易実行）でも同じ結果になりました。')).toBeVisible({ timeout: 60_000 });

  await page.getByLabel('問題を選んで移動').selectOption({ label: '3. Java の実行環境' });
  await expect(page.getByRole('heading', { level: 1, name: 'Java の実行環境' })).toBeVisible();
  await verify.click();
  await expect(page.getByText(/件のテストケースで生徒の「実行」（ブラウザ内の簡易実行）と結果が違います/)).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: test.info().outputPath('verify.png'), fullPage: true });

  // All at once, from the exam.
  await page.goto(`/teacher/exams/${exam.id}`);
  await page.getByRole('button', { name: /その他の操作/ }).first().click();
  await page.getByRole('menuitem', { name: /一括検証/ }).click();
  await expect(page.getByText(/テストケース 1 で RE/)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/では結果が違います（テストケース 1：/)).toBeVisible({ timeout: 60_000 });

  // The preview runs Java like the students, or like grading.
  await page.goto(`/teacher/tasks/${js}/preview`);
  await page.getByRole('link', { name: '次の問題 →' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /Java の和/ })).toBeVisible();
  await expect(page.getByRole('button', { name: '採点と同じ環境で実行' })).toBeVisible();
});

test("two tabs on one task: the later save doesn't undo the earlier one", async ({ page, context }) => {
  await apiLoginTeacher(page.request);
  const { exam } = await api(page, 'post', '/api/exams', { title: 'E2E 同時編集', mode: 'EXAM', timeLimitMinutes: 30 });
  const { task } = await api(page, 'post', `/api/exams/${exam.id}/tasks`, { title: '元の題名', points: 10 });
  const url = `/teacher/exams/${exam.id}/tasks/${task.id}`;
  const other = await context.newPage();
  for (const p of [page, other]) {
    await p.goto(url);
    await expect(p.getByLabel('タイトル')).toHaveValue('元の題名');
  }

  await page.getByLabel('タイトル').fill('先に変えた題名');
  await page.getByRole('button', { name: '基本情報を保存' }).click();
  await expect(page.getByText('未保存の変更があります')).toHaveCount(0);

  // Another field: saved, and the title stays the first tab's.
  await other.getByLabel('配点').fill('25');
  await other.getByRole('button', { name: '基本情報を保存' }).click();
  await expect(other.getByLabel('タイトル')).toHaveValue('先に変えた題名');
  await expect(other.getByText('未保存の変更があります')).toHaveCount(0);

  // The same field, behind: refused until it is decided, and the text stays in the form.
  await page.getByLabel('配点').fill('30');
  await page.getByRole('button', { name: '基本情報を保存' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'あとで決める' }).click();
  await expect(page.getByRole('alert').filter({ hasText: '先に変更しています（配点）' })).toBeVisible();
  await expect(page.getByLabel('配点')).toHaveValue('30');

  // What was done to the exam, from its settings.
  await api(page, 'patch', `/api/exams/${exam.id}`, { status: 'PUBLISHED' });
  await other.goto(`/teacher/exams/${exam.id}/settings`);
  await other.getByRole('link', { name: 'この試験の操作履歴' }).click();
  await expect(other.getByRole('cell', { name: '下書き → 公開' })).toBeVisible();
  await other.getByLabel(/絞り込み/).fill('どこにもない');
  await expect(other.getByText('該当する操作はありません。')).toBeVisible();
  await other.getByLabel(/絞り込み/).fill('同時編集');
  await expect(other.getByRole('cell', { name: '公開状態の変更' })).toBeVisible();
  if (process.env.SHOT_DIR) await other.screenshot({ path: `${process.env.SHOT_DIR}/history.png` });
});

test('an added test case is saved only once it is filled in', async ({ page }) => {
  await apiLoginTeacher(page.request);
  const { exam } = await api(page, 'post', '/api/exams', { title: 'E2E 未保存のケース', mode: 'EXAM', timeLimitMinutes: 30 });
  const { task } = await api(page, 'post', `/api/exams/${exam.id}/tasks`, { title: '二倍', points: 10, language: 'JS' });
  await api(page, 'post', `/api/tasks/${task.id}/test-cases`, { input: '1', expectedOutput: '2', isSample: true });
  await api(page, 'put', `/api/tasks/${task.id}/solutions/JS`, { code: 'print(Number(readline()) * 2);' });
  const saved = async () =>
    (await (await page.request.get(`/api/tasks/${task.id}`)).json()).task.testCases.map((t: any) => [t.input, t.expectedOutput]);
  const row = (n: number) => page.locator('.tc-row').nth(n - 1);

  await page.goto(`/teacher/exams/${exam.id}/tasks/${task.id}`);
  await page.getByRole('button', { name: '+ テストケースを追加' }).click();
  await expect(row(2)).toContainText('入力すると保存できます');
  await expect(row(2).getByLabel('入力（stdin）')).toBeFocused();
  await expect(page.getByText('未保存の変更があります')).toHaveCount(0); // nothing to lose yet
  await page.getByRole('button', { name: '境界値チェックリスト' }).click();
  await page.locator('li', { hasText: '0（ゼロ）' }).getByRole('button', { name: '+ ケース追加' }).click();
  await page.locator('li', { hasText: '負数' }).getByRole('button', { name: '+ ケース追加' }).click();
  await page.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(page.getByText(/未保存の変更があります： テストケース（2件）/)).toBeVisible();
  expect(await saved()).toEqual([['1', '2']]);

  // The empty one goes without a question; saving all keeps the order.
  await row(2).getByRole('button', { name: /その他の操作/ }).click();
  await page.getByRole('menuitem', { name: '削除' }).click();
  await expect(page.locator('.tc-row')).toHaveCount(3);
  await row(2).getByLabel('期待される出力（stdout）').fill('0');
  await page.getByRole('button', { name: 'すべて保存' }).click();
  await expect(page.getByText('3件（サンプル 1件）')).toBeVisible();
  await expect(page.getByText('● 未保存', { exact: true })).toHaveCount(0);
  expect(await saved()).toEqual([['1', '2'], ['0', '0'], ['-1', '']]);

  // Verifying saves a filled-in row first and runs it too.
  await page.getByRole('button', { name: '+ テストケースを追加' }).click();
  await row(4).getByLabel('入力（stdin）').fill('5');
  await row(4).getByLabel('期待される出力（stdout）').fill('10');
  await page.getByRole('button', { name: /検証/ }).last().click();
  await expect.poll(saved).toEqual([['1', '2'], ['0', '0'], ['-1', ''], ['5', '10']]);
  await expect(row(4).getByText('● 未保存', { exact: true })).toHaveCount(0);
});

test('a menu in a scrolling table is not cut off, and unpublishing asks first', async ({ page, playwright, baseURL }) => {
  await apiLoginTeacher(page.request);
  const { exam } = await api(page, 'post', '/api/exams', { title: 'E2E 非公開の確認', mode: 'EXAM', timeLimitMinutes: 30 });
  await api(page, 'post', `/api/exams/${exam.id}/tasks`, { title: '一問目', points: 10, language: 'JS' });
  await api(page, 'patch', `/api/exams/${exam.id}`, { status: 'PUBLISHED' });
  const student = await playwright.request.newContext({ baseURL });
  await apiLogin(student, 'withdrawn01');
  expect((await student.post(`/api/student/exams/${exam.id}/attempts`)).ok()).toBeTruthy();

  // Every item can be clicked where it is drawn, also in a short window.
  await page.setViewportSize({ width: 900, height: 420 });
  await page.goto(`/teacher/exams/${exam.id}`);
  const more = page.getByRole('button', { name: /一問目.*操作/ }).last();
  await more.scrollIntoViewIfNeeded();
  await more.click();
  const items = page.getByRole('menuitem');
  await expect(items.first()).toBeFocused();
  for (const item of await items.all()) {
    await item.scrollIntoViewIfNeeded();
    expect(
      await item.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }),
    ).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(items).toHaveCount(0);

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/teacher/exams/${exam.id}/settings`);
  await page.getByLabel('公開ステータス').selectOption('DRAFT');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('いま 1 人が受験中です');
  await dialog.getByRole('button', { name: 'キャンセル' }).click();
  const status = async () => (await (await page.request.get(`/api/exams/${exam.id}`)).json()).exam.status;
  expect(await status()).toBe('PUBLISHED');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await dialog.getByRole('button', { name: '非公開にする' }).click();
  await expect.poll(status).toBe('DRAFT');
});
