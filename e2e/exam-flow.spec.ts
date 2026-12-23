import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { apiLoginTeacher, PASSWORD, setEditorCode } from './helpers';

// End-to-end: a teacher-authored JavaScript exam taken by a student in a real
// browser — login, runtime gate, Monaco, in-browser Web Worker execution,
// server-side judging, draft save, final submit — then the teacher's results.
// JavaScript keeps it fast (no clang / Pyodide download).

test.describe.configure({ mode: 'serial' });

const EXAM_TITLE = 'E2E 確認テスト';
const PRACTICE_TITLE = 'E2E 演習セット';
const TIMEUP_EXAM_TITLE = 'E2E 時間切れテスト';
// CodeEditor.tsx's MARKER_OWNER for compile-error markers.
const MARKER_OWNER = 'compile-errors';
const SOLUTION = "const [a, b] = readline().split(' ').map(Number);\nprint(a + b);\n";

async function seed(request: APIRequestContext) {
  const post = async (url: string, data: unknown) => {
    const res = await request.post(url, { data });
    expect(res.ok(), `${url} → ${res.status()} ${await res.text()}`).toBeTruthy();
    return res.json();
  };
  await apiLoginTeacher(request);
  const { exam } = await post('/api/exams', {
    title: EXAM_TITLE,
    mode: 'EXAM',
    timeLimitMinutes: 30,
    maxAttempts: 1,
  });
  const { task } = await post(`/api/exams/${exam.id}/tasks`, {
    order: 0,
    title: '2つの整数の和',
    statementMarkdown: '空白区切りの2つの整数 $A, B$ を読み、その和 $A + B$ を出力してください。',
    points: 10,
    language: 'JS',
  });
  await post(`/api/tasks/${task.id}/test-cases`, { input: '1 2', expectedOutput: '3', isSample: true, order: 0 });
  await post(`/api/tasks/${task.id}/test-cases`, { input: '10 20', expectedOutput: '30', isSample: false, order: 1 });
  const res = await request.patch(`/api/exams/${exam.id}`, { data: { status: 'PUBLISHED' } });
  expect(res.ok()).toBeTruthy();

  // A two-task exam for the task-navigation / time-up spec.
  const { exam: timeUpExam } = await post('/api/exams', {
    title: TIMEUP_EXAM_TITLE,
    mode: 'EXAM',
    timeLimitMinutes: 30,
    maxAttempts: 1,
  });
  for (const order of [0, 1]) {
    const { task: t } = await post(`/api/exams/${timeUpExam.id}/tasks`, {
      order,
      title: `和（${order + 1}）`,
      statementMarkdown: '空白区切りの2つの整数の和を出力してください。',
      points: 10,
      language: 'JS',
    });
    await post(`/api/tasks/${t.id}/test-cases`, { input: '2 3', expectedOutput: '5', isSample: true, order: 0 });
  }
  expect((await request.patch(`/api/exams/${timeUpExam.id}`, { data: { status: 'PUBLISHED' } })).ok()).toBeTruthy();

  // A practice set with one task, for the practice-mode spec.
  const { exam: practice } = await post('/api/exams', { title: PRACTICE_TITLE, mode: 'PRACTICE' });
  const { task: pTask } = await post(`/api/exams/${practice.id}/tasks`, {
    order: 0,
    title: '和を求める（演習）',
    statementMarkdown: '空白区切りの2つの整数の和を出力してください。',
    points: 10,
    language: 'JS',
    starterCode: '// ここに書く\n',
  });
  await post(`/api/tasks/${pTask.id}/test-cases`, { input: '4 5', expectedOutput: '9', isSample: true, order: 0 });
  // A Python task in the same practice set (Pyodide, ~10MB from the CDN).
  const { task: pyTask } = await post(`/api/exams/${practice.id}/tasks`, {
    order: 1,
    title: '和を求める（Python）',
    statementMarkdown: '空白区切りの2つの整数の和を出力してください。',
    points: 10,
    language: 'PYTHON',
  });
  await post(`/api/tasks/${pyTask.id}/test-cases`, { input: '4 5', expectedOutput: '9', isSample: true, order: 0 });
  expect((await request.patch(`/api/exams/${practice.id}`, { data: { status: 'PUBLISHED' } })).ok()).toBeTruthy();
  // The student account (a separate cookie jar is used for the UI login).
  await request.post('/api/auth/logout');
  await post('/api/auth/signup', { studentNumber: 's001', password: PASSWORD });
  return { examId: exam.id as string, practiceId: practice.id as string };
}

async function login(page: Page, studentNumber: string) {
  await page.goto('/login');
  await page.getByLabel('学籍番号').fill(studentNumber);
  await page.getByLabel('パスワード', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'ログイン' }).click();
}

// From the student dashboard's 演習 block (the full list of practice sets) to
// the practice set. The row's link is named by its whole text (title, badges,
// counts); 問題数 tells it from a 続きから link.
async function openPracticeSet(page: Page) {
  await page
    .getByRole('region', { name: '演習', exact: true })
    .getByRole('link', { name: new RegExp(`^${PRACTICE_TITLE}.*問題数`) })
    .click();
}


// Record CSP violations in every page (the server runs with CSP_MODE=enforce)
// and fail the test if any occurred.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      (window as any).__cspViolations.push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
});

test.afterEach(async ({ page }) => {
  const violations = await page.evaluate(() => (window as any).__cspViolations ?? []).catch(() => []);
  expect(violations, 'CSP violations').toEqual([]);
});

let examId = '';
let practiceId = '';

test.beforeAll(async ({ playwright, baseURL }) => {
  const request = await playwright.request.newContext({ baseURL });
  ({ examId, practiceId } = await seed(request));
  await request.dispose();
});

test('a student takes the exam from login to final submit', async ({ page }) => {
  await login(page, 's001');
  await expect(page.getByRole('heading', { name: '生徒ダッシュボード' })).toBeVisible();

  const row = page.locator('li', { hasText: EXAM_TITLE });
  await row.getByRole('button', { name: '受験する' }).click();
  // Nothing starts until the conditions are confirmed.
  const startDialog = page.getByRole('dialog', { name: `「${EXAM_TITLE}」を開始します` });
  await expect(startDialog).toContainText('30分');
  await expect(startDialog).toContainText('1回目 / 1回まで');
  await startDialog.getByRole('button', { name: 'キャンセル' }).click();
  await expect(startDialog).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '生徒ダッシュボード' })).toBeVisible();
  await row.getByRole('button', { name: '受験する' }).click();
  await startDialog.getByRole('button', { name: '開始する' }).click();

  await expect(page.getByText('問題 1: 2つの整数の和')).toBeVisible();
  // Statement math goes through KaTeX (lazily loaded, under the enforced CSP).
  const statement = page.locator('.markdown-body').first();
  await expect(statement.locator('.katex')).toHaveCount(2);
  await expect(statement).not.toContainText('$');
  // Language, points and the fixed per-test-case time limit above the statement.
  const limits = page.getByRole('list', { name: '問題の条件' });
  await expect(limits).toContainText('言語: JavaScript');
  await expect(limits).toContainText('配点: 10点');
  await expect(limits).toContainText('実行時間の上限: 1ケース 10 秒');
  const setCode = (code: string) => setEditorCode(page, code);
  const run = page.getByRole('button', { name: '▶ 実行', exact: true });

  // A syntax error is reported as CE and the app marks its line in the
  // editor (owner-filtered: Monaco's own JS validation adds markers too).
  await setCode('const a = 1;\na +* 2;\n');
  await run.click();
  await expect(page.getByText('コンパイルエラー').first()).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate((owner) =>
        (window as any).monaco.editor.getModelMarkers({ owner }).map((m: any) => m.startLineNumber),
      MARKER_OWNER),
    )
    .toEqual([2]);
  // …and explains the message in plain Japanese (lib/errorHints).
  await expect(page.getByText('エラーメッセージの読み方')).toBeVisible();
  await expect(page.getByText(/記号が足りないか余分です/)).toBeVisible();

  await setCode(SOLUTION);
  await run.click();
  await expect(page.getByText('全テストケース正解（AC）')).toBeVisible();
  // Summary + one tile per test case; a tile jumps to (focuses) that case.
  await expect(page.getByText('テストケース 2 / 2 件 通過')).toBeVisible();
  await page.getByRole('button', { name: 'テストケース 2（非公開）: 正解（AC）（結果へ移動）' }).click();
  await expect(page.locator(':focus')).toContainText('テストケース 2（非公開）');
  // Copying a question (with the code) is a practice-only aid.
  await expect(page.getByRole('button', { name: '質問用にコピー' })).toHaveCount(0);

  // The draft saves itself a few seconds after the last edit.
  await expect(page.getByText('✓ 下書きを保存しました')).toBeVisible();

  // The only task: the button after 実行 leads to the review.
  await page.getByRole('button', { name: '提出前の確認へ →' }).click();
  await expect(page.getByRole('heading', { name: '提出前の確認' })).toBeVisible();
  await expect(page.getByText('保存済み')).toBeVisible();
  await page.getByRole('button', { name: '最終提出する' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '提出する' }).click();

  await expect(page.getByText('提出完了')).toBeVisible();
  await expect(page.getByText('合計: 10 / 10 点')).toBeVisible();
  // maxAttempts 1 → no retake offered.
  await expect(page.getByRole('button', { name: 'もう一度受験する' })).toHaveCount(0);
});

test('exam: the task navigation marks the last run, and unsaved code is saved at time-up', async ({ page }) => {
  // Fake clock (time still flows) so the 30-minute limit can be skipped.
  await page.clock.install();
  await login(page, 's001');
  await page.locator('li', { hasText: TIMEUP_EXAM_TITLE }).getByRole('button', { name: '受験する' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '開始する' }).click();
  await expect(page.getByText('問題 1: 和（1）')).toBeVisible();

  await setEditorCode(page, SOLUTION);
  await page.getByRole('button', { name: '▶ 実行', exact: true }).click();
  await expect(page.getByText('全テストケース正解（AC）')).toBeVisible();
  const nav = page.getByRole('navigation', { name: '問題一覧' });
  await expect(nav.getByRole('button', { name: '問題 1（最後の実行: 正解（AC））' })).toBeVisible();

  // 次の問題へ saves task 1 first (no waiting for the autosave), then task 2
  // is written and time runs out before its autosave.
  await page.getByRole('button', { name: '次の問題へ →' }).click();
  await expect(page.getByText('問題 2: 和（2）')).toBeVisible();
  await expect(nav.getByRole('button', { name: '問題 1（下書き保存済み）（最後の実行: 正解（AC））' })).toBeVisible();
  await expect(page.getByRole('button', { name: '提出前の確認へ →' })).toBeVisible();
  await setEditorCode(page, SOLUTION);
  await expect(page.getByText('● 未保存の変更があります（まもなく自動保存）')).toBeVisible();

  // Time runs out: the unsaved code is saved, then auto-submitted and graded.
  // The pages count the deadline on the server's clock (serverNow in the
  // responses, src/lib/serverClock.ts), so the server's clock has to move
  // with the page's fake one: shift serverNow by the same 31 minutes.
  const SKIP_MS = 31 * 60_000;
  await page.route(/\/api\/student\/exams\/[^/]+(\/attempt)?$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json().catch(() => null);
    if (body && typeof body.serverNow === 'string') {
      body.serverNow = new Date(Date.parse(body.serverNow) + SKIP_MS).toISOString();
    }
    await route.fulfill({ response, json: body });
  });
  await page.clock.fastForward(SKIP_MS);
  await expect(page.getByText('提出完了')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('合計: 20 / 20 点')).toBeVisible();
});

test('the teacher sees the graded result and the submitted code', async ({ page }) => {
  await login(page, 'teacher01');
  await expect(page.getByRole('heading', { name: '教員ダッシュボード' })).toBeVisible();
  await page.goto(`/teacher/exams/${examId}/results`);

  const row = page.locator('tr', { hasText: 's001' }).first();
  await expect(row).toContainText('10');
  await row.getByRole('button', { name: /の詳細を開く$/ }).click();
  await page.getByRole('button', { name: '提出コードと結果を表示' }).click();
  await expect(page.getByText('readline().split')).toBeVisible();
  await expect(page.getByText('1 回目の受験の提出')).toBeVisible();
  // The hidden test case (marked *) was judged on the judge too, and its
  // input, expected and actual output are visible to the teacher.
  const hidden = page
    .getByRole('table', { name: '2つの整数の和のテストケース別判定結果' })
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name: '2*', exact: true }) });
  await expect(hidden.getByRole('cell').nth(0)).toHaveText('10 20');
  await expect(hidden.getByRole('cell').nth(1)).toHaveText('30');
  await expect(hidden.getByRole('cell').nth(2)).toHaveText('30');
  await expect(hidden).toContainText('AC');
  // The run time measured on the judge is shown per test case.
  await expect(hidden.getByRole('cell', { name: /^\d+ms$/ })).toBeVisible();

  // 印刷用: every task's statement and samples, never hidden test cases.
  await page.goto(`/teacher/exams/${examId}`);
  await page.getByRole('navigation', { name: '試験のページ' }).getByRole('link', { name: '印刷' }).click();
  await expect(page.getByRole('heading', { name: '問題 1: 2つの整数の和（10点）' })).toBeVisible();
  await expect(page.getByText('入力例 1')).toBeVisible();
  await expect(page.locator('pre', { hasText: '1 2' })).toBeVisible();
  await expect(page.getByText('10 20')).toHaveCount(0);
  await page.getByLabel('解答例も印刷する（教員用）').check();
  await expect(page.getByText('（解答例は登録されていません）')).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('button', { name: '印刷する' })).toBeHidden();
});

test('practice mode: unsaved code survives a reload and can be restored, then submitted', async ({ page }) => {
  await login(page, 's001');
  await openPracticeSet(page);
  await page.getByRole('link', { name: /和を求める（演習）/ }).click();

  await setEditorCode(page, SOLUTION);
  // The browser-local backup is written after a short debounce.
  await expect
    .poll(() => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('wasm-exam-backup:')).length))
    .toBe(1);

  page.on('dialog', (d) => d.accept()); // beforeunload "leave site?" prompt
  await page.reload();
  await expect(page.getByText('保存されていない編集内容が残っています')).toBeVisible();
  // Monaco loads asynchronously (from a CDN) — on a slow runner the banner
  // can appear before the editor exists.
  await page.waitForFunction(() => (window as any).monaco?.editor.getModels().length > 0);
  await page.getByRole('button', { name: '復元する' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).monaco.editor.getModels()[0].getValue()))
    .toBe(SOLUTION);

  await page.getByRole('button', { name: '提出する', exact: true }).click();
  await expect(page.getByText('全テストケース正解（AC）')).toBeVisible();
  // Submitted → the backup is no longer needed.
  await expect
    .poll(() => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('wasm-exam-backup:')).length))
    .toBe(0);

  // AC: the next unsolved task is offered (the standing 次の問題へ skips in
  // order and is gone on the last task).
  await expect(page.getByRole('button', { name: '次の問題へ →', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '次の問題へ →（問題 2: 和を求める（Python））' }).click();
  await expect(page.getByText('演習 2: 和を求める（Python）')).toBeVisible();
  await expect(page.getByRole('button', { name: '次の問題へ →', exact: true })).toHaveCount(0);
});

test('the teacher sees practice activity and the student’s submission history', async ({ page }) => {
  await login(page, 'teacher01');
  await expect(page.getByRole('heading', { name: '教員ダッシュボード' })).toBeVisible();
  await page.goto(`/teacher/exams/${practiceId}`);
  await page.getByRole('navigation', { name: '試験のページ' }).getByRole('link', { name: '演習の状況' }).click();

  await expect(page.getByRole('heading', { name: PRACTICE_TITLE, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: '生徒別の状況', exact: true })).toBeVisible();
  // s001 solved the only task with one submission (previous spec).
  await expect(page.getByText('1 / 1 人（提出 1 回）')).toBeVisible();
  const row = page.locator('tr', { hasText: 's001' });
  await row.getByRole('button', { name: /✓ 1回/ }).click();
  const history = page.getByRole('region', { name: '提出履歴' });
  await expect(history).toContainText('s001');
  await expect(history).toContainText('AC');
  await expect(history.getByText('readline().split')).toBeVisible();
  // s001 solved on the first try → nobody is flagged as struggling.
  await page.getByRole('button', { name: 'つまずき ⚑' }).click();
  await expect(page.getByText(/表示 0 \/ 1 人/)).toBeVisible();
});

// The authoring screens (TaskEditorPage, ExamDetailPage) end to end: each
// independently saved section, bulk add, verifying the reference solution in
// the browser, adopting its output as the expected output, and the exam-wide
// verification.
test('the teacher edits a task: basic info, test cases, bulk add and solution check', async ({ page }) => {
  await login(page, 'teacher01');
  await expect(page.getByRole('heading', { name: '教員ダッシュボード' })).toBeVisible();
  const api = async (method: 'post' | 'put', url: string, data: unknown) => {
    const res = await page.request[method](url, { data });
    expect(res.ok(), `${url} → ${res.status()}`).toBeTruthy();
    return res.json();
  };
  const { exam } = await api('post', '/api/exams', { title: 'E2E 作問', mode: 'EXAM', timeLimitMinutes: 30 });
  const { task } = await api('post', `/api/exams/${exam.id}/tasks`, {
    order: 0,
    title: '和（作問）',
    statementMarkdown: '2つの整数の和を出力してください。',
    points: 10,
    language: 'JS',
  });
  // The second case's expected output is wrong on purpose.
  await api('post', `/api/tasks/${task.id}/test-cases`, { input: '1 2', expectedOutput: '3', isSample: true, order: 0 });
  await api('post', `/api/tasks/${task.id}/test-cases`, { input: '5 5', expectedOutput: '11', isSample: false, order: 1 });
  await api('put', `/api/tasks/${task.id}/solutions/JS`, { code: SOLUTION });

  await page.goto(`/teacher/exams/${exam.id}/tasks/${task.id}`);
  // 基本情報: edit, the dirty badge, save.
  await page.getByLabel('タイトル').fill('和（作問・編集後）');
  await expect(page.getByText('● 未保存').first()).toBeVisible();
  await page.getByRole('button', { name: '基本情報を保存' }).click();
  await expect(page.getByText('保存しました').first()).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('タイトル')).toHaveValue('和（作問・編集後）');

  // 画像を挿入: uploaded, then inserted into the statement as Markdown.
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'base64',
  );
  await page.locator('input[type="file"][accept^="image/"]').setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: png });
  await expect(page.locator('#task-statement')).toHaveValue(/!\[画像\]\(\/uploads\/[0-9a-f-]+\.png\)/);

  // Bulk add two cases (one sample).
  await page.getByRole('button', { name: '一括追加', exact: true }).click();
  await page.getByLabel('一括追加するテストケースの内容').fill('@sample\n2 2\n---\n4\n===\n7 8\n---\n15');
  await expect(page.getByText('2件を認識（うちサンプル 1件）')).toBeVisible();
  await page.getByRole('button', { name: 'この内容で追加（2件）' }).click();
  const expectedBoxes = page.getByLabel('期待される出力（stdout）');
  await expect(expectedBoxes).toHaveCount(4);
  await expect(expectedBoxes.nth(3)).toHaveValue('15');

  // Verify the saved solution in the browser: one mismatch (5 5 → 10, not 11).
  await page.getByRole('button', { name: '解答例でテストケースを検証' }).click();
  await expect(page.getByRole('heading', { name: '解答例の検証結果' })).toBeVisible();
  await expect(page.getByText('1 件が期待される出力と一致していません。', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: '実際の出力を期待値にする' }).click();
  // The solution's actual stdout, trailing newline included.
  await expect(expectedBoxes.nth(1)).toHaveValue('10\n');
  await page.getByRole('button', { name: '解答例でテストケースを検証' }).click();
  await expect(page.getByText('すべてのテストケースで期待される出力と一致しました。')).toBeVisible();

  // An unsaved language change doesn't move the solution editor: it stays on
  // the saved language (a solution saved under an unsaved language would
  // belong to no task language).
  await page.getByLabel('解答言語').selectOption('PYTHON');
  await expect(page.getByText('解答例コード（JavaScript）', { exact: false })).toBeVisible();
  await expect(page.getByText('言語の変更はまだ保存されていません。', { exact: false })).toBeVisible();
  await page.getByLabel('解答言語').selectOption('JS');
  await expect(page.getByText('言語の変更はまだ保存されていません。', { exact: false })).toHaveCount(0);

  // The exam page verifies every task's solution at once.
  await page.goto(`/teacher/exams/${exam.id}`);
  await expect(page.getByText('公開前チェック').first()).toBeVisible();
  await expect(page.getByText('和（作問・編集後）')).toBeVisible();
  await page.getByRole('button', { name: '試験のその他の操作' }).click();
  await page.getByRole('menuitem', { name: /全問題の解答例を一括検証/ }).click();
  await expect(page.getByText('全問題の解答例検証結果')).toBeVisible();
  await expect(page.getByText(/AC: 1 問/)).toBeVisible();

  // Duplicating a task (its … menu) adds a copy to the list.
  await page.getByRole('button', { name: '問題「和（作問・編集後）」のその他の操作' }).click();
  await page.getByRole('menuitem', { name: /複製/ }).click();
  await expect(page.getByRole('link', { name: /和（作問・編集後）/ })).toHaveCount(2);
});

test('the teacher creates a sample practice set (作問サポート) and lands on it', async ({ page }) => {
  await login(page, 'teacher01');
  await expect(page.getByRole('heading', { name: '教員ダッシュボード' })).toBeVisible();
  await page.getByRole('button', { name: '+ 新規作成' }).click();
  await page.getByRole('menuitem', { name: /サンプルから作成/ }).click();
  const form = page.getByRole('form', { name: 'サンプルから作成' });
  await form.getByLabel('種類').selectOption('PRACTICE');
  await form.getByLabel('解答言語').selectOption('JS');
  await expect(form).toContainText('かっこの対応');
  await form.getByRole('button', { name: 'サンプルを作成する' }).click();

  await expect(page).toHaveURL(/\/teacher\/exams\/[^/]+$/);
  await expect(page.getByRole('heading', { name: 'サンプル演習（JavaScript）' })).toBeVisible();
  await expect(page.getByText('かっこの対応').first()).toBeVisible();

  // 演習として複製: a timed exam copied as an untimed, private practice set.
  await page.goto('/teacher');
  await page.getByRole('button', { name: `「${EXAM_TITLE}」のその他の操作` }).first().click();
  await page.getByRole('menuitem', { name: /演習として複製/ }).click();
  const copy = page.locator('li', { hasText: `${EXAM_TITLE}（演習）` });
  await expect(copy).toContainText('演習（時間制限なし）');
  await expect(copy).toContainText('非公開');
});

test('practice helpers: full-width warning and running with your own input', async ({ page }) => {
  await login(page, 's001');
  await openPracticeSet(page);
  await page.getByRole('link', { name: /和を求める（演習）/ }).click();

  // A full-width semicolon in code is flagged; inside a string it is not.
  await setEditorCode(page, 'print("合計；");\nconst x = 1；\n');
  await expect(page.getByText('全角文字が 1 か所あります（2行目「；」）')).toBeVisible();
  await setEditorCode(page, SOLUTION);
  await expect(page.getByText(/全角文字が/)).toHaveCount(0);

  // 「この入力で試す」 copies the sample into the 自由入力 box; then any input runs.
  await page.getByRole('button', { name: 'この入力で試す' }).click();
  const stdin = page.getByLabel('標準入力');
  await expect(stdin).toHaveValue('4 5');
  await stdin.fill('100 23');
  await page.getByRole('button', { name: '▶ この入力で実行' }).click();
  await expect(page.getByText('正常終了')).toBeVisible();
  await expect(page.locator('pre', { hasText: /^123\s*$/ })).toBeVisible();

  // A runtime error shows the error output.
  await setEditorCode(page, 'throw new Error("boom");\n');
  await page.getByRole('button', { name: '▶ この入力で実行' }).click();
  await expect(page.getByText('実行時エラー')).toBeVisible();
  await expect(page.locator('pre', { hasText: 'Error: boom' })).toBeVisible();
  // A recognised runtime error also gets the plain-Japanese explanation.
  await setEditorCode(page, 'print(foo);\n');
  await page.getByRole('button', { name: '▶ この入力で実行' }).click();
  await expect(page.getByText('「foo」が定義されていません', { exact: false })).toBeVisible();

  // 「初期コードに戻す」 (after a confirmation) puts the starter code back.
  await page.getByRole('button', { name: '初期コードに戻す' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '初期コードに戻す' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).monaco.editor.getModels()[0].getValue()))
    .toBe('// ここに書く\n');
  // Back at the starter code → nothing to reset.
  await expect(page.getByRole('button', { name: '初期コードに戻す' })).toHaveCount(0);

  // 「質問用にコピー」 puts task, last result and code on the clipboard.
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await setEditorCode(page, 'print(1);\n');
  await page.getByRole('button', { name: '▶ 実行', exact: true }).click();
  await expect(page.getByText('不正解（WA）', { exact: false }).first()).toBeVisible();
  await page.getByRole('button', { name: '質問用にコピー' }).click();
  await expect(page.getByText('コピーしました。')).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain(`【質問】演習「${PRACTICE_TITLE}」 問題 1: 和を求める（演習）`);
  expect(copied).toContain('直前の結果: 不正解（WA）（テストケース 0 / 1 件 通過）');
  expect(copied).toContain('print(1);');
});

test('editor settings: font size from the editor footer, aids from /settings', async ({ page }) => {
  await login(page, 's001');
  await openPracticeSet(page);
  await page.getByRole('link', { name: /和を求める（演習）/ }).click();
  await page.waitForFunction(() => (window as any).monaco?.editor.getEditors().length > 0);
  const editorOption = (name: string) =>
    page.evaluate((n) => {
      const m = (window as any).monaco;
      return m.editor.getEditors()[0].getOption(m.editor.EditorOption[n]);
    }, name);

  await page.getByRole('button', { name: '文字を大きくする' }).click();
  await page.getByRole('button', { name: '文字を大きくする' }).click();
  await expect(page.getByText('16px')).toBeVisible();
  await expect.poll(() => editorOption('fontSize')).toBe(16);

  // Persisted per browser: /settings shows it, and switching the aids off applies to the editor.
  await page.goto('/settings');
  await expect(page.getByLabel('文字サイズ')).toHaveValue('16');
  await page.getByLabel('括弧・引用符を自動で閉じる', { exact: true }).uncheck();
  await page.goBack();
  await page.waitForFunction(() => (window as any).monaco?.editor.getEditors().length > 0);
  await expect.poll(() => editorOption('fontSize')).toBe(16);
  await expect.poll(() => editorOption('autoClosingBrackets')).toBe('never');

  await page.goto('/settings');
  await page.getByRole('button', { name: '標準の設定に戻す' }).click();
  await expect(page.getByLabel('文字サイズ')).toHaveValue('14');
  await expect(page.getByLabel('括弧・引用符を自動で閉じる', { exact: true })).toBeChecked();
});

test('task page columns can be resized by dragging or with the keyboard, and stay resized', async ({ page }) => {
  await login(page, 's001');
  await openPracticeSet(page);
  await page.getByRole('link', { name: /和を求める（演習）/ }).click();
  const divider = page.getByRole('separator', { name: '問題文とエディタの境界' });
  await expect(divider).toHaveAttribute('aria-valuenow', '33');

  // Drag the left divider to about 20% of the row.
  const main = await page.locator('main').boundingBox();
  const box = await divider.boundingBox();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(main!.x + main!.width * 0.2, box!.y + box!.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(divider).toHaveAttribute('aria-valuenow', /^(19|20|21)$/);

  // Keyboard: → widens the left column by 2%; Home resets.
  await divider.focus();
  const before = Number(await divider.getAttribute('aria-valuenow'));
  await page.keyboard.press('ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuenow', String(before + 2));

  // Persisted per browser.
  await page.reload();
  await expect(page.getByRole('separator', { name: '問題文とエディタの境界' })).toHaveAttribute(
    'aria-valuenow',
    String(before + 2),
  );
  await page.getByRole('separator', { name: '問題文とエディタの境界' }).focus();
  await page.keyboard.press('Home');
  await expect(page.getByRole('separator', { name: '問題文とエディタの境界' })).toHaveAttribute('aria-valuenow', '33');
});

test('task page side columns can be hidden, the editor fills the height, and a run reopens the results', async ({ page }) => {
  await login(page, 's001');
  await openPracticeSet(page);
  await page.getByRole('link', { name: /和を求める（演習）/ }).click();
  await page.waitForFunction(() => (window as any).monaco?.editor.getEditors().length > 0);

  // The editor reaches the bottom of the viewport (no empty band under it).
  const viewport = page.viewportSize()!;
  const editor = page.getByRole('region', { name: /コードエディタ/ });
  await expect.poll(async () => {
    const box = await editor.boundingBox();
    return viewport.height - (box!.y + box!.height);
  }).toBeLessThan(40);

  const statementToggle = page.getByRole('button', { name: '問題文の列を表示' });
  const resultsToggle = page.getByRole('button', { name: '実行結果の列を表示' });
  await expect(statementToggle).toHaveAttribute('aria-pressed', 'true');
  const narrow = (await editor.boundingBox())!.width;

  await statementToggle.click();
  await resultsToggle.click();
  await expect(statementToggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('heading', { name: '問題文' })).toBeHidden();
  await expect(page.getByRole('separator')).toHaveCount(0);
  await expect.poll(async () => (await editor.boundingBox())!.width).toBeGreaterThan(narrow * 2);

  // Kept per browser.
  await page.reload();
  await expect(page.getByRole('button', { name: '問題文の列を表示' })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('button', { name: '▶ 実行', exact: true })).toBeHidden();

  // Ctrl+Enter runs and brings the results column back.
  await setEditorCode(page, 'const [a, b] = readline().split(" ").map(Number);\nprint(a + b);');
  await page.locator('.monaco-editor textarea').first().focus();
  await page.keyboard.press('Control+Enter');
  await expect(page.getByRole('button', { name: '実行結果の列を表示' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('全テストケース正解（AC）')).toBeVisible({ timeout: 30_000 });

  await page.getByRole('button', { name: '問題文の列を表示' }).click();
  await expect(page.getByRole('heading', { name: '問題文' })).toBeVisible();
});

test('a Python task runs in the browser through Pyodide', async ({ page }) => {
  test.setTimeout(180_000); // first Pyodide download
  // Simulate a slow network so the page-open prewarm is still loading Pyodide
  // when 実行 is pressed — the race that used to hand the prewarm's reply to
  // the run (false WA with empty output; see pyRunner.ts call()).
  await page.route('**/pyodide/**', async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  await login(page, 's001');
  await openPracticeSet(page);
  await page.getByRole('link', { name: /和を求める（Python）/ }).click();
  await expect(page.getByRole('heading', { name: /演習 2: 和を求める（Python）/ })).toBeVisible();
  await setEditorCode(page, 'a, b = map(int, input().split())\nprint(a + b)\n');
  await page.getByRole('button', { name: '▶ 実行', exact: true }).click();
  await expect(page.getByText('全テストケース正解（AC）')).toBeVisible({ timeout: 150_000 });

  // Exhausting Pyodide's memory is reported as MLE (not a generic runtime error).
  await setEditorCode(page, 'x = [0] * (10 ** 9)\nprint(len(x))\n');
  await page.getByRole('button', { name: '▶ 実行', exact: true }).click();
  await expect(page.getByText('メモリ超過（MLE）').first()).toBeVisible({ timeout: 60_000 });
});

test('the dashboard prepares only the runtimes the student’s exams and practice sets use', async ({ page }) => {
  // The seeded exams are JS and the practice set JS + Python: Pyodide is
  // prepared, the ~106MB clang must never be requested.
  const webcRequests: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('.webc')) webcRequests.push(r.url());
  });
  await login(page, 's001');
  const card = page.getByRole('heading', { name: '実行環境の準備状況' }).locator('..');
  await expect(card).toContainText('Python（~10MB）');
  await expect(card).not.toContainText('C（コンパイラ');
  // Once the prewarm has finished the card goes away, and nothing asked for
  // clang either.
  await expect(page.getByRole('heading', { name: '実行環境の準備状況' })).toHaveCount(0, { timeout: 60_000 });
  expect(webcRequests).toEqual([]);
});

test('the admin menu’s grading self-test runs every language through the judge', async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, 'teacher01');
  await expect(page.getByRole('heading', { name: '教員ダッシュボード' })).toBeVisible();
  await page.goto('/teacher/admin');
  await page.getByRole('button', { name: '自己診断を実行' }).click();
  await expect(page.getByText('すべての言語で正常に採点できました')).toBeVisible({ timeout: 90_000 });
  const report = page.getByRole('status').filter({ hasText: 'すべての言語で正常に採点できました' });
  for (const label of ['C言語', 'Java', 'JavaScript', 'TypeScript', 'Python']) {
    await expect(report).toContainText(`${label}AC`);
  }
});

// Opt-in (E2E_WITH_C=1): the first C compile downloads the ~106MB clang
// toolchain from the Wasmer registry, too heavy for every CI run. Covers the
// @wasmer/sdk path end to end, including under the enforced CSP.
test('C: clang compiles and runs in the browser (opt-in: E2E_WITH_C=1)', async ({ page }) => {
  test.skip(!process.env.E2E_WITH_C, 'set E2E_WITH_C=1 to download clang (~106MB)');
  test.setTimeout(600_000);
  await login(page, 'teacher01');
  await expect(page.getByRole('heading', { name: '教員ダッシュボード' })).toBeVisible();
  await page.goto('/teacher/sandbox');
  await page.getByRole('button', { name: '▶ コンパイル＆実行' }).click();
  await expect(page.getByText('実行成功')).toBeVisible({ timeout: 540_000 });
  await expect(page.locator('pre', { hasText: '15' })).toBeVisible();

  // Linear memory is capped at 256MB: a 512MB malloc fails instead of
  // growing the tab's memory (compileC's --max-memory).
  await setEditorCode(
    page,
    '#include <stdio.h>\n#include <stdlib.h>\nint main(void) { char *p = malloc(512u * 1024 * 1024); if (!p) { puts("NULL"); return 3; } p[0] = 1; puts("allocated"); return 0; }\n',
  );
  await page.getByRole('button', { name: '▶ コンパイル＆実行' }).click();
  await expect(page.getByText('実行時エラー（終了コード: 3）')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('pre', { hasText: 'NULL' })).toBeVisible();

  // A trap is the program's runtime error, with what it printed before it.
  await setEditorCode(
    page,
    '#include <stdio.h>\nint main(void) { volatile int z = 0; puts("before"); fflush(stdout); printf("%d\\n", 1 / z); return 0; }\n',
  );
  await page.getByRole('button', { name: '▶ コンパイル＆実行' }).click();
  await expect(page.getByText('0 で割り算（または余りの計算）をしています。')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('pre', { hasText: 'before' })).toBeVisible();

  // A failed assert is a runtime error, as on the judge.
  await setEditorCode(page, '#include <assert.h>\nint main(void) { assert(1 == 2); return 0; }\n');
  await page.getByRole('button', { name: '▶ コンパイル＆実行' }).click();
  await expect(page.getByText('実行時エラー（終了コード: 134）')).toBeVisible({ timeout: 60_000 });
});

test('C: a runaway program times out and the next run still works (opt-in: E2E_WITH_C=1)', async ({ page }) => {
  test.skip(!process.env.E2E_WITH_C, 'set E2E_WITH_C=1 to download clang (~106MB)');
  test.setTimeout(600_000);
  await login(page, 'teacher01');
  await expect(page.getByRole('heading', { name: '教員ダッシュボード' })).toBeVisible();
  await page.goto('/teacher/sandbox');
  const run = page.getByRole('button', { name: '▶ コンパイル＆実行' });

  await setEditorCode(page, 'int main(void) { for (;;) {} return 0; }\n');
  await run.click();
  // 10s limit: the dedicated run worker is terminated (runCompiledC).
  await expect(page.getByText('実行時間が制限（10秒）を超えました。')).toBeVisible({ timeout: 540_000 });
  const cRunWorkers = () => page.workers().filter((w) => w.url().includes('cRun.worker')).length;
  await expect.poll(cRunWorkers).toBe(0);

  await setEditorCode(
    page,
    '#include <stdio.h>\nint main(void) { int a, b; scanf("%d %d", &a, &b); printf("%d\\n", a * b); return 0; }\n',
  );
  await run.click();
  await expect(page.getByText('実行成功')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('pre', { hasText: '50' })).toBeVisible();
  await expect.poll(cRunWorkers).toBe(1);
});
