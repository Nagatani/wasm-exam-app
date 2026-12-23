import { expect, test } from '@playwright/test';
import { apiLoginTeacher } from './helpers';

// A finished year: its exams go to the new class, and the old class leaves the
// everyday lists without losing anything.
test('carry the exams over to the new class and archive the old one', async ({ page }) => {
  await apiLoginTeacher(page.request);
  const post = async (url: string, data: unknown) => (await page.request.post(url, { data })).json();
  const { course: old } = await post('/api/courses', { name: 'E2E 旧年度クラス', term: '2025' });
  await post('/api/courses', { name: 'E2E 新年度クラス', term: '2026' });
  for (const title of ['E2E 年度 第1回', 'E2E 年度 第2回']) {
    await post('/api/exams', { title, timeLimitMinutes: 30, courseId: old.id });
  }

  await page.goto(`/teacher/courses/${old.id}`);
  const menu = page.getByRole('button', { name: 'クラスのその他の操作' });
  await menu.click();
  await page.getByRole('menuitem', { name: /試験・演習を別のクラスへ複製/ }).click();
  await page.getByLabel('複製先のクラス').selectOption({ label: 'E2E 新年度クラス（2026）' });
  await page.getByRole('checkbox', { name: /第2回/ }).uncheck();
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/copy.png` });
  await page.getByRole('button', { name: '1件を複製する' }).click();
  await expect(page.getByText('1件を「E2E 新年度クラス」へ非公開で複製しました。')).toBeVisible();

  await menu.click();
  await page.getByRole('menuitem', { name: /アーカイブする/ }).click();
  await page.getByRole('button', { name: 'アーカイブする' }).click();
  await expect(page.getByText('アーカイブしたクラスです。')).toBeVisible();
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/archived.png` });

  // The list keeps the new class's copy; the old exams are a filter away.
  await page.goto('/teacher/exams');
  await expect(page.getByRole('link', { name: /E2E 年度 第1回/ })).toHaveCount(1);
  await expect(page.getByRole('link', { name: /E2E 年度 第2回/ })).toHaveCount(0);
  await page.getByLabel('クラスで絞り込み').selectOption({ label: 'アーカイブしたクラス' });
  await expect(page.getByRole('link', { name: /E2E 年度 第2回/ })).toBeVisible();

  await page.goto(`/teacher/courses/${old.id}`);
  await menu.click();
  await page.getByRole('menuitem', { name: 'アーカイブから戻す' }).click();
  await expect(page.getByText('クラスを元に戻しました。')).toBeVisible();
  await expect(page.getByText('アーカイブしたクラスです。')).toHaveCount(0);
});
