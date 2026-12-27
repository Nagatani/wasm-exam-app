import { expect, test } from './test';
import { apiLoginTeacher } from './helpers';

// エクスポート and インポート: several exams in one file, taken in with
// their class, dates and settings changed on the way.

test('exports the filtered exams and imports them with other settings', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await apiLoginTeacher(page.request);
  const post = async (url: string, data: unknown) => {
    const res = await page.request.post(url, { data });
    expect(res.ok(), `${url} → ${res.status()} ${await res.text()}`).toBeTruthy();
    return res.json();
  };
  const { course: old } = await post('/api/courses', { name: 'E2E 取込元', term: '2026' });
  const { course: next } = await post('/api/courses', { name: 'E2E 取込先', term: '2027' });
  const create = async (title: string, more: object) => {
    const { exam } = await post('/api/exams', { title, courseId: old.id, defaultLanguage: 'JS', ...more });
    const { task } = await post(`/api/exams/${exam.id}/tasks`, { title: `${title}の問題`, points: 5 });
    expect((await page.request.patch(`/api/tasks/${task.id}`, { data: { tags: ['タグ'] } })).ok()).toBeTruthy();
    await post(`/api/tasks/${task.id}/test-cases`, { input: 'a', expectedOutput: 'a', isSample: true });
  };
  await create('取込の試験', {
    mode: 'EXAM', timeLimitMinutes: 30, startCode: 'さくら',
    opensAt: new Date(2030, 3, 10, 9).toISOString(), closesAt: new Date(2030, 3, 10, 12).toISOString(),
  });
  await create('取込の演習', { mode: 'PRACTICE', dueAt: new Date(2030, 3, 17, 9).toISOString() });
  await create('入れない演習', { mode: 'PRACTICE' });

  await page.goto('/teacher/exams');
  await page.getByLabel('クラスで絞り込み').selectOption({ label: 'E2E 取込元' });
  // The page starts with the list's filter; everything goes in unless taken out.
  await page.getByRole('link', { name: 'エクスポート' }).click();
  await expect(page.getByLabel('クラスで絞り込み')).toHaveValue(old.id);
  await expect(page.getByRole('button', { name: '0件を書き出す' })).toBeDisabled();
  await page.getByRole('button', { name: '表示中の3件をすべて選ぶ' }).click();
  await page.getByRole('checkbox', { name: /入れない演習/ }).uncheck();
  await page.getByLabel('タイトルで絞り込み').fill('試験');
  await expect(page.getByText('2件を選択中（うち1件は絞り込みで表示していません）')).toBeVisible();
  await page.getByLabel('タイトルで絞り込み').fill('');
  await page.getByRole('button', { name: '答えになるものを除く' }).click();
  await expect(page.getByText('生徒の手に渡らないように')).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: /^開始の合言葉/ })).not.toBeChecked();
  await page.getByRole('checkbox', { name: /^開始の合言葉/ }).check();
  await expect(page.getByText('ファイルに開始の合言葉が入ります')).toBeVisible();
  await page.getByRole('checkbox', { name: /^学習のねらい/ }).uncheck();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '2件を書き出す' }).click(),
  ]);
  const file = testInfo.outputPath('exams.json');
  await download.saveAs(file);
  await expect(page.getByRole('status').filter({ hasText: '2件を書き出しました' })).toBeVisible();
  await page.getByRole('link', { name: '試験・演習', exact: true }).click();

  // From the menu, which marks this page and not 試験・演習.
  await page.getByRole('button', { name: 'メニューを開く', exact: true }).click();
  const menu = page.getByRole('dialog', { name: 'メニュー', exact: true });
  await menu.getByRole('link', { name: 'インポート' }).click();
  await expect(page.getByRole('heading', { name: 'インポート', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'メニューを開く', exact: true }).click();
  await expect(menu.getByRole('link', { name: 'インポート' })).toHaveAttribute('aria-current', 'page');
  await expect(menu.getByRole('link', { name: '試験・演習' })).not.toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('link', { name: 'ほかのシステムの問題を移す手順' })).toHaveAttribute('href', '/teacher/help/data-import');
  await expect(page).toHaveURL(/\/teacher\/exams\/import$/);
  const input = page.getByLabel('試験・演習のJSONファイル');
  await input.setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{') });
  await expect(page.getByRole('alert')).toContainText('JSONとして読み込めませんでした');
  await input.setInputFiles(file);

  // The class of that name is chosen already; all of them go to the new one.
  await expect(page.getByLabel('クラス', { exact: true }).first()).toHaveValue(old.id);
  await page.getByLabel('クラス', { exact: true }).first().selectOption(next.id);
  await page.getByLabel('日程', { exact: true }).fill('2031-04-10');
  await page.getByRole('button', { name: '365日後にずらす' }).click();
  await expect(page.getByText('2031/4/10（木）9:00 開始')).toBeVisible();

  // Only what the file has can be chosen.
  await expect(page.getByRole('checkbox', { name: /^解答例/ })).toBeDisabled();
  await expect(page.getByText('ファイルに入っていません').first()).toBeVisible();
  await page.getByRole('checkbox', { name: /^タグと問題バンク/ }).uncheck();
  await page.getByRole('button', { name: '選択をすべて外す' }).click();
  await expect(page.getByRole('button', { name: '0件を取り込む' })).toBeDisabled();
  await page.getByRole('button', { name: '表示中の2件をすべて選ぶ' }).click();
  await page.getByLabel('タイトルで絞り込み').fill('試験');
  await expect(page.getByText('選択中のうち1件は絞り込みで表示していません')).toBeVisible();

  await page.getByRole('button', { name: '「取込の試験」の設定を変更' }).click();
  await expect(page.getByLabel('開始の合言葉（任意）')).toHaveValue('さくら');
  await page.getByRole('textbox', { name: 'タイトル' }).fill('取り込んだ試験');
  await page.getByLabel('制限時間（分）').fill('45');
  await page.getByLabel('公開ステータス').last().selectOption('PUBLISHED');
  await page.getByLabel('タイトルで絞り込み').fill('');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1280, height: 800 });

  // Leaving asks first.
  await page.getByRole('link', { name: '試験・演習', exact: true }).first().click();
  await page.getByRole('button', { name: '編集を続ける' }).click();

  await page.getByRole('button', { name: '2件を取り込む' }).click();
  await page.getByRole('button', { name: '取り込んで公開する' }).click();
  await expect(page.getByRole('status').filter({ hasText: '2件を取り込みました' })).toBeVisible();

  const { exams } = await (await page.request.get('/api/exams')).json();
  const imported = exams.filter((e: { courseId: string }) => e.courseId === next.id);
  expect(imported).toHaveLength(2);
  expect(imported.find((e: { title: string }) => e.title === '取り込んだ試験')).toMatchObject({
    status: 'PUBLISHED', timeLimitMinutes: 45, taskCount: 1, opensAt: new Date(2031, 3, 10, 9).toISOString(),
  });
  expect(imported.find((e: { title: string }) => e.title === '取込の演習')).toMatchObject({
    status: 'DRAFT', dueAt: new Date(2031, 3, 17, 9).toISOString(),
  });

  await page.getByRole('link', { name: '取り込んだ試験' }).click();
  await expect(page.getByRole('heading', { name: '取り込んだ試験' })).toBeVisible();
});
