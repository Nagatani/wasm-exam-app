import type { Browser, Page } from '@playwright/test';
import { expect, test } from './test';
import { apiLoginTeacher, setEditorCode } from './helpers';

// A lecture from beginning to end, by the screens alone (no API calls but the
// teacher's login): a class with accounts from a roster, an exam and a
// practice set written from scratch, two students who sit them, and the
// teacher reading, commenting on and releasing the results. The other specs
// look at single screens; this one finds a step that no longer leads to the
// next.

const COURSE = 'E2E 通し クラス';
const EXAM = 'E2E 通し 中間試験';
const PRACTICE = 'E2E 通し 演習';
const SUM = 'const [a, b] = readline().split(" ").map(Number);\nprint(a + b);';
const WRONG = 'print(3); // 決め打ち';

async function menuTo(page: Page, name: string) {
  await page.getByRole('button', { name: 'メニューを開く', exact: true }).click();
  await page.getByRole('dialog', { name: 'メニュー', exact: true }).getByRole('link', { name, exact: true }).click();
}

/** 新規作成 → one task with a sample and a hidden case, verified → published. */
async function author(page: Page, title: string, kind: 'EXAM' | 'PRACTICE') {
  await menuTo(page, '試験・演習');
  // (An empty list offers a second one, which opens the form itself.)
  await page.getByRole('button', { name: '+ 新規作成' }).first().click();
  await page.getByRole('menuitem', { name: /空の試験・演習を作成/ }).click();
  const form = page.getByRole('form', { name: '新しい試験・演習' });
  await form.getByLabel('タイトル').fill(title);
  await form.locator('#exam-mode').selectOption(kind);
  await form.locator('select').filter({ hasText: 'JavaScript' }).selectOption('JS');
  await form.locator('select').filter({ hasText: COURSE }).selectOption({ label: COURSE });
  await form.getByRole('button', { name: /作成/ }).click();
  await page.getByRole('link', { name: title }).first().click();
  await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();

  await page.getByRole('button', { name: /問題を追加/ }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: '問題1' })).toBeVisible();
  await page.getByLabel('タイトル').fill('2つの整数の和');
  await page.locator('#task-statement').fill('空白区切りの2つの整数を読み、**和**を出力してください。');
  await page.getByLabel(/^配点/).fill('10');
  await page.getByRole('button', { name: '基本情報を保存' }).click();
  await expect(page.getByText('保存しました').first()).toBeVisible();

  await page.getByRole('button', { name: '一括追加', exact: true }).click();
  await page.getByLabel('一括追加するテストケースの内容').fill('@sample\n1 2\n---\n3\n===\n10 20\n---\n30');
  await page.getByRole('button', { name: 'この内容で追加（2件）' }).click();
  await expect(page.getByText('2件（サンプル 1件）')).toBeVisible();

  await page.locator('.monaco-editor').nth(1).waitFor();
  await page.evaluate((code) => {
    const editors = (window as any).monaco.editor.getEditors();
    const inSolution = editors.find((e: any) => e.getContainerDomNode().closest('[aria-labelledby="solution-heading"]'));
    inSolution.setValue(code);
  }, SUM);
  await page.getByRole('region', { name: /解答例/ }).getByRole('button', { name: /保存/ }).click();
  await page.getByRole('button', { name: '解答例でテストケースを検証' }).click();
  await expect(page.getByText('すべてのテストケースで期待される出力と一致しました。')).toBeVisible();

  await page.getByRole('navigation', { name: 'パンくずリスト' }).getByRole('link', { name: title }).click();
  await expect(page.getByText('公開前チェック：問題なし')).toBeVisible();
  await page.getByRole('navigation', { name: '試験のページ' }).getByRole('link', { name: '設定' }).click();
  await page.getByLabel('公開ステータス').selectOption('PUBLISHED');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '公開する' }).click();
  await expect(page.getByText('公開中', { exact: true }).first()).toBeVisible();
}

/** First login with the slip's password, then a password of one's own. */
async function firstLogin(browser: Browser, baseURL: string, number: string, initial: string) {
  const page = await (await browser.newContext({ baseURL })).newPage();
  await page.goto('/');
  await page.getByLabel('学籍番号').fill(number);
  await page.getByLabel('パスワード', { exact: true }).fill(initial);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await page.getByLabel('新しいパスワード（8文字以上）').fill(`${number}-own`);
  await page.getByLabel('新しいパスワード（確認）').fill(`${number}-own`);
  await page.getByRole('button', { name: 'パスワードを変更' }).click();
  await expect(page.getByRole('heading', { name: '生徒ダッシュボード' })).toBeVisible();
  return page;
}

async function sitExam(page: Page, code: string, verdict: string | RegExp) {
  await menuTo(page, '試験');
  await page.locator('li', { hasText: EXAM }).getByRole('button', { name: '受験する' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '開始する' }).click();
  await expect(page.getByText('問題 1: 2つの整数の和')).toBeVisible();
  await setEditorCode(page, code);
  await page.getByRole('button', { name: '▶ 実行', exact: true }).click();
  await expect(page.getByText(verdict).first()).toBeVisible();
  await page.getByRole('button', { name: '提出前の確認へ →' }).click();
  await page.getByRole('button', { name: '最終提出する' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '提出する' }).click();
}

test('a lecture: class, authoring, exam, practice, grading and results', async ({ page, browser, baseURL }) => {
  test.setTimeout(240_000);
  await page.addInitScript(() => {
    window.open = () => null; // the printed password slips
  });
  await apiLoginTeacher(page.request);
  await page.goto('/teacher');

  // The class and its accounts.
  await menuTo(page, 'クラス管理');
  await page.getByRole('button', { name: '+ 新規クラス' }).click();
  await page.getByLabel('クラス名').fill(COURSE);
  await page.getByRole('button', { name: '作成する' }).click();
  // Until then the panel is another class's, left by an earlier spec.
  await expect(page.getByRole('heading', { name: COURSE, level: 2 })).toBeVisible();
  await page.getByRole('button', { name: '+ 生徒を追加' }).click();
  await page.getByLabel('学籍番号,氏名（1行に1人・CSV可）').fill('flow01,通し 太郎\nflow02,通し 花子');
  await page.getByRole('button', { name: '2名のアカウントを作成' }).click();
  await expect(page.getByText(/2 名作成 ・ 2 名をこのクラスに登録/)).toBeVisible();
  const roster = page.getByRole('table', { name: `${COURSE}の受講者` });
  const slip = (n: string) => roster.getByRole('row', { name: new RegExp(n) }).getByTitle(/^初期パスワード/).innerText();
  const passwords = [await slip('flow01'), await slip('flow02')];

  await author(page, EXAM, 'EXAM');
  await author(page, PRACTICE, 'PRACTICE');

  // Two students: one right, one wrong.
  const [first, second] = await Promise.all([
    firstLogin(browser, baseURL!, 'flow01', passwords[0]),
    firstLogin(browser, baseURL!, 'flow02', passwords[1]),
  ]);
  await Promise.all([sitExam(first, SUM, '全テストケース正解（AC）'), sitExam(second, WRONG, /不正解|WA/)]);
  await expect(first.getByText('合計: 10 / 10 点')).toBeVisible({ timeout: 60_000 });
  await expect(second.getByText('合計: 0 / 10 点')).toBeVisible({ timeout: 60_000 });

  // Practice: wrong, then right; the set says it is done.
  await menuTo(second, '演習');
  await second.getByRole('link', { name: new RegExp(`^${PRACTICE}`) }).first().click();
  await second.getByRole('link', { name: /2つの整数の和/ }).click();
  await setEditorCode(second, WRONG);
  await second.getByRole('button', { name: '提出する', exact: true }).click();
  await expect(second.getByText(/不正解|WA/).first()).toBeVisible();
  await setEditorCode(second, SUM);
  await second.getByRole('button', { name: '提出する', exact: true }).click();
  await expect(second.getByText('✓ 正解です！')).toBeVisible();

  // The teacher finds the wrong answer, comments, and releases the results.
  await menuTo(page, '試験・演習');
  await page.getByRole('link', { name: EXAM }).first().click();
  await page.getByRole('navigation', { name: '試験のページ' }).getByRole('link', { name: '成績' }).click();
  const row = (n: string) => page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: n, exact: true }) });
  await expect(row('flow01')).toContainText('AC');
  await expect(row('flow02')).toContainText('WA');
  await page.getByRole('combobox', { name: '判定で絞り込み' }).selectOption('WA');
  await expect(row('flow01')).toHaveCount(0);
  await page.getByRole('link', { name: '提出を順に確認する' }).click();
  await expect(page.getByText('決め打ち')).toBeVisible();
  await page.getByRole('textbox', { name: '2つの整数の和への生徒へのコメント' }).fill('入力を読んで計算しましょう。');
  await page.getByRole('button', { name: 'コメントを保存' }).click();
  await expect(page.getByText('● 未保存')).toHaveCount(0);
  const [csv] = await Promise.all([
    page.waitForEvent('download'),
    (async () => {
      await page.getByRole('navigation', { name: 'パンくずリスト' }).getByRole('link', { name: '成績', exact: true }).click();
      await page.getByRole('button', { name: 'CSVダウンロード' }).click();
    })(),
  ]);
  expect(csv.suggestedFilename()).toMatch(/\.csv$/);
  await page.getByRole('navigation', { name: '試験のページ' }).getByRole('link', { name: '設定' }).click();
  await page.getByLabel(/結果の詳細を生徒に公開する/).check();
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByText('未保存の変更があります')).toHaveCount(0);

  // The practice set's figures and the class's grades add up.
  await menuTo(page, '試験・演習');
  await page.getByRole('link', { name: PRACTICE }).first().click();
  await page.getByRole('navigation', { name: '試験のページ' }).getByRole('link', { name: '演習の状況' }).click();
  await expect(row('flow02').getByRole('button', { name: '✓ 2回目で正解' })).toBeVisible();
  await menuTo(page, 'クラスの状況');
  await expect(page.getByRole('heading', { name: 'クラスの状況', level: 1 })).toBeVisible();

  // The student reads the comment and their own code.
  await menuTo(second, '成績・受験記録');
  await second.getByRole('row', { name: new RegExp(EXAM) }).getByRole('link', { name: '結果を見る' }).click();
  await expect(second.getByText('先生からのコメント: 入力を読んで計算しましょう。')).toBeVisible();
  await second.getByRole('link', { name: '2つの整数の和 の詳細を見る' }).click();
  await expect(second.getByText('決め打ち')).toBeVisible();
  await expect(second.getByText('10 20')).toHaveCount(0);

  // Leave nothing for the specs that count.
  for (const title of [EXAM, PRACTICE]) {
    await menuTo(page, '試験・演習');
    await page.getByRole('link', { name: title }).first().click();
    await page.getByRole('navigation', { name: '試験のページ' }).getByRole('link', { name: '設定' }).click();
    await page.getByRole('button', { name: /削除/ }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: /削除する/ }).click();
    await expect(page.getByRole('link', { name: title })).toHaveCount(0);
  }
});
