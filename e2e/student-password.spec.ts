import { expect, test } from '@playwright/test';
import { apiLoginTeacher } from './helpers';

// The password change: the forced first-login card has no menu (only
// logout), and the ordinary change is a sub-page of 設定 with the app's
// usual top bar. (Named to run after exam-flow.spec.ts, which counts on s001
// being the only student.)

test('first login forces a menu-less password change; later changes live in 設定', async ({ page, playwright, baseURL }) => {
  // A fresh number each run, so the spec also passes on a reused database.
  const number = `pw${Date.now() % 1_000_000}`;
  const teacher = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(teacher);
  const res = await teacher.post('/api/students/bulk', {
    data: { students: [{ studentNumber: number, displayName: 'パスワード 太郎' }] },
  });
  expect(res.ok(), await res.text()).toBeTruthy();
  const { created } = await res.json();
  const initial: string = created[0].initialPassword;
  await teacher.dispose();

  await page.goto('/login');
  await page.getByLabel('学籍番号').fill(number);
  await page.getByLabel('パスワード', { exact: true }).fill(initial);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await expect(page).toHaveURL(/\/change-password$/);
  await expect(page.getByRole('heading', { name: 'パスワードの変更', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'メニューを開く' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'ログアウト' })).toBeVisible();
  // Other pages still send it back here.
  await page.goto('/settings');
  await expect(page).toHaveURL(/\/change-password$/);

  // Just logged in with it: not asked for again.
  await expect(page.getByLabel('初期パスワード')).toHaveCount(0);
  await page.getByLabel('新しいパスワード（8文字以上）').fill('firstpass1');
  await page.getByLabel('新しいパスワード（確認）').fill('firstpass1');
  await page.getByRole('button', { name: 'パスワードを変更' }).click();
  await expect(page.getByRole('heading', { name: '生徒ダッシュボード' })).toBeVisible();

  // An ordinary change: from the menu into 設定 › パスワードの変更.
  await page.getByRole('button', { name: 'メニューを開く', exact: true }).click();
  await page.getByRole('dialog', { name: 'メニュー', exact: true }).getByRole('link', { name: 'パスワードを変更' }).click();
  await expect(page).toHaveURL(/\/settings\/password$/);
  await expect(page.getByRole('heading', { name: '設定', level: 1 })).toBeVisible();
  await expect(page.getByRole('navigation', { name: '設定の項目' }).getByRole('link', { name: 'パスワードの変更' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await page.getByLabel('現在のパスワード').fill('firstpass1');
  await page.getByLabel('新しいパスワード（8文字以上）').fill('secondpass2');
  await page.getByLabel('新しいパスワード（確認）').fill('secondpass2');
  await page.getByRole('button', { name: 'パスワードを変更' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'パスワードを変更しました' })).toBeVisible();
  await expect(page).toHaveURL(/\/settings\/password$/);

  // The old path now leads to the settings page.
  await page.goto('/change-password');
  await expect(page).toHaveURL(/\/settings\/password$/);
});
