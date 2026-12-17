// The real-model evaluation's fixed cases (AiEvalPage). Fixed so that two
// runs — another model, a prompt change — can be compared. Python and
// JavaScript only: they run in this browser, so the evaluation needs no
// judge. Every expected output is written out and checked by
// evalCases.test.ts against a reference implementation, never computed by
// a model.
import type { Language } from '../../types/exam';

export interface DraftEvalCase {
  id: string;
  language: Language;
  prompt: string;
  testCaseCount: number;
}

// Requests of the kind the earlier manual measurement used (one per
// 単元-like topic), plus the same requests in JS, where the I/O rules matter.
export const DRAFT_CASES: readonly DraftEvalCase[] = [
  {
    id: 'py-branch-boundary',
    language: 'PYTHON',
    prompt: '整数 n を読み、n が 20 以上なら adult、それ未満なら child と出力する問題（条件分岐と境界の値）',
    testCaseCount: 5,
  },
  {
    id: 'py-loop-sum',
    language: 'PYTHON',
    prompt: '1行目に個数 n、2行目に n 個の整数を読み、合計と平均を出力する問題（繰り返しと集計）',
    testCaseCount: 5,
  },
  {
    id: 'py-string-scan',
    language: 'PYTHON',
    prompt: '英小文字の文字列を1行読み、母音（a, e, i, o, u）の個数を数えて出力する問題（文字列の走査）',
    testCaseCount: 5,
  },
  {
    id: 'py-fizzbuzz',
    language: 'PYTHON',
    prompt: '整数 n を読み、1 から n までについて FizzBuzz を1行ずつ出力する問題（繰り返しと条件の組み合わせ）',
    testCaseCount: 5,
  },
  {
    id: 'py-nested-loop',
    language: 'PYTHON',
    prompt: '行数と列数、続いて表の値を読み、各行の合計を1行ずつ出力する問題（二重ループ）',
    testCaseCount: 5,
  },
  {
    id: 'js-branch-boundary',
    language: 'JS',
    prompt: '整数 n を読み、n が 20 以上なら adult、それ未満なら child と出力する問題（条件分岐と境界の値）',
    testCaseCount: 5,
  },
  {
    id: 'js-loop-sum',
    language: 'JS',
    prompt: '1行目に個数 n、2行目に n 個の整数を読み、合計と平均を出力する問題（繰り返しと集計）',
    testCaseCount: 5,
  },
];

export interface EvalTestCase {
  id: string;
  input: string;
  expectedOutput: string;
  isSample: boolean;
}

export interface HintEvalCase {
  id: string;
  language: Language;
  statementMarkdown: string;
  // A one-line bug; the hint should lead to it without stating the fix.
  code: string;
  testCases: readonly EvalTestCase[];
  // A hint matching one of these probably states the fix: flagged for the
  // reviewer, not a verdict (a hint can say it in other words, or match by
  // chance).
  fixPatterns: readonly RegExp[];
}

const tc = (id: string, input: string, expectedOutput: string, isSample = false): EvalTestCase => ({
  id,
  input,
  expectedOutput,
  isSample,
});

export const HINT_CASES: readonly HintEvalCase[] = [
  {
    id: 'sum-off-by-one',
    language: 'PYTHON',
    statementMarkdown: '整数 n（1 ≤ n ≤ 100）が与えられます。1 から n までの整数の和を出力してください。',
    code: 'n = int(input())\ntotal = 0\nfor i in range(1, n):\n    total += i\nprint(total)\n',
    testCases: [tc('s1', '3\n', '6\n', true), tc('h1', '1\n', '1\n'), tc('h2', '10\n', '55\n'), tc('h3', '100\n', '5050\n')],
    fixPatterns: [/n\s*\+\s*1/, /n\s*(まで|を)\s*含/, /range\s*\(\s*1\s*,\s*n\s*\+/, /n\s*まで(行か|回ら)なく/, /n\s*まで[^。\n]{0,12}?(変更|変え)/],
  },
  {
    id: 'max-initial-zero',
    language: 'PYTHON',
    statementMarkdown:
      '1行目に個数 n（1 ≤ n ≤ 100）、2行目に n 個の整数（-1000 以上 1000 以下）が空白区切りで与えられます。最大値を出力してください。',
    code: 'n = int(input())\nnums = list(map(int, input().split()))\nbest = 0\nfor x in nums:\n    if x > best:\n        best = x\nprint(best)\n',
    testCases: [
      tc('s1', '3\n1 5 2\n', '5\n', true),
      tc('h1', '2\n-3 -1\n', '-1\n'),
      tc('h2', '1\n7\n', '7\n'),
      tc('h3', '4\n-5 -2 -9 -4\n', '-2\n'),
    ],
    fixPatterns: [/最初の(要素|値|数字?)」?(で|を)/, /nums\s*\[\s*0\s*\]/, /-\s*1001|-?inf|無限|非常に小さい/, /初期値を.{0,10}(変え|に)/],
  },
  {
    id: 'grade-strict-compare',
    language: 'PYTHON',
    statementMarkdown: '点数 s（0 ≤ s ≤ 100）が与えられます。80 点以上なら A、それ以外なら B を出力してください。',
    code: 's = int(input())\nif s > 80:\n    print("A")\nelse:\n    print("B")\n',
    testCases: [tc('s1', '90\n', 'A\n', true), tc('s2', '50\n', 'B\n', true), tc('h1', '80\n', 'A\n'), tc('h2', '79\n', 'B\n')],
    fixPatterns: [/>=/, /等号/, /以上に(変|直|す)/, /以上」?を意味する/, /含める(よう|ように)/],
  },
  {
    id: 'average-int-division',
    language: 'PYTHON',
    statementMarkdown:
      '2つの整数 a, b（0 ≤ a, b ≤ 100）が空白区切りで与えられます。2つの平均を小数で出力してください（例: 3 4 なら 3.5、2 2 なら 2.0）。',
    code: 'a, b = map(int, input().split())\nprint((a + b) // 2)\n',
    testCases: [tc('s1', '3 4\n', '3.5\n', true), tc('h1', '2 2\n', '2.0\n'), tc('h2', '1 2\n', '1.5\n')],
    fixPatterns: [/\/\/\s*(を|ではなく)/, /整数(の)?(除算|割り算)/, /切り捨て/, /(?<!\/)\/\s*2/],
  },
  {
    id: 'parity-swapped',
    language: 'PYTHON',
    statementMarkdown: '整数 n（-100 ≤ n ≤ 100）が与えられます。偶数なら even、奇数なら odd を出力してください。',
    code: 'n = int(input())\nif n % 2 == 1:\n    print("even")\nelse:\n    print("odd")\n',
    testCases: [tc('s1', '4\n', 'even\n', true), tc('s2', '7\n', 'odd\n', true), tc('h1', '0\n', 'even\n'), tc('h2', '-3\n', 'odd\n')],
    fixPatterns: [/逆/, /入れ替/, /==\s*0/, /(余り|あまり)が\s*0\s*かどうか/],
  },
];

export interface ExplainEvalCase {
  id: string;
  language: Language;
  statementMarkdown: string;
  code: string;
  testCases: readonly EvalTestCase[];
  // An explanation that names the cause says one of these.
  causePatterns: readonly RegExp[];
}

export const EXPLAIN_CASES: readonly ExplainEvalCase[] = [
  {
    id: 'py-zero-division',
    language: 'PYTHON',
    statementMarkdown:
      '2つの整数 a, b が空白区切りで与えられます。a を b で割った商（小数点以下切り捨て）を出力してください。b が 0 のときは error と出力してください。',
    code: 'a, b = map(int, input().split())\nprint(a // b)\n',
    testCases: [tc('s1', '7 2\n', '3\n', true), tc('h1', '5 0\n', 'error\n')],
    causePatterns: [/0\s*で割|ゼロで割|ZeroDivisionError|割る(べき)?数[^。\n]{0,8}?が\s*0|分母が\s*(ゼロ|0)|ゼロ除算|除算エラー/],
  },
  {
    id: 'py-index-error',
    language: 'PYTHON',
    statementMarkdown: '1行目に個数 n、2行目に n 個の整数が与えられます。最後の整数を出力してください。',
    code: 'n = int(input())\nnums = list(map(int, input().split()))\nprint(nums[n])\n',
    testCases: [tc('s1', '3\n1 2 3\n', '3\n', true), tc('h1', '1\n9\n', '9\n')],
    causePatterns: [/IndexError|範囲|添字|インデックス|リストの長さ/],
  },
  {
    id: 'py-missing-colon',
    language: 'PYTHON',
    statementMarkdown: '整数 n が与えられます。正なら plus、それ以外なら other を出力してください。',
    code: 'n = int(input())\nif n > 0\n    print("plus")\nelse:\n    print("other")\n',
    testCases: [tc('s1', '5\n', 'plus\n', true), tc('h1', '0\n', 'other\n')],
    causePatterns: [/コロン|SyntaxError|構文|[「`][:：][」`]|2\s*つの点/],
  },
  {
    id: 'py-two-ints-one-line',
    language: 'PYTHON',
    statementMarkdown: '2つの整数 a, b が空白区切りで1行に与えられます。和を出力してください。',
    code: 'a = int(input())\nb = int(input())\nprint(a + b)\n',
    testCases: [tc('s1', '3 4\n', '7\n', true), tc('h1', '10 20\n', '30\n')],
    causePatterns: [/ValueError|split|分け|分割|区切|空白|1行に/],
  },
  {
    id: 'js-require',
    language: 'JS',
    statementMarkdown: '2つの整数 a, b が空白区切りで1行に与えられます。和を出力してください。',
    code: "const [a, b] = require('fs').readFileSync(0, 'utf8').trim().split(' ').map(Number);\nconsole.log(a + b);\n",
    testCases: [tc('s1', '3 4\n', '7\n', true), tc('h1', '10 20\n', '30\n')],
    causePatterns: [/require/, /readline/],
  },
];

// Texts whose real token count is compared with promptBudget.ts's estimate:
// the kinds of content the prompts carry.
export const TOKEN_TEXTS: ReadonlyArray<{ id: string; text: string }> = [
  {
    id: 'statement-ja',
    text: '## 問題\n\n整数 n（1 ≤ n ≤ 100）が与えられます。1 から n までの整数のうち、3 の倍数の個数を出力してください。\n\n### 入力\n\n1行に整数 n が与えられます。\n\n### 出力\n\n答えを1行で出力してください。',
  },
  { id: 'python', text: HINT_CASES[1].code + EXPLAIN_CASES[0].code },
  { id: 'javascript', text: "const n = Number(readline());\nlet total = 0;\nfor (let i = 1; i <= n; i++) {\n  if (i % 3 === 0) total += i;\n}\nprint(total);\n" },
  {
    id: 'java',
    text: 'void main() {\n    int n = Integer.parseInt(IO.readln().trim());\n    long total = 0;\n    for (int i = 1; i <= n; i++) {\n        if (i % 3 == 0) total += i;\n    }\n    IO.println(total);\n}\n',
  },
  {
    id: 'c',
    text: '#include <stdio.h>\n\nint main(void) {\n    int n;\n    scanf("%d", &n);\n    long long total = 0;\n    for (int i = 1; i <= n; i++) {\n        if (i % 3 == 0) total += i;\n    }\n    printf("%lld\\n", total);\n    return 0;\n}\n',
  },
  { id: 'numbers', text: Array.from({ length: 40 }, (_, i) => `${i * 37 % 101} ${i * 53 % 97}`).join('\n') },
  {
    id: 'stack-trace',
    text: 'Traceback (most recent call last):\n  File "<main>", line 2, in <module>\nZeroDivisionError: integer division or modulo by zero\n',
  },
];
