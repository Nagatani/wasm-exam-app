// CI only: opens a scripts/lan.sh deployment in Chromium, which trusts only the
// installed CA certificate (certificate errors are not ignored), signs in and
// runs a C program — it needs HTTPS, the headers and the self-hosted runtimes.
//   node scripts/ci/lan-browser.mjs https://<host> <number> <password>
import { chromium } from '@playwright/test';

const [base, number, password] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage();
page.setDefaultTimeout(30_000);
try {
  await page.goto(`${base}/login`);
  await page.getByLabel('学籍番号').fill(number);
  await page.getByLabel('パスワード', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await page.waitForURL(/\/teacher$/);
  if (!(await page.evaluate(() => crossOriginIsolated))) throw new Error('not cross-origin isolated');
  await page.goto(`${base}/playground`);
  await page.getByRole('group', { name: '言語' }).getByRole('button', { name: 'C言語', exact: true }).click();
  await page.waitForFunction(() => window.monaco?.editor?.getModels()?.length);
  await page.locator('.monaco-editor').first().waitFor();
  const code = '#include <stdio.h>\nint main(void) { puts("lan-ok"); }\n';
  // Monaco may overwrite a value set while it is still loading.
  await page.waitForFunction((text) => {
    const model = window.monaco.editor.getModels()[0];
    if (model.getValue() === text) return true;
    model.setValue(text);
    return false;
  }, code, { polling: 1000 });
  await page.getByRole('button', { name: /実行（Ctrl/ }).click();
  await page.getByRole('status', { name: '実行結果' }).getByText('lan-ok').waitFor({ timeout: 120_000 });
  console.log('signed in and ran a C program over HTTPS');
} catch (err) {
  console.error(await page.locator('body').innerText().catch(() => ''));
  throw err;
} finally {
  await browser.close();
}
