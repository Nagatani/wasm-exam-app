import { expect, test } from './test';
import { apiLogin, apiLoginTeacher, PASSWORD, setEditorCode } from './helpers';

// 自由に試す: a student writes a program, runs it with their own input, and
// finds it again after a reload; logging out wipes it. (Named to run after
// exam-flow.spec.ts, which counts on s001 being the only student.)

test('the playground runs code with your own input and keeps it until logout', async ({ page, playwright, baseURL }) => {
  // The first account is the teacher; make sure play01 isn't it.
  const teacher = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(teacher);
  await teacher.dispose();
  await apiLogin(page.request, 'play01');
  await page.goto('/student');
  await page.getByRole('button', { name: 'メニューを開く', exact: true }).click();
  await page.getByRole('dialog', { name: 'メニュー', exact: true }).getByRole('link', { name: '自由に試す' }).click();
  await expect(page.getByRole('heading', { name: '自由に試す', level: 1 })).toBeVisible();

  await page.getByRole('group', { name: '言語' }).getByRole('button', { name: 'JavaScript' }).click();
  await setEditorCode(page, 'const [a, b] = readline().split(" ").map(Number);\nprint(a * b);\n');
  await page.getByLabel('標準入力').fill('6 7\n');
  await page.getByRole('button', { name: /実行（Ctrl/ }).click();
  const output = page.getByRole('status', { name: '実行結果' });
  await expect(output).toContainText('正常終了');
  await expect(output.locator('pre')).toHaveText('42\n');

  await page.reload();
  await expect(page.getByRole('group', { name: '言語' }).getByRole('button', { name: 'JavaScript' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByLabel('標準入力')).toHaveValue('6 7\n');
  // Monaco loads after the page: undefined until it has.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as { monaco?: { editor: { getModels(): { getValue(): string }[] } } }).monaco?.editor
            .getModels()[0]
            ?.getValue() ?? '',
      ),
    )
    .toContain('print(a * b)');

  await page.getByRole('button', { name: 'メニューを開く', exact: true }).click();
  await page.getByRole('button', { name: 'ログアウト' }).click();
  await expect(page).toHaveURL(/\/login/);
  const left = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('wasm-exam-playground:')));
  expect(left).toEqual([]);
  // Logging back in starts from the template.
  await page.getByLabel('学籍番号').fill('play01');
  await page.getByLabel('パスワード', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await expect(page.getByRole('heading', { name: '生徒ダッシュボード' })).toBeVisible();
  await page.goto('/playground');
  await expect(page.getByLabel('標準入力')).toHaveValue('');
});

test('the playground closes while an exam is taken, and keeps the work', async ({ page, playwright, baseURL }) => {
  const teacher = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(teacher);
  const { exam } = await (
    await teacher.post('/api/exams', { data: { title: 'E2E 受験中', mode: 'EXAM', timeLimitMinutes: 30, defaultLanguage: 'JS' } })
  ).json();
  await teacher.post(`/api/exams/${exam.id}/tasks`, { data: { title: '一', points: 1 } });
  await teacher.patch(`/api/exams/${exam.id}`, { data: { status: 'PUBLISHED' } });
  await apiLogin(page.request, 'play02');
  await page.goto('/playground');
  await page.getByLabel('標準入力').fill('書きかけ');

  // Opened before the start: closed on coming back to the tab.
  expect((await page.request.post(`/api/student/exams/${exam.id}/attempts`)).ok()).toBeTruthy();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText('「E2E 受験中」の受験中は')).toBeVisible();
  await expect(page.getByLabel('標準入力')).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('「E2E 受験中」の受験中は')).toBeVisible();

  // The exam allows it: open again, with what was written.
  await teacher.patch(`/api/exams/${exam.id}`, { data: { practiceDuringExam: true } });
  await page.getByRole('button', { name: '再読み込み' }).click();
  await expect(page.getByLabel('標準入力')).toHaveValue('書きかけ');
  await teacher.delete(`/api/exams/${exam.id}`);
  await teacher.dispose();
});
