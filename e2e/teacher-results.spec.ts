import { expect, test } from './test';
import { apiLogin, apiLoginTeacher } from './helpers';

// The teacher's 成績 and 演習の状況: who is where in the exam, finding answers
// by verdict, reading one task's submissions student after student, and a
// comment that isn't lost before it is saved.

test('the teacher follows, filters and comments on submissions', async ({ page, playwright, baseURL }) => {
  test.setTimeout(120_000);
  const teacher = page.request;
  await apiLoginTeacher(teacher);
  const post = async (url: string, data: unknown, method: 'post' | 'put' | 'patch' = 'post') => {
    const res = await teacher[method](url, { data });
    expect(res.ok(), `${url} → ${res.status()} ${await res.text()}`).toBeTruthy();
    return res.json();
  };
  const createSet = async (exam: object, titles: string[]) => {
    const created = (await post('/api/exams', exam)).exam;
    const tasks = [];
    for (const [order, title] of titles.entries()) {
      const { task } = await post(`/api/exams/${created.id}/tasks`, {
        order,
        title,
        statementMarkdown: title,
        points: 10,
        language: 'JS',
      });
      const { testCases } = await post(`/api/tasks/${task.id}/test-cases/bulk`, {
        cases: [
          { input: '1 2', expectedOutput: '3', isSample: true },
          { input: '0 0', expectedOutput: '0', isSample: false },
        ],
      });
      tasks.push({ id: task.id, testCases });
    }
    await post(`/api/exams/${created.id}`, { status: 'PUBLISHED' }, 'patch');
    return { id: created.id as string, tasks };
  };

  const exam = await createSet({ title: 'E2E 成績の確認', mode: 'EXAM', timeLimitMinutes: 30 }, ['足し算', '引き算']);
  await page.goto(`/teacher/exams/${exam.id}/settings`);
  await page.getByRole('checkbox', { name: /^問題の順番を生徒ごとに変える/ }).check();
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByText('保存しました')).toBeVisible();
  const answer = async (studentNumber: string, codes: string[], submit: boolean) => {
    const student = await playwright.request.newContext({ baseURL });
    await apiLogin(student, studentNumber);
    expect((await student.post(`/api/student/exams/${exam.id}/attempts`)).ok()).toBeTruthy();
    for (const [i, code] of codes.entries()) {
      const res = await student.put(`/api/student/tasks/${exam.tasks[i].id}/draft`, {
        data: { code, keystrokeCount: 10, pasteCount: 0, pastedCharCount: 0, timeSpentSeconds: 90 },
      });
      expect(res.ok()).toBeTruthy();
    }
    if (submit) expect((await student.post(`/api/student/exams/${exam.id}/submit`)).status()).toBe(202);
    return student;
  };
  const SUM = 'const [a, b] = readline().split(" ").map(Number);\nprint(a + b);';
  await answer('results01', [SUM, SUM], true);
  await answer('results02', ['print(3); // 決め打ち', 'print('], true);
  await answer('results03', ['print(3); // もう一人'], true);
  await answer('results04', [SUM], false);

  // The page keeps itself up to date while the answers are graded.
  await page.goto(`/teacher/exams/${exam.id}/results`);
  const row = (n: string) => page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: n, exact: true }) });
  await expect(row('results02')).toContainText('CE', { timeout: 60_000 });
  await expect(row('results04')).toContainText('受験中 1/2問');
  await expect(row('results01')).toContainText('20');
  await expect(row('results03')).toContainText('未提出');

  // For everyone still answering: a message, and more time.
  const live = page.getByRole('region', { name: '受験中の生徒への対応' });
  await live.getByLabel('受験中の画面に出す連絡').fill('残り10分です');
  await live.getByRole('button', { name: '連絡を送る' }).click();
  await expect(live.getByRole('list', { name: '送った連絡' })).toContainText('残り10分です');
  await live.getByRole('button', { name: '受験中の1人を延長する' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '延長する' }).click();
  await expect(live.getByText('1人の時間を10分延長しました。')).toBeVisible();
  await expect(row('results04')).toContainText('延長 10分');
  await expect(row('results01')).not.toContainText('延長');

  const overview = page.getByRole('region', { name: '概要' });
  await expect(overview.getByText('3人')).toHaveCount(0);
  await expect(overview.getByText('正答率 33%').first()).toBeVisible();
  await overview.getByText('テストケース別の通過').first().click();
  await expect(overview.getByText('3 / 3 人')).toBeVisible();
  await expect(overview.getByText('1 / 3 人')).toBeVisible();
  // … and who failed it, with what they printed.
  await overview.getByText('WA', { exact: false }).last().scrollIntoViewIfNeeded();
  await overview.locator('details details summary').first().click();
  await expect(overview.getByText('期待する出力').first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('failures.png'), fullPage: true });
  await overview.getByRole('link', { name: '通らなかった提出を見る' }).first().click();
  await expect(page.getByText('1 / 2 人目')).toBeVisible();
  await page.getByRole('button', { name: /が通らなかった提出/ }).click();
  await expect(page.getByText('1 / 3 人目')).toBeVisible();
  await page.goto(`/teacher/exams/${exam.id}/results`);
  await page.screenshot({ path: test.info().outputPath('results.png'), fullPage: true });

  // 気になる点: who carries which mark, in the row, opened, and as a filter.
  const marks = page.getByRole('group', { name: '気になる点で絞り込み' });
  await expect(row('results02')).toContainText('支援 3');
  await expect(row('results01')).not.toContainText('支援');
  await marks.getByRole('button', { name: 'コンパイルエラーのまま提出 1人' }).click();
  await expect(row('results03')).toHaveCount(0);
  await row('results02').getByRole('button', { name: /の詳細を開く$/ }).click();
  await expect(page.getByRole('list', { name: /の気になる点$/ })).toContainText('コンパイルエラーのまま提出：問2');
  const devices = page.getByRole('region', { name: /の受験した端末$/ });
  await expect(devices).toContainText('端末1');
  await expect(devices).toContainText(/::1|127\.0\.0\.1/);
  await expect(page.getByText('この生徒の画面での問題の順番')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('signals.png'), fullPage: true });
  await marks.getByRole('button', { name: 'コンパイルエラーのまま提出 1人' }).click();
  await expect(row('results03')).toBeVisible();
  // Looked into: out of the counts, still listed, with a note among teachers.
  const looked = page.getByRole('region', { name: /の気になる点の確認$/ });
  await looked.getByRole('button', { name: '「コンパイルエラーのまま提出」を確認済みにする' }).click();
  await expect(looked.getByText('✓ 確認済み')).toBeVisible();
  await expect(row('results02')).toContainText('支援 2');
  await looked.getByRole('textbox', { name: /の確認のメモ$/ }).fill('面談で確認した');
  await looked.getByRole('button', { name: 'メモを保存' }).click();
  await expect(looked.getByText('保存しました')).toBeVisible();
  await marks.getByRole('button', { name: '確認済み 1人' }).click();
  await expect(row('results03')).toHaveCount(0);
  await expect(looked.getByRole('textbox', { name: /の確認のメモ$/ })).toHaveValue('面談で確認した');
  await page.screenshot({ path: test.info().outputPath('signals-reviewed.png'), fullPage: true });
  await marks.getByRole('button', { name: '確認済み 1人' }).click();

  // By verdict; the filter is in the address, so a reload keeps it.
  await page.getByRole('combobox', { name: '問題で絞り込み' }).selectOption({ label: '1. 足し算' });
  await page.getByRole('combobox', { name: '判定で絞り込み' }).selectOption('WA');
  await expect(row('results01')).toHaveCount(0);
  await page.reload();
  await expect(row('results02')).toBeVisible();
  await expect(row('results03')).toBeVisible();
  await expect(row('results01')).toHaveCount(0);

  // One task's submissions, one after the other. A comment being written
  // survives going to the next student and back.
  await page.getByRole('link', { name: '提出を順に確認する' }).click();
  await expect(page.getByText('決め打ち')).toBeVisible();
  const comment = page.getByRole('textbox', { name: '足し算への生徒へのコメント' });
  await comment.fill('0 と 0 の場合も試しましょう。');
  await page.getByRole('button', { name: '次の生徒 →' }).click();
  await expect(page.getByText('もう一人')).toBeVisible();
  await expect(comment).toHaveValue('');
  await page.getByRole('button', { name: '← 前の生徒' }).click();
  await expect(comment).toHaveValue('0 と 0 の場合も試しましょう。');
  await page.getByRole('button', { name: 'コメントを保存' }).click();
  await expect(page.getByText('● 未保存')).toHaveCount(0);
  // … and is offered for the next one.
  await page.getByRole('button', { name: '次の生徒 →' }).click();
  await page.getByRole('combobox', { name: 'これまでのコメントから選ぶ' }).selectOption('0 と 0 の場合も試しましょう。');
  await expect(comment).toHaveValue('0 と 0 の場合も試しましょう。');
  await page.getByRole('checkbox', { name: '氏名を隠す' }).check();
  await expect(page.getByText(/^results03/)).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('review.png'), fullPage: true });

  // Leaving with the unsaved one asks first.
  await page.getByRole('navigation', { name: 'パンくずリスト' }).getByRole('link', { name: '成績', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '破棄して移動' }).click();
  await expect(page.getByRole('heading', { name: '生徒別の成績' })).toBeVisible();

  // 差し戻し also works on a first attempt still being answered.
  await row('results04').getByRole('button', { name: /の詳細を開く$/ }).click();
  await expect(page.getByText(/下書きあり 1 \/ 2 問/)).toBeVisible();
  await page.getByRole('button', { name: '差し戻し', exact: true }).click();
  const confirm = page.getByRole('alertdialog', { name: '差し戻し' });
  await expect(confirm).toContainText('受験中の解答（保存済みの下書き）も消えます。');
  await confirm.getByRole('button', { name: '差し戻す' }).click();
  await expect(row('results04')).not.toContainText('受験中');

  // 演習の状況: the history opens under the student's row.
  const practice = await createSet({ title: 'E2E 演習の確認', mode: 'PRACTICE' }, ['足し算']);
  const student = await playwright.request.newContext({ baseURL });
  await apiLogin(student, 'results01');
  for (const [code, out] of [['print(1);', '1'], [SUM, null], [`${SUM} // 清書`, null]] as const) {
    const [task] = practice.tasks;
    const res = await student.post(`/api/student/practice/tasks/${task.id}/submit`, {
      data: {
        code,
        compileFailed: false,
        outcomes: task.testCases.map((tc: { id: string; expectedOutput: string }) => ({
          testCaseId: tc.id,
          stage: 'success',
          stdout: out ?? tc.expectedOutput,
        })),
      },
    });
    expect(res.ok()).toBeTruthy();
  }
  const stuck = await playwright.request.newContext({ baseURL });
  await apiLogin(stuck, 'results02');
  const runs = Array.from({ length: 10 }, () => ({ type: 'RUN', ago: 0, status: 'WA' }));
  const logged = await stuck.post(`/api/student/practice/tasks/${practice.tasks[0].id}/activity`, { data: { events: runs } });
  expect(logged.ok()).toBeTruthy();
  await page.goto(`/teacher/exams/${practice.id}/practice-stats`);
  await page.getByRole('group', { name: '気になる点で絞り込み' }).getByRole('button', { name: '支援 1人' }).click();
  await expect(row('results01')).toHaveCount(0);
  await row('results02').getByRole('button', { name: /の気になる点を開く$/ }).click();
  await expect(page.getByRole('list', { name: /の気になる点$/ })).toContainText('問1（正解しなかった実行 10回）');
  await page.screenshot({ path: test.info().outputPath('practice-signals.png'), fullPage: true });
  await page.getByRole('group', { name: '気になる点で絞り込み' }).getByRole('button', { name: '支援 1人' }).click();
  await row('results01').getByRole('button', { name: '✓ 2回目で正解' }).click();
  const panel = page.getByRole('region', { name: '提出履歴' });
  await expect(panel.getByRole('table', { name: '足し算のテストケース別判定結果' })).toBeVisible();
  await panel.getByRole('button', { name: '前の提出との差分' }).click();
  await expect(page.getByRole('dialog', { name: '前の提出との差分' })).toContainText('追加 1 行');
  await page.keyboard.press('Escape');
  await page.screenshot({ path: test.info().outputPath('practice.png'), fullPage: true });
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'CSVダウンロード' }).click();
  expect((await download).suggestedFilename()).toBe('E2E 演習の確認-演習の状況.csv');

  // A corrected test case: the answers are judged again, on the real judge,
  // and what they got when submitted stays in the history.
  const [corrected] = practice.tasks[0].testCases;
  const patched = await page.request.patch(`/api/test-cases/${corrected.id}`, { data: { expectedOutput: '999' } });
  expect(patched.ok()).toBeTruthy();
  await page.reload();
  await expect(page.getByText('提出の後に変更された問題があります。')).toBeVisible();
  await page.getByRole('button', { name: '再採点する' }).click();
  await page.getByRole('alertdialog', { name: '提出の再採点' }).getByRole('button', { name: '再採点する' }).click();
  await expect(page.getByText('再採点が終わりました：2 件を再採点、2 件で判定か得点が変わりました')).toBeVisible({ timeout: 30_000 });
  await row('results01').getByRole('button', { name: /✗ 3回/ }).click();
  await expect(panel.getByText(/提出時は AC/).first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('practice-regraded.png'), fullPage: true });
});
