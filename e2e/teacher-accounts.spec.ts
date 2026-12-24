import { expect, test } from '@playwright/test';
import { apiLogin, apiLoginTeacher, PASSWORD } from './helpers';

// Account upkeep in the browser: a roster's preview and what it leaves out,
// names that differ, a course's own URL, a waiting password request, and
// finding / disabling an account from the admin menu.

test('a roster shows what it leaves out, and existing names can follow it', async ({ page, playwright, baseURL }) => {
  const other = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(page.request);
  await apiLogin(other, 'acct01'); // no name yet: the list shows the number
  await page.context().addInitScript(() => {
    window.open = () => null; // the print window
  });

  await page.goto('/teacher/courses');
  await page.getByRole('button', { name: '+ 新規クラス' }).click();
  await page.getByLabel('クラス名').fill('E2E 名簿クラ');
  await page.getByRole('button', { name: '作成する' }).click();
  await expect(page).toHaveURL(/\/teacher\/courses\/[^/]+$/);
  await expect(page.getByRole('heading', { name: 'E2E 名簿クラ' })).toBeVisible();

  // Fix the name; a reload stays on the course.
  await page.getByRole('button', { name: 'クラスのその他の操作' }).click();
  await page.getByRole('menuitem', { name: '名前・学期を編集' }).click();
  await page.getByLabel('クラス名').fill('E2E 名簿クラス');
  await page.getByRole('button', { name: '保存する' }).click();
  await expect(page.getByRole('heading', { name: 'E2E 名簿クラス' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'E2E 名簿クラス' })).toBeVisible();

  await page.getByRole('button', { name: '+ 生徒を追加' }).click();
  await page
    .getByLabel('学籍番号,氏名（1行に1人・CSV可）')
    .fill('学籍番号,氏名,フリガナ\nacct01,山田 太郎,ヤマダ\nａｃｃｔ０２,佐藤 花子,サトウ\nacct03\n学生4,高橋,タカハシ');
  await expect(page.getByText('2名を読み取りました')).toBeVisible();
  await expect(page.getByText('次の 2 行は登録されません')).toBeVisible();
  await expect(page.getByText(/^4行目：/)).toBeVisible();
  await expect(page.getByText(/^5行目：学籍番号の形式が違います/)).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('roster.png'), fullPage: true });
  await page.getByRole('button', { name: '2名のアカウントを作成' }).click();
  await expect(page.getByText(/1 名作成 ・ 2 名をこのクラスに登録/)).toBeVisible();
  await page.getByRole('button', { name: '選んだ1名を名簿の氏名に変更' }).click();
  const roster = page.getByRole('table', { name: 'E2E 名簿クラスの受講者' });
  await expect(roster.getByRole('row', { name: /acct01 山田 太郎/ })).toBeVisible();
  await page.getByLabel('受講者を絞り込む').fill('佐藤花');
  await expect(roster.getByRole('row', { name: /acct01/ })).toHaveCount(0);
  await expect(roster.getByRole('row', { name: /acct02/ })).toBeVisible();
  await other.dispose();
});

test('a waiting password request shows on the dashboard; accounts are found by name and disabled', async ({ page, playwright, baseURL }) => {
  const student = await playwright.request.newContext({ baseURL });
  await apiLogin(student, 'acct11');
  await student.post('/api/auth/request-password-reset', { data: { studentNumber: 'acct11' } });
  await apiLoginTeacher(page.request);
  await page.request.post('/api/students/display-names', {
    data: { updates: [{ studentNumber: 'acct11', displayName: '鈴木 一郎' }] },
  });

  await page.goto('/teacher');
  await page.getByRole('button', { name: 'メニューを開く', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'メニュー', exact: true }).getByLabel(/未処理の申請 \d+件/)).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: '申請を確認する' }).click();
  await expect(page).toHaveURL(/\/teacher\/admin\/accounts$/);

  await page.getByLabel('学籍番号・氏名で探す').fill('鈴木一');
  const found = page.getByRole('table', { name: '見つかったアカウント' });
  await found.getByRole('button', { name: 'acct11 鈴木 一郎 の操作' }).click();
  await page.getByRole('menuitem', { name: '無効にする' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'アカウントを無効にする' });
  await expect(confirm).toContainText('acct11 鈴木 一郎');
  await confirm.getByRole('button', { name: '無効にする' }).click();
  await expect(found.getByText('無効', { exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('accounts.png'), fullPage: true });
  const refused = await student.post('/api/auth/login', { data: { studentNumber: 'acct11', password: PASSWORD } });
  expect(refused.status()).toBe(403);

  // Promoting names the person first.
  await apiLogin(student, 'acct12');
  await page.goto('/teacher/admin/roles');
  await page.getByLabel('学籍番号').fill('acct12');
  await page.getByRole('button', { name: '教員に昇格' }).click();
  const promote = page.getByRole('alertdialog', { name: '教員に昇格' });
  await expect(promote).toContainText('acct12（今は生徒）');
  await expect(promote).toContainText('取り消せません');
  await promote.getByRole('button', { name: '昇格する' }).click();

  // And a wrong one is taken back.
  await page.reload();
  const row = page.getByRole('listitem').filter({ hasText: '（acct12）' });
  await row.getByRole('button', { name: '教員から外す' }).click();
  await page.getByRole('alertdialog', { name: '教員から外す' }).getByRole('button', { name: '教員から外す' }).click();
  await expect(page.getByText('を教員から外しました。')).toBeVisible();
  await expect(row).toHaveCount(0);
  await student.dispose();
});

test('an announcement being written survives a click on another one, and can start later', async ({ page }) => {
  await apiLoginTeacher(page.request);
  await page.request.post('/api/announcements', { data: { title: 'E2E 既存の連絡', body: '本文' } });
  await page.goto('/teacher/announcements');
  const title = page.getByLabel('タイトル');
  await title.fill('E2E 書きかけ');
  const existing = page.getByRole('listitem').filter({ hasText: 'E2E 既存の連絡' });
  await existing.getByRole('button', { name: '編集' }).click();
  const ask = page.getByRole('alertdialog', { name: '書きかけのお知らせがあります' });
  await ask.getByRole('button', { name: '編集を続ける' }).click();
  await expect(title).toHaveValue('E2E 書きかけ');
  await page.getByLabel('本文（任意・Markdown）').fill('**太字**');
  await page.getByRole('button', { name: '本文をプレビュー' }).click();
  await expect(page.getByRole('region', { name: '本文のプレビュー' }).locator('strong')).toHaveText('太字');
  await page.getByLabel('表示の開始日時（任意）').fill('2099-04-01T09:00');
  await page.getByRole('button', { name: '掲載する' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'E2E 書きかけ' })).toContainText('掲載前');

  await existing.getByRole('button', { name: '編集' }).click();
  await expect(title).toBeFocused();
  await expect(title).toHaveValue('E2E 既存の連絡');
});
