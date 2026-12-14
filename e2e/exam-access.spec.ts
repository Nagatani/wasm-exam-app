import { expect, test } from '@playwright/test';
import { apiLogin, apiLoginTeacher } from './helpers';

// Per-exam edit rights in the browser: a teacher who neither created nor
// co-edits an exam (and isn't an administrator) sees it read-only; once added
// as a co-editor they can edit it.

const VIEWER = 't-viewer';

test('a teacher who only views an exam gets a read-only page until added as a co-editor', async ({ page, request }) => {
  // teacher01 (the bootstrap teacher, an administrator) creates the exam.
  await apiLoginTeacher(request);
  const post = async (url: string, data: unknown) => {
    const res = await request.post(url, { data });
    expect(res.ok(), `${url} → ${res.status()} ${await res.text()}`).toBeTruthy();
    return res.json();
  };
  const { exam } = await post('/api/exams', { title: 'E2E 閲覧のみ試験', mode: 'EXAM', timeLimitMinutes: 30, maxAttempts: 1 });
  const { task } = await post(`/api/exams/${exam.id}/tasks`, {
    order: 0,
    title: '閲覧する問題',
    statementMarkdown: '和を出力してください。',
    points: 10,
    language: 'JS',
    starterCode: 'print(1);\n',
  });

  // The viewer: signed up in the browser's own session, then made a teacher.
  await apiLogin(page.request, VIEWER);
  await post('/api/admin/promote-to-teacher', { targetStudentNumber: VIEWER });

  await page.goto('/teacher');
  const row = page.getByRole('listitem').filter({ hasText: 'E2E 閲覧のみ試験' });
  await expect(row.getByText('閲覧のみ', { exact: true })).toBeVisible();

  await page.goto(`/teacher/exams/${exam.id}`);
  await expect(page.getByRole('status').filter({ hasText: '閲覧のみ' })).toBeVisible();
  await expect(page.getByRole('button', { name: '+ 問題を追加' })).toHaveCount(0);
  await page.goto(`/teacher/exams/${exam.id}/settings`);
  await expect(page.getByLabel('タイトル')).toBeDisabled();
  await expect(page.getByRole('button', { name: '保存', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '試験を削除' })).toHaveCount(0);
  const editors = page.getByRole('region', { name: '担当教員' });
  await expect(editors).toContainText('teacher01');
  await expect(editors.getByRole('button', { name: '追加' })).toHaveCount(0);
  await page.goto(`/teacher/exams/${exam.id}`);

  // The task editor: every control disabled, the code editor read-only.
  await page.getByRole('link', { name: /閲覧する問題/ }).click();
  await expect(page.getByRole('status').filter({ hasText: '閲覧のみ' })).toBeVisible();
  await expect(page.getByRole('button', { name: '基本情報を保存' })).toBeDisabled();
  await page.waitForFunction(() => (window as any).monaco?.editor.getEditors().length > 0);
  expect(
    await page.evaluate(() =>
      (window as any).monaco.editor.getEditors().every((e: any) => e.getRawOptions().readOnly === true),
    ),
  ).toBe(true);
  // Nothing became "unsaved" just by viewing it.
  await expect(page.getByText('未保存の変更があります')).toHaveCount(0);

  // Added as a co-editor, the same pages become editable.
  await post(`/api/exams/${exam.id}/editors`, { studentNumber: VIEWER });
  await page.goto(`/teacher/exams/${exam.id}/settings`);
  await expect(page.getByLabel('タイトル')).toBeEnabled();
  await expect(page.getByRole('status').filter({ hasText: '閲覧のみ' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: '担当教員' })).toContainText(VIEWER);
  await page.goto(`/teacher/exams/${exam.id}/tasks/${task.id}`);
  await page.waitForFunction(() => (window as any).monaco?.editor.getEditors().length > 0);
  expect(
    await page.evaluate(() =>
      (window as any).monaco.editor.getEditors().every((e: any) => e.getRawOptions().readOnly === false),
    ),
  ).toBe(true);
});
