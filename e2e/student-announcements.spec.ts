import { expect, test } from '@playwright/test';
import { apiLogin, apiLoginTeacher, PASSWORD, TEACHER } from './helpers';

// (Named to run after exam-flow.spec.ts, which counts on s001 being the only
// student while it runs.)
//
// お知らせ: a teacher writes one from the menu's お知らせ page and the student
// sees it on the dashboard; an お試し試験 is marked on the student's list, with
// its deadline countdown and its description as the pre-exam notice.

async function login(page: import('@playwright/test').Page, studentNumber: string) {
  await page.goto('/login');
  await page.getByLabel('学籍番号').fill(studentNumber);
  await page.getByLabel('パスワード', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'ログイン' }).click();
}

test('a teacher posts an announcement and the student reads it', async ({ page, playwright, baseURL }) => {
  // The student account exists first, and an お試し試験 is published.
  const request = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(request);
  const { exam } = await (
    await request.post('/api/exams', { data: { title: 'E2E お試し試験', mode: 'EXAM', timeLimitMinutes: 10 } })
  ).json();
  const { task } = await (
    await request.post(`/api/exams/${exam.id}/tasks`, { data: { order: 0, title: '練習', points: 10, language: 'JS' } })
  ).json();
  await request.post(`/api/tasks/${task.id}/test-cases`, { data: { input: '', expectedOutput: '1', isSample: true, order: 0 } });
  const published = await request.patch(`/api/exams/${exam.id}`, {
    data: {
      status: 'PUBLISHED',
      isTrial: true,
      description: '範囲: 第1〜3回\n筆記用具を用意してください',
      closesAt: new Date(Date.now() + 3 * 86_400_000 + 3_600_000).toISOString(),
    },
  });
  expect(published.ok()).toBeTruthy();
  await request.post('/api/auth/logout');
  await apiLogin(request, 'notice01');
  await request.dispose();

  await login(page, TEACHER);
  await expect(page.getByRole('heading', { name: '教員ダッシュボード' })).toBeVisible();
  await expect(page.getByRole('link', { name: /E2E お試し試験/ }).locator('..').getByText('お試し', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'メニューを開く', exact: true }).click();
  await page.getByRole('dialog', { name: 'メニュー', exact: true }).getByRole('link', { name: 'お知らせ' }).click();
  await expect(page.getByRole('heading', { name: 'お知らせ', level: 1 })).toBeVisible();
  await page.getByLabel('タイトル').fill('E2E 来週は小テストです');
  await page.getByLabel('本文（任意・Markdown）').fill('範囲は **第3回** までです。');
  await page.getByRole('button', { name: '掲載する' }).click();
  const posted = page.getByRole('listitem').filter({ hasText: 'E2E 来週は小テストです' });
  await expect(posted).toContainText('全員');
  await page.screenshot({ path: test.info().outputPath('teacher-announcements.png'), fullPage: true });

  // Log out through the menu, then the student.
  await page.getByRole('button', { name: 'メニューを開く', exact: true }).click();
  await page.getByRole('button', { name: 'ログアウト' }).click();
  await login(page, 'notice01');
  await expect(page.getByRole('heading', { name: '生徒ダッシュボード' })).toBeVisible();
  const notices = page.getByRole('region', { name: 'お知らせ' });
  await expect(notices.getByText('E2E 来週は小テストです')).toBeVisible();
  await expect(notices.locator('strong', { hasText: '第3回' })).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'E2E お試し試験' }).getByText('お試し', { exact: true })).toBeVisible();
  // The deadline countdown, and the description as the pre-exam notice.
  const trialRow = page.getByRole('listitem').filter({ hasText: 'E2E お試し試験' });
  await expect(trialRow.getByText(/締切 .*（あと3日）/)).toBeVisible();
  await trialRow.getByRole('button', { name: '受験する' }).click();
  const notice = page.getByRole('dialog').getByRole('region', { name: '先生からの連絡' });
  await expect(notice).toContainText('筆記用具を用意してください');
  await page.getByRole('dialog').getByRole('button', { name: 'キャンセル' }).click();
  await page.screenshot({ path: test.info().outputPath('student-dashboard.png'), fullPage: true });
});
