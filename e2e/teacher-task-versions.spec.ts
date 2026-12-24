import { readFile } from 'node:fs/promises';
import { expect, test } from './test';
import { apiLogin, apiLoginTeacher } from './helpers';

// A task copied to the next year's exam is one entry of the 問題バンク with its
// past versions, and a student takes their own code home.

test('past versions of a task are listed together and can be added', async ({ page }) => {
  await apiLoginTeacher(page.request);
  const post = async (url: string, data: unknown) => {
    const res = await page.request.post(url, { data });
    expect(res.ok(), `${url} → ${res.status()}`).toBeTruthy();
    return res.json();
  };
  const practice = async (title: string) =>
    (await post('/api/exams', { title, mode: 'PRACTICE', defaultLanguage: 'JS' })).exam.id as string;
  const old = await practice('E2E 版 前年度');
  const { task } = await post(`/api/exams/${old}/tasks`, { title: 'E2E 版のある問題', points: 5, statementMarkdown: '旧' });
  await post(`/api/tasks/${task.id}/duplicate`, { examId: await practice('E2E 版 今年度') });
  const next = await practice('E2E 版 来年度');

  await page.goto(`/teacher/exams/${next}`);
  await page.getByRole('button', { name: '問題バンクから追加' }).first().click();
  const picker = page.getByRole('dialog');
  const entry = picker.getByRole('listitem').filter({ has: page.getByRole('checkbox', { name: 'E2E 版のある問題を選択' }) });
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText('E2E 版 今年度');
  await entry.getByText('過去の版 1 件').click();
  await page.screenshot({ path: test.info().outputPath('versions.png') });
  await entry.getByRole('button', { name: 'この版を追加' }).click();
  await expect
    .poll(async () => (await (await page.request.get(`/api/exams/${next}`)).json()).exam.tasks.map((t: { title: string }) => t.title))
    .toEqual(['E2E 版のある問題']);
});

test('a student saves their own code of a class as one file', async ({ page, playwright, baseURL }) => {
  const teacher = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(teacher);
  const post = async (url: string, data: unknown) => {
    const res = await teacher.post(url, { data });
    expect(res.ok(), `${url} → ${res.status()}`).toBeTruthy();
    return res.json();
  };
  await apiLogin(page.request, 'version01');
  const { course } = await post('/api/courses', { name: 'E2E 持ち帰り' });
  await post(`/api/courses/${course.id}/enrollments`, { studentNumbers: ['version01'] });
  const { exam } = await post('/api/exams', { title: 'E2E 持ち帰り演習', mode: 'PRACTICE', defaultLanguage: 'JS', courseId: course.id });
  const { task } = await post(`/api/exams/${exam.id}/tasks`, { title: '三', points: 1, statementMarkdown: '問題文の目印' });
  const { testCase } = await post(`/api/tasks/${task.id}/test-cases`, { input: '', expectedOutput: '3', isSample: true, order: 0 });
  await teacher.patch(`/api/exams/${exam.id}`, { data: { status: 'PUBLISHED' } });
  const submit = await page.request.post(`/api/student/practice/tasks/${task.id}/submit`, {
    data: { code: 'print(3) // 自分', compileFailed: false, outcomes: [{ testCaseId: testCase.id, stage: 'success', stdout: '3' }] },
  });
  expect(submit.ok()).toBeTruthy();

  await page.goto('/student/records');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /E2E 持ち帰り.*のコードを保存/ }).click();
  const file = await download;
  const text = await readFile(await file.path(), 'utf8');
  expect(text).toContain('print(3) // 自分');
  expect(text).toContain('E2E 持ち帰り演習');
  expect(text).not.toContain('問題文の目印');
  await expect(page.getByRole('status').filter({ hasText: file.suggestedFilename() })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('save-code.png'), fullPage: true });
  await teacher.dispose();
});
