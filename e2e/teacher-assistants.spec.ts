import { apiLogin, apiLoginTeacher } from './helpers';
import { expect, test } from './test';

// 似ている提出 on a practice set, and a TA who sees the set's progress.

const CODE = `const n = Number(readline());
let total = 0;
for (let i = 1; i <= n; i++) {
  if (i % 3 === 0 || i % 5 === 0) total += i;
}
print(total);`;

test('finds two alike submissions; a TA sees the progress only', async ({ browser, playwright, baseURL }) => {
  test.setTimeout(90_000);
  const teacher = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(teacher);
  const send = async (url: string, data: unknown, method: 'post' | 'patch' = 'post') => {
    const res = await teacher[method](url, { data });
    expect(res.ok(), `${url} → ${res.status()} ${await res.text()}`).toBeTruthy();
    return res.json();
  };
  const { course } = await send('/api/courses', { name: 'E2E TAのクラス' });
  const { exam } = await send('/api/exams', { title: 'E2E 似ている演習', mode: 'PRACTICE', courseId: course.id });
  const { task } = await send(`/api/exams/${exam.id}/tasks`, { title: '合計', statementMarkdown: '合計を出力', points: 10, language: 'JS' });
  const { testCases } = await send(`/api/tasks/${task.id}/test-cases/bulk`, { cases: [{ input: '10', expectedOutput: '33', isSample: true }] });
  await send(`/api/exams/${exam.id}`, { status: 'PUBLISHED' }, 'patch');

  const codes = { alike01: CODE, alike02: CODE.replaceAll('total', 'sum').replaceAll('n', 'n '), alike03: 'print(33);' };
  for (const [number, code] of Object.entries(codes)) {
    const student = await playwright.request.newContext({ baseURL });
    await apiLogin(student, number);
    await send(`/api/courses/${course.id}/enrollments`, { studentNumbers: [number] });
    const res = await student.post(`/api/student/practice/tasks/${task.id}/submit`, {
      data: { code, compileFailed: false, outcomes: [{ testCaseId: testCases[0].id, stage: 'success', stdout: number === 'alike03' ? '3' : '33' }] },
    });
    expect(res.ok()).toBeTruthy();
    await student.dispose();
  }

  const page = await browser.newPage({ baseURL });
  await apiLoginTeacher(page.request);
  await page.goto(`/teacher/exams/${exam.id}/practice-stats`);
  await page.getByText(/正解までの提出回数の中央値/).click();
  await page.getByRole('button', { name: '似ている提出を探す' }).click();
  await expect(page.getByText('似ている提出が 1 組あります。')).toBeVisible();
  await expect(page.getByText(/alike01 .*／ alike02/)).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('similar.png') });
  await page.getByRole('button', { name: '見比べる' }).click();
  await expect(page.getByRole('dialog', { name: '2人の提出の差分' })).toBeVisible();

  const ta = await browser.newPage({ baseURL });
  await apiLogin(ta.request, 'assist01');
  await page.goto(`/teacher/courses/${course.id}`);
  await page.getByLabel('TA にする人の学籍番号').fill('assist01');
  await page.getByRole('button', { name: 'TA に追加' }).click();
  await expect(page.getByRole('button', { name: /を TA から外す/ })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('course.png'), fullPage: true });

  await ta.goto('/student');
  await ta.getByRole('button', { name: 'メニューを開く' }).click();
  await ta.getByRole('link', { name: '担当クラス（TA）' }).click();
  await ta.screenshot({ path: test.info().outputPath('assist.png') });
  await ta.getByRole('link', { name: 'E2E 似ている演習' }).click();
  await expect(ta.getByRole('row', { name: /alike01/ })).toContainText('1 / 1');
  await expect(ta.getByRole('row', { name: /alike03/ })).toContainText('✕ 1回');
  await ta.screenshot({ path: test.info().outputPath('progress.png') });
  await page.close();
  await ta.close();
});
