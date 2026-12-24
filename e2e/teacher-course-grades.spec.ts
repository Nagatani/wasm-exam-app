import { readFile } from 'node:fs/promises';
import { expect, test } from './test';
import { apiLogin, apiLoginTeacher } from './helpers';

// 成績一覧: the class × its exams and practice sets, one student's record from
// there, and the CSV.
test('the term’s grades of a class, down to one student', async ({ page, playwright, baseURL }, testInfo) => {
  await apiLoginTeacher(page.request);
  const post = async (url: string, data: unknown) => (await page.request.post(url, { data })).json();
  const student = await playwright.request.newContext({ baseURL });
  await apiLogin(student, 'grades01');
  await apiLogin(await playwright.request.newContext({ baseURL }), 'grades02');
  const { course } = await post('/api/courses', { name: 'E2E 成績一覧', term: '2026' });
  await post(`/api/courses/${course.id}/enrollments`, { studentNumbers: ['grades01', 'grades02'] });
  const { exam } = await post('/api/exams', { title: 'E2E 一覧の演習', mode: 'PRACTICE', courseId: course.id });
  const { task } = await post(`/api/exams/${exam.id}/tasks`, { title: '足し算', points: 10, language: 'JS' });
  const { testCases } = await post(`/api/tasks/${task.id}/test-cases/bulk`, {
    cases: [{ input: '1 2', expectedOutput: '3', isSample: true }],
  });
  await page.request.patch(`/api/exams/${exam.id}`, { data: { status: 'PUBLISHED' } });
  await student.post(`/api/student/practice/tasks/${task.id}/submit`, {
    data: { code: 'print(3)', compileFailed: false, outcomes: [{ testCaseId: testCases[0].id, stage: 'success', stdout: '3' }] },
  });

  await page.goto(`/teacher/courses/${course.id}`);
  await page.getByRole('link', { name: '成績一覧', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'E2E 成績一覧 の成績一覧' })).toBeVisible();
  const row = (n: string) => page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: n }) });
  await expect(row('grades01')).toContainText('1 / 1問');
  await expect(row('grades02')).toContainText('未着手');
  await expect(row('クラス平均')).toContainText('50%');
  await page.screenshot({ path: testInfo.outputPath('grades.png') });

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'CSVダウンロード' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('E2E 成績一覧-成績一覧.csv');
  expect(await readFile(await file.path(), 'utf8')).toContain('grades01');

  await page.getByRole('checkbox', { name: '未提出がある生徒だけ' }).check();
  await expect(row('grades01')).toHaveCount(0);
  await page.reload();
  await expect(row('grades02')).toBeVisible();
  await expect(row('grades01')).toHaveCount(0);
  await page.getByRole('checkbox', { name: '未提出がある生徒だけ' }).uncheck();

  await page.getByRole('checkbox', { name: '正解の少ない演習' }).check();
  await expect(page.getByText('条件に一致する生徒がいません。')).toBeVisible();
  await page.getByRole('checkbox', { name: '正解の少ない演習' }).uncheck();

  await row('grades01').getByRole('link', { name: 'grades01' }).click();
  await expect(page.getByText('1. 足し算：✓ 正解（1回）')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('student.png') });
  await page.getByRole('link', { name: '次の生徒 →' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'grades02' })).toBeVisible();
  await page.getByRole('link', { name: '← 前の生徒' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'grades01' })).toBeVisible();
  await page.getByRole('link', { name: 'E2E 一覧の演習' }).click();
  await expect(page).toHaveURL(/practice-stats\?q=grades01/);
});
