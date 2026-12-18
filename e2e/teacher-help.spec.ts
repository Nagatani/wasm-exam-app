import { expect, test } from '@playwright/test';
import { apiLoginTeacher } from './helpers';

// ヘルプ: the teacher documents of docs/ read inside the app — from the menu,
// with their screenshots, a table of contents and links between documents
// that stay in the app (CSP is enforced, so the bundled images must load).

test('the teacher reads the guides in the app', async ({ page }) => {
  await apiLoginTeacher(page.request);
  await page.goto('/teacher');
  await page.getByRole('button', { name: 'メニューを開く', exact: true }).click();
  await page.getByRole('dialog', { name: 'メニュー', exact: true }).getByRole('link', { name: 'ヘルプ' }).click();

  await expect(page).toHaveURL(/\/teacher\/help\/lecture-preparation$/);
  await expect(page.getByRole('heading', { name: '講義の準備と進め方', level: 1 })).toBeVisible();
  // A screenshot from docs/images is bundled and loads.
  const image = page.getByRole('img', { name: 'クラス管理画面' });
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);

  // The table of contents jumps within the page.
  await page.getByRole('navigation', { name: '目次' }).getByRole('link', { name: 'Step 5：終了後の成績確認・振り返り' }).click();
  await expect(page).toHaveURL(/#step-5/);
  await expect(page.getByRole('heading', { name: 'Step 5：終了後の成績確認・振り返り' })).toBeInViewport();

  // A link to another document opens it in the app, at its heading.
  await page.getByRole('link', { name: '講師向けガイドの「操作の記録」' }).click();
  await expect(page).toHaveURL(/\/teacher\/help\/teacher-guide#/);
  await expect(page.getByRole('heading', { name: '講師向けガイド', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: '操作の記録', exact: true })).toBeInViewport();

  // The side navigation switches documents.
  await page.getByRole('navigation', { name: 'ヘルプの項目' }).getByRole('link', { name: '対応言語と採点のルール' }).click();
  await expect(page.getByRole('heading', { name: '対応言語と採点のルール', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: '採点のルール', exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('help-languages.png') });
});
