import { expect, test } from './test';
import { apiLogin, apiLoginTeacher, setEditorCode, waitForEditor } from './helpers';

// A task with files: the teacher gives an input file and names the one the
// program must write, takes its content from the solution, and a student
// solves it — 実行 in the browser, 提出 (Java: on the judge).

const PROGRAMS = {
  C: (extra: number) => `#include <stdio.h>
int main(void) {
    FILE *in = fopen("data/in.txt", "r");
    FILE *out = fopen("out.txt", "w");
    int n, sum = ${extra};
    while (fscanf(in, "%d", &n) == 1) sum += n;
    fprintf(out, "合計 %d\\n", sum);
    return 0;
}
`,
  // Writes the sum plus `extra`.
  JAVA: (extra: number) => `import java.nio.file.*;
void main() throws Exception {
    int sum = ${extra};
    for (String line : Files.readAllLines(Path.of("data/in.txt"))) sum += Integer.parseInt(line);
    Files.writeString(Path.of("out.txt"), "合計 " + sum + "\\n");
}
`,
  JS: (extra: number) => `let sum = ${extra};
for (const line of fs.readFileSync("data/in.txt", "utf8").trim().split("\\n")) sum += Number(line);
fs.writeFileSync("out.txt", "合計 " + sum + "\\n");
`,
  TS: (extra: number) => `const lines: string[] = fs.readFileSync("data/in.txt", "utf8").trim().split("\\n");
const sum: number = lines.reduce((s: number, line: string) => s + Number(line), ${extra});
fs.writeFileSync("out.txt", \`合計 \${sum}\\n\`);
`,
  PYTHON: (extra: number) => `with open("data/in.txt") as f:
    total = ${extra} + sum(int(line) for line in f)
with open("out.txt", "w") as f:
    print("合計", total, file=f)
`,
};

for (const language of ['C', 'JAVA', 'JS', 'TS', 'PYTHON'] as const) {
  const SOLUTION = PROGRAMS[language](0);

  test(`a ${language} task that reads and writes files, from authoring to a submission`, async ({ page, browser, baseURL }) => {
    test.skip(language === 'C' && !process.env.E2E_WITH_C, 'set E2E_WITH_C=1 to download clang (~106MB)');
    test.setTimeout(180_000);
    await apiLoginTeacher(page.request);
    const post = async (url: string, data: unknown) => (await page.request.post(url, { data })).json();
    const { exam } = await post('/api/exams', { title: 'E2E ファイルの問題', mode: 'PRACTICE', defaultLanguage: language });
    const { task } = await post(`/api/exams/${exam.id}/tasks`, { title: '合計', points: 10, statementMarkdown: '合計を out.txt に書く' });
    await page.request.put(`/api/tasks/${task.id}/solutions/${language}`, { data: { code: SOLUTION } });

    await page.goto(`/teacher/exams/${exam.id}/tasks/${task.id}`);
    await waitForEditor(page);
    for (const [n, content] of [[1, '1\n2\n'], [2, '30\n4\n']] as const) {
      await page.getByRole('button', { name: '+ テストケースを追加' }).click();
      const row = page.locator('[data-case-row]').nth(n - 1);
      await row.getByRole('button', { name: '+ 入力ファイルを追加' }).click();
      await row.getByLabel('入力ファイル 1 のファイル名').fill('../in.txt');
      await expect(row.getByText(/は使えません/)).toBeVisible();
      await row.getByLabel('入力ファイル 1 のファイル名').fill('data/in.txt');
      await row.getByLabel('入力ファイル 1 の内容').fill(content);
      await row.getByRole('button', { name: '+ 期待するファイルを追加' }).click();
      await row.getByLabel('期待するファイル 1 のファイル名').fill('out.txt');
      if (n === 1) await row.getByLabel('サンプルとして生徒に表示する').check();
    }
    await page.screenshot({ path: test.info().outputPath('editor.png'), fullPage: true });
    await page.getByRole('button', { name: '解答例でテストケースを検証' }).click();
    await expect(page.getByText('2 件が期待される出力と一致していません')).toBeVisible();
    if (language === 'JAVA') await expect(page.getByText('✓ 生徒の「実行」（ブラウザ内の簡易実行）でも同じ結果になりました。')).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('check.png'), fullPage: true });
    await page.getByRole('button', { name: '期待値が空のケースのみ反映（2件）' }).click();
    await expect(page.getByLabel('期待するファイル 1 の内容').first()).toHaveValue('合計 3\n');
    await expect(page.getByLabel('期待するファイル 1 の内容').nth(1)).toHaveValue('合計 34\n');
    await expect(page.getByText(/未保存の変更があります/)).toHaveCount(0);
    await page.request.patch(`/api/exams/${exam.id}`, { data: { status: 'PUBLISHED' } });

    const context = await browser.newContext({ baseURL });
    const student = await context.newPage();
    await apiLogin(student.request, `files-${language}`);
    await student.goto(`/student/practice/exams/${exam.id}/tasks/${task.id}`);
    await expect(student.getByText('入力ファイル data/in.txt').first()).toBeVisible();
    await expect(student.getByText('期待するファイル out.txt')).toBeVisible();
    const run = () => student.getByRole('button', { name: /^▶ 実行/ }).first().click();

    await setEditorCode(student, PROGRAMS[language](1));
    await run();
    await expect(student.getByText('テストケース 0 / 2 件 通過')).toBeVisible();
    await expect(student.getByText('ファイル out.txt の内容が違います')).toBeVisible();
    await expect(student.getByText('ヒント: ファイル「out.txt」の内容が違います。')).toBeVisible();
    await expect(student.getByText('合計 34')).toHaveCount(0);
    await student.screenshot({ path: test.info().outputPath('student.png'), fullPage: true });

    await setEditorCode(student, SOLUTION);
    await run();
    await expect(student.getByText('テストケース 2 / 2 件 通過')).toBeVisible();

    // 自由入力で実行: with another content of the sample's file.
    await student.getByText('自由入力で実行', { exact: false }).first().click();
    await student.getByLabel(/^入力ファイル data\/in\.txt/).fill('100\n');
    await student.getByRole('button', { name: '▶ この入力で実行' }).click();
    await expect(student.locator('details', { hasText: 'out.txt' }).locator('pre', { hasText: '合計 100' })).toBeVisible();

    await student.getByRole('button', { name: /^提出する/ }).first().click();
    await expect(student.getByText(/正解です/).first()).toBeVisible();
    await context.close();
    await page.request.delete(`/api/exams/${exam.id}`);
  });
}

for (const language of ['C', 'JAVA', 'JS', 'TS', 'PYTHON'] as const) {
  // 一括検証 runs the solutions in the browser (Java: on the judge, then in the
  // browser too) and warns when an untouched starter gets points.
  test(`the ${language} file samples (作問サポート) pass in the browser`, async ({ page }) => {
    test.skip(language === 'C' && !process.env.E2E_WITH_C, 'set E2E_WITH_C=1 to download clang (~106MB)');
    test.setTimeout(240_000);
    await apiLoginTeacher(page.request);
    for (const mode of ['EXAM', 'PRACTICE']) {
      await page.goto('/teacher');
      await page.getByRole('button', { name: '+ 新規作成' }).first().click();
      await page.getByRole('menuitem', { name: /サンプルから作成/ }).click();
      const form = page.getByRole('form', { name: 'サンプルから作成' });
      await form.getByLabel('種類').selectOption(mode);
      await form.getByLabel('内容').selectOption('FILES');
      await form.getByLabel('解答言語').selectOption(language);
      await page.screenshot({ path: test.info().outputPath(`form-${mode}.png`) });
      await form.getByRole('button', { name: 'サンプルを作成する' }).click();
      await expect(page.getByRole('heading', { name: /ファイルの読み書き（/ })).toBeVisible();

      await page.getByRole('button', { name: '試験のその他の操作' }).click();
      await page.getByRole('menuitem', { name: '全問題の解答例を一括検証' }).click();
      await expect(page.getByText(/AC: 5 問/)).toBeVisible({ timeout: 100_000 });
      const panel = page.locator('.card', { hasText: '全問題の解答例検証結果' });
      await expect(panel.locator('li')).toHaveCount(5);
      await expect(panel.locator('.callout--warning')).toHaveCount(0);
      await page.screenshot({ path: test.info().outputPath(`verified-${mode}.png`), fullPage: true });
      await page.request.delete(`/api/exams/${new URL(page.url()).pathname.split('/').pop()}`);
    }
  });
}
