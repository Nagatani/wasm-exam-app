import { expect, test } from '@playwright/test';
import { apiLoginTeacher } from './helpers';

// 表示テーマ: four themes, chosen in the menu or on /settings, applied to the
// page and the code editor, and kept in this browser.

const THEMES = [
  { id: 'white', scheme: 'light', label: 'ホワイト', background: 'rgb(255, 255, 255)' },
  { id: 'light', scheme: 'light', label: 'ライト', background: 'rgb(253, 246, 227)' },
  { id: 'dark', scheme: 'dark', label: 'ダーク', background: 'rgb(45, 42, 46)' },
  { id: 'black', scheme: 'dark', label: 'ブラック', background: 'rgb(0, 0, 0)' },
];

test('each theme applies to the page and the editor, and survives a reload', async ({ page }, testInfo) => {
  await apiLoginTeacher(page.request);
  await page.goto('/playground');
  const editor = page.locator('.monaco-editor-background').first();
  await expect(editor).toBeVisible();
  const menuButton = page.getByRole('button', { name: 'メニューを開く', exact: true });
  const menu = page.getByRole('dialog', { name: 'メニュー', exact: true });

  // Until one is picked: white, whatever the OS prefers, and nothing stored.
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'white');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  expect(await page.evaluate(() => localStorage.getItem('wasm-exam-chosen-theme'))).toBeNull();

  for (const { id, scheme, label, background } of THEMES) {
    await menuButton.click();
    await menu.getByText(label, { exact: true }).click();
    await expect(menu.getByRole('radio', { name: label })).toBeChecked();
    await expect(page.locator('html')).toHaveAttribute('data-theme', id);
    // Native controls and scrollbars follow the theme.
    await expect(page.locator('html')).toHaveCSS('color-scheme', scheme);
    await expect(page.locator('body')).toHaveCSS('background-color', background);
    await expect(editor).toHaveCSS('background-color', background);
    await page.screenshot({ path: testInfo.outputPath(`${id}-menu.png`) });
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
  }

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'black');

  // Printing is always light.
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
  await page.emulateMedia({ media: null });

  // The same choice on /settings, with the keyboard.
  await page.goto('/settings');
  const picker = page.getByRole('main').getByRole('group', { name: '表示テーマ' });
  await expect(picker.getByRole('radio', { name: 'ブラック' })).toBeChecked();
  await picker.getByRole('radio', { name: 'ブラック' }).press('ArrowLeft');
  await expect(picker.getByRole('radio', { name: 'ダーク' })).toBeChecked();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});
