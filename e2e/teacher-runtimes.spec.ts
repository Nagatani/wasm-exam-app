import { expect, test } from './test';
import { apiLoginTeacher } from './helpers';

// 実行環境の配信: the libraries this server delivers, checked on the server and
// from this browser. (The runtimes are complete, so checking downloads nothing.)
test.skip(process.env.E2E_RUNTIMES === 'cdn', 'needs the self-hosted runtimes');

test('the teacher sees that every runtime comes from this server', async ({ page }) => {
  await apiLoginTeacher(page.request);
  await page.goto('/teacher/admin');
  await page.getByRole('navigation', { name: '管理者メニューの項目' }).getByRole('link', { name: '実行環境の配信' }).click();
  await expect(page.getByText('✓ セルフホストの設定は完了しています')).toBeVisible();
  for (const name of ['Monaco Editor', 'Pyodide', 'clang']) {
    await expect(page.getByRole('row', { name: new RegExp(`^${name}`) })).toContainText('このサーバーから配信中');
  }
  await expect(page.getByRole('row', { name: /^Demitasse/ })).toContainText('アプリに同梱');

  const button = page.getByRole('button', { name: '今すぐ確認して、足りないものを取得' });
  await button.click();
  await expect(page.getByRole('button', { name: '確認・取得しています...' })).toBeVisible();
  await expect(button).toBeEnabled();
  await expect(page.getByText('✓ セルフホストの設定は完了しています')).toBeVisible();

  // A proxy in front that doesn't pass /runtimes on.
  await page.route('**/runtimes/**', (route) => route.fulfill({ status: 404 }));
  await page.reload();
  await expect(page.getByText('⚠ セルフホストできていないものが3件あります')).toBeVisible();
  await page.unroute('**/runtimes/**');
  await page.reload();
  await expect(page.getByText('✓ セルフホストの設定は完了しています')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('runtimes.png'), fullPage: true });
});
