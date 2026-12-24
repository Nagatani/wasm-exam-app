import { apiLoginTeacher } from './helpers';
import { expect, test } from './test';

// Dates on the teacher's screens: a practice set published in advance with a
// 目安の期限, the list's states and 今日 / 今週, and the exams about to start.

test('a practice set is scheduled in the settings, and the dashboard shows what starts soon', async ({ page }) => {
  await apiLoginTeacher(page.request);
  const create = async (data: Record<string, unknown>) =>
    (await (await page.request.post('/api/exams', { data })).json()).exam as { id: string };
  const set = await create({ title: 'E2E 予約した演習', mode: 'PRACTICE', status: 'PUBLISHED' });
  const soon = await create({
    title: 'E2E もうすぐ始まる試験',
    mode: 'EXAM',
    timeLimitMinutes: 30,
    opensAt: new Date(Date.now() + 3 * 3_600_000).toISOString(),
  });

  await page.goto(`/teacher/exams/${set.id}/settings`);
  await page.getByLabel('公開開始日時（任意）').fill('2099-04-07T09:00');
  await page.getByLabel('目安の期限（任意）').fill('2099-04-14T09:00');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByText('保存しました')).toBeVisible();

  await page.goto('/teacher');
  const row = (title: string) => page.getByRole('listitem').filter({ has: page.getByRole('button', { name: `「${title}」のその他の操作` }) });
  await expect(row('E2E 予約した演習')).toContainText('開始前');
  await expect(row('E2E 予約した演習')).toContainText('目安の期限 2099/4/14（火）9:00');
  const notice = page.getByRole('region', { name: 'まもなく始まる試験' });
  await expect(notice).toContainText('E2E もうすぐ始まる試験');
  await expect(notice).toContainText('まだ非公開です');
  await expect(notice).toContainText('要修正');
  await expect(notice).toContainText('採点サーバー：✓');
  await page.getByRole('group', { name: '日程で絞り込み' }).getByRole('button', { name: '今週' }).click();
  await expect(row('E2E 予約した演習')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('dashboard.png'), fullPage: true });

  // Leave nothing that opens by itself while other specs run.
  for (const { id } of [set, soon]) expect((await page.request.delete(`/api/exams/${id}`)).ok()).toBeTruthy();
});
