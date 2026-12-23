import { expect, test } from '@playwright/test';
import { apiLogin, apiLoginTeacher } from './helpers';

// The app shell: the avatar opens the one menu (pages + account) from the
// right, breadcrumbs lead back up, an exam's pages are
// tabs, settings and the admin menu are side-nav sub-pages, and leaving
// unsaved edits through the shell asks first.

test('the top bar, drawers, breadcrumbs and tabs take the teacher around', async ({ page, playwright, baseURL }) => {
  await apiLoginTeacher(page.request);
  // The results page needs a student to list.
  const student = await playwright.request.newContext({ baseURL });
  await apiLogin(student, 'nav01');
  await student.dispose();
  const res = await page.request.post('/api/exams', { data: { title: 'E2E ナビゲーション', mode: 'EXAM', timeLimitMinutes: 30 } });
  expect(res.ok()).toBeTruthy();
  const { exam } = await res.json();

  await page.goto('/teacher');
  await expect(page.getByRole('heading', { name: '教員ダッシュボード', level: 1 })).toBeVisible();

  // The avatar → the one menu (from the right) → クラス管理; navigating
  // closes the drawer. There's no second (☰) menu.
  const menuButton = page.getByRole('button', { name: 'メニューを開く', exact: true });
  await expect(menuButton).toHaveCount(1);
  await menuButton.click();
  const nav = page.getByRole('dialog', { name: 'メニュー', exact: true });
  await expect(nav).toContainText('teacher01');
  await expect(nav.getByRole('link', { name: 'ダッシュボード' })).toHaveAttribute('aria-current', 'page');
  await nav.getByRole('link', { name: 'クラス管理' }).click();
  await expect(page).toHaveURL(/\/teacher\/courses$/);
  await expect(page.getByRole('dialog', { name: 'メニュー', exact: true })).toBeHidden();
  await expect(page.getByRole('heading', { name: 'クラス管理', level: 1 })).toBeVisible();

  // Escape closes the drawer and gives focus back to the button that opened it.
  await menuButton.click();
  await expect(nav).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(nav).toBeHidden();
  await expect(menuButton).toBeFocused();

  // Breadcrumbs: the parent is a link, the current page is not.
  const crumbs = page.getByRole('navigation', { name: 'パンくずリスト' });
  await expect(crumbs.getByText('クラス管理')).toHaveAttribute('aria-current', 'page');
  await crumbs.getByRole('link', { name: 'ダッシュボード' }).click();
  await expect(page).toHaveURL(/\/teacher$/);

  // The dashboard's blocks are also pages of their own: 試験・演習 (the
  // same list, with 新規作成) and クラスの状況.
  await menuButton.click();
  await nav.getByRole('link', { name: '試験・演習' }).click();
  await expect(page).toHaveURL(/\/teacher\/exams$/);
  await expect(page.getByRole('heading', { name: '試験・演習', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: '+ 新規作成' })).toBeVisible();
  await page.getByRole('link', { name: /^E2E ナビゲーション/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`/teacher/exams/${exam.id}$`));
  // On an exam's page the menu marks 試験・演習, and the crumbs lead back to it.
  await menuButton.click();
  await expect(nav.getByRole('link', { name: '試験・演習' })).toHaveAttribute('aria-current', 'page');
  await nav.getByRole('link', { name: 'クラスの状況' }).click();
  await expect(page).toHaveURL(/\/teacher\/class-status$/);
  await expect(page.getByRole('heading', { name: 'クラスの状況', level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'クラスごとの状況' })).toBeVisible();
  await page.goto(`/teacher/exams/${exam.id}`);
  await crumbs.getByRole('link', { name: '試験・演習' }).click();
  await expect(page).toHaveURL(/\/teacher\/exams$/);

  // The same menu → 設定 → the AI機能 section.
  await menuButton.click();
  await nav.getByRole('link', { name: '設定' }).click();
  await expect(page.getByLabel('文字サイズ')).toBeVisible();
  await page.getByRole('navigation', { name: '設定の項目' }).getByRole('link', { name: 'AI機能' }).click();
  await expect(page).toHaveURL(/\/settings\/ai$/);
  await expect(page.getByRole('heading', { name: 'AI機能（このブラウザのみ）' })).toBeVisible();

  // Admin sub-pages; an unknown one falls back to the overview.
  await page.goto('/teacher/admin/nope');
  await expect(page).toHaveURL(/\/teacher\/admin$/);
  await expect(page.getByRole('heading', { name: 'サービス状態' })).toBeVisible();
  await page.getByRole('navigation', { name: '管理者メニューの項目' }).getByRole('link', { name: '権限' }).click();
  await expect(page.getByRole('heading', { name: '教員への昇格' })).toBeVisible();
  // 開発・動作確認 → the AI evaluation page (lazily loaded with web-llm; it
  // only loads a model when started, so a browser without WebGPU still
  // renders it).
  await page.getByRole('navigation', { name: '管理者メニューの項目' }).getByRole('link', { name: '開発・動作確認' }).click();
  await page.getByRole('link', { name: 'AI機能の実機計測を開く' }).click();
  await expect(page).toHaveURL(/\/teacher\/ai-eval$/);
  await expect(page.getByRole('heading', { name: 'AI機能の実機計測', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: '計測の設定' })).toBeVisible();

  // An exam's pages are tabs; the exam's breadcrumb leads back to it.
  await page.goto(`/teacher/exams/${exam.id}`);
  const tabs = page.getByRole('navigation', { name: '試験のページ' });
  await expect(tabs.getByRole('link', { name: '問題', exact: true })).toHaveAttribute('aria-current', 'page');
  await tabs.getByRole('link', { name: '成績' }).click();
  await expect(page).toHaveURL(new RegExp(`/teacher/exams/${exam.id}/results$`));
  await expect(page.getByRole('heading', { name: '生徒別の成績', exact: true })).toBeVisible();
  await crumbs.getByRole('link', { name: 'E2E ナビゲーション' }).click();
  await expect(page).toHaveURL(new RegExp(`/teacher/exams/${exam.id}$`));

  // Unsaved edits on the 設定 tab: leaving through the breadcrumbs asks;
  // "cancel" stays.
  await tabs.getByRole('link', { name: '設定' }).click();
  await expect(page).toHaveURL(new RegExp(`/teacher/exams/${exam.id}/settings$`));
  await page.getByLabel('タイトル', { exact: true }).fill('E2E ナビゲーション（未保存）');
  const leave = page.getByRole('alertdialog', { name: '保存していない変更があります' });
  await crumbs.getByRole('link', { name: 'ダッシュボード' }).click();
  await leave.getByRole('button', { name: '編集を続ける' }).click();
  await expect(page).toHaveURL(new RegExp(`/teacher/exams/${exam.id}/settings$`));
  await expect(page.getByLabel('タイトル', { exact: true })).toHaveValue('E2E ナビゲーション（未保存）');

  // The browser's back button asks the same, and leaves history as it was.
  await page.goBack();
  await leave.getByRole('button', { name: '編集を続ける' }).click();
  await expect(page).toHaveURL(new RegExp(`/teacher/exams/${exam.id}/settings$`));
  await expect(page.getByLabel('タイトル', { exact: true })).toHaveValue('E2E ナビゲーション（未保存）');
  await page.goBack();
  await leave.getByRole('button', { name: '破棄して移動' }).click();
  await expect(page).toHaveURL(new RegExp(`/teacher/exams/${exam.id}$`));
  await page.goForward();
  await expect(page.getByLabel('タイトル', { exact: true })).toHaveValue('E2E ナビゲーション');
  await page.getByLabel('タイトル', { exact: true }).fill('E2E ナビゲーション（未保存）');

  await tabs.getByRole('link', { name: '印刷' }).click();
  await leave.getByRole('button', { name: '破棄して移動' }).click();
  await expect(page).toHaveURL(new RegExp(`/teacher/exams/${exam.id}/print$`));
});
