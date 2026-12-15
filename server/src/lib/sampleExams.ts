import type { Language } from './dbTypes.ts';
import { LANGUAGE_NAME } from './language.ts';
import { PORTABLE_EXAM_SCHEMA, type PortableExam, type PortableTask } from './taskPortable.ts';
import { JAVA_MEMORY_LIMIT_MB, JAVA_TIME_LIMIT_MS } from '../../../judge/runner/shared/limits.js';

// 作問サポート: ready-made sample exam / practice sets a teacher can create in
// one click (POST /api/exams/samples) and then edit. The content is fixed and
// lives here, in every answer language; the teacher picks the mode and the
// language. Each problem's expected outputs are computed by `solve()` below
// (never hand-typed), and the judge suite runs every reference solution
// against them in all five languages (test/judge/judge.test.ts).

export type SampleMode = 'EXAM' | 'PRACTICE';

interface SampleProblem {
  title: string;
  statementMarkdown: string;
  tags: string[];
  // 学習のねらい of the task (the sample set gets one objective per task).
  objective: { unit: string; description: string };
  // [input, isSample]
  inputs: Array<[string, boolean]>;
  solve: (input: string) => string;
  starter: Record<Language, string>;
  solution: Record<Language, string>;
}

const ints = (s: string) => s.trim().split(/\s+/).map(Number);

const JAVA_HEAD = '// JEP 495: クラス宣言なしの簡易ソースファイル + インスタンス main\n';

const SUM: SampleProblem = {
  title: '2つの整数の和',
  objective: { unit: '入出力', description: '標準入力から複数の整数を読み取り、計算結果を出力できる' },
  tags: ['サンプル', '入出力'],
  statementMarkdown: `## 【問題】
整数 $A, B$ が与えられます。$A + B$ の値を出力してください。

## 【入力形式】
\`\`\`
A B
\`\`\`

## 【出力形式】
$A + B$ の値を1行に出力してください。

## 【制約】
- $-10^4 \\le A, B \\le 10^4$
- 入力はすべて整数
`,
  inputs: [
    ['3 5', true],
    ['-2 7', true],
    ['0 0', false],
    ['-10000 -10000', false],
    ['10000 -1', false],
  ],
  solve: (input) => {
    const [a, b] = ints(input);
    return String(a + b);
  },
  starter: {
    C: `#include <stdio.h>

int main(void) {
    int a, b;
    scanf("%d %d", &a, &b);
    // ここにコードを書く

    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() {
    String[] parts = IO.readln().trim().split("\\\\s+");
    int a = Integer.parseInt(parts[0]);
    int b = Integer.parseInt(parts[1]);
    // ここにコードを書く

}
`,
    JS: `const [a, b] = readline().trim().split(/\\s+/).map(Number);
// ここにコードを書く
`,
    TS: `const [a, b]: number[] = readline().trim().split(/\\s+/).map(Number);
// ここにコードを書く
`,
    PYTHON: `a, b = map(int, input().split())
# ここにコードを書く
`,
  },
  solution: {
    C: `#include <stdio.h>

int main(void) {
    int a, b;
    scanf("%d %d", &a, &b);
    printf("%d\\n", a + b);
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() {
    String[] parts = IO.readln().trim().split("\\\\s+");
    int a = Integer.parseInt(parts[0]);
    int b = Integer.parseInt(parts[1]);
    IO.println(a + b);
}
`,
    JS: `const [a, b] = readline().trim().split(/\\s+/).map(Number);
print(a + b);
`,
    TS: `const [a, b]: number[] = readline().trim().split(/\\s+/).map(Number);
print(a + b);
`,
    PYTHON: `a, b = map(int, input().split())
print(a + b)
`,
  },
};

// The grading self-test (lib/selfTest.ts) runs this problem's reference
// solutions — already proven AC in every language by the judge suite.
export const SELF_TEST_PROBLEM: Pick<SampleProblem, 'inputs' | 'solve' | 'solution'> = SUM;

const EVEN_ODD: SampleProblem = {
  title: '偶数か奇数か',
  objective: { unit: '条件分岐', description: '剰余を使った条件で処理を分岐できる' },
  tags: ['サンプル', '条件分岐'],
  statementMarkdown: `## 【問題】
整数 $N$ が与えられます。$N$ が偶数なら \`Even\`、奇数なら \`Odd\` と出力してください。

## 【入力形式】
\`\`\`
N
\`\`\`

## 【出力形式】
\`Even\` または \`Odd\` を1行に出力してください。

## 【制約】
- $-10^9 \\le N \\le 10^9$
- 入力は整数
`,
  inputs: [
    ['4', true],
    ['7', true],
    ['0', false],
    ['-3', false],
    ['-1000000000', false],
    ['999999999', false],
  ],
  solve: (input) => (ints(input)[0] % 2 === 0 ? 'Even' : 'Odd'),
  starter: {
    C: `#include <stdio.h>

int main(void) {
    int n;
    scanf("%d", &n);
    // ここにコードを書く

    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() {
    int n = Integer.parseInt(IO.readln().trim());
    // ここにコードを書く

}
`,
    JS: `const n = Number(readline().trim());
// ここにコードを書く
`,
    TS: `const n: number = Number(readline().trim());
// ここにコードを書く
`,
    PYTHON: `n = int(input())
# ここにコードを書く
`,
  },
  solution: {
    C: `#include <stdio.h>

int main(void) {
    int n;
    scanf("%d", &n);
    if (n % 2 == 0) {
        printf("Even\\n");
    } else {
        printf("Odd\\n");
    }
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() {
    int n = Integer.parseInt(IO.readln().trim());
    if (n % 2 == 0) {
        IO.println("Even");
    } else {
        IO.println("Odd");
    }
}
`,
    JS: `const n = Number(readline().trim());
print(n % 2 === 0 ? 'Even' : 'Odd');
`,
    TS: `const n: number = Number(readline().trim());
print(n % 2 === 0 ? 'Even' : 'Odd');
`,
    PYTHON: `n = int(input())
if n % 2 == 0:
    print("Even")
else:
    print("Odd")
`,
  },
};

const MAX_OF_LIST: SampleProblem = {
  title: '最大値',
  objective: { unit: '配列', description: '繰り返しで配列を走査し、最大値を求められる' },
  tags: ['サンプル', '配列', 'ループ'],
  statementMarkdown: `## 【問題】
$N$ 個の整数 $A_1, A_2, \\dots, A_N$ が与えられます。この中の最大値を出力してください。

## 【入力形式】
\`\`\`
N
A_1 A_2 ... A_N
\`\`\`

## 【出力形式】
最大値を1行に出力してください。

## 【制約】
- $1 \\le N \\le 1000$
- $-10^6 \\le A_i \\le 10^6$
- 入力はすべて整数
`,
  inputs: [
    ['5\n3 1 4 1 5', true],
    ['1\n42', false],
    ['3\n-5 -2 -9', false],
    ['4\n7 7 7 7', false],
    ['6\n-1000000 0 1000000 5 -3 999999', false],
  ],
  solve: (input) => {
    const [, ...a] = ints(input);
    return String(Math.max(...a));
  },
  starter: {
    C: `#include <stdio.h>

int main(void) {
    int n;
    scanf("%d", &n);
    int a[1000];
    for (int i = 0; i < n; i++) {
        scanf("%d", &a[i]);
    }
    // ここにコードを書く

    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() {
    int n = Integer.parseInt(IO.readln().trim());
    String[] parts = IO.readln().trim().split("\\\\s+");
    int[] a = new int[n];
    for (int i = 0; i < n; i++) {
        a[i] = Integer.parseInt(parts[i]);
    }
    // ここにコードを書く

}
`,
    JS: `const n = Number(readline().trim());
const a = readline().trim().split(/\\s+/).map(Number);
// ここにコードを書く
`,
    TS: `const n: number = Number(readline().trim());
const a: number[] = readline().trim().split(/\\s+/).map(Number);
// ここにコードを書く
`,
    PYTHON: `n = int(input())
a = list(map(int, input().split()))
# ここにコードを書く
`,
  },
  solution: {
    C: `#include <stdio.h>

int main(void) {
    int n;
    scanf("%d", &n);
    int a[1000];
    for (int i = 0; i < n; i++) {
        scanf("%d", &a[i]);
    }
    int max = a[0];
    for (int i = 1; i < n; i++) {
        if (a[i] > max) {
            max = a[i];
        }
    }
    printf("%d\\n", max);
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() {
    int n = Integer.parseInt(IO.readln().trim());
    String[] parts = IO.readln().trim().split("\\\\s+");
    int max = Integer.parseInt(parts[0]);
    for (int i = 1; i < n; i++) {
        int v = Integer.parseInt(parts[i]);
        if (v > max) {
            max = v;
        }
    }
    IO.println(max);
}
`,
    JS: `const n = Number(readline().trim());
const a = readline().trim().split(/\\s+/).map(Number);
let max = a[0];
for (let i = 1; i < n; i++) {
  if (a[i] > max) max = a[i];
}
print(max);
`,
    TS: `const n: number = Number(readline().trim());
const a: number[] = readline().trim().split(/\\s+/).map(Number);
let max: number = a[0];
for (let i = 1; i < n; i++) {
  if (a[i] > max) max = a[i];
}
print(max);
`,
    PYTHON: `n = int(input())
a = list(map(int, input().split()))
print(max(a))
`,
  },
};

const HELLO: SampleProblem = {
  title: 'Hello, World!',
  objective: { unit: '入出力', description: '決まった文字列を正確に出力できる' },
  tags: ['サンプル', '入出力'],
  statementMarkdown: `## 【問題】
\`Hello, World!\` と1行に出力してください。

## 【入力形式】
入力はありません。

## 【出力形式】
\`\`\`
Hello, World!
\`\`\`
`,
  inputs: [['', true]],
  solve: () => 'Hello, World!',
  starter: {
    C: `#include <stdio.h>

int main(void) {
    // ここにコードを書く

    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() {
    // IO.println(...) で出力する

}
`,
    JS: `// print() で出力する
`,
    TS: `// print() で出力する
`,
    PYTHON: `# print() で出力する
`,
  },
  solution: {
    C: `#include <stdio.h>

int main(void) {
    printf("Hello, World!\\n");
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() {
    IO.println("Hello, World!");
}
`,
    JS: `print('Hello, World!');
`,
    TS: `print('Hello, World!');
`,
    PYTHON: `print("Hello, World!")
`,
  },
};

const SUM_TO_N: SampleProblem = {
  title: '1 から N までの合計',
  objective: { unit: '繰り返し', description: '繰り返しで値を累積できる' },
  tags: ['サンプル', 'ループ'],
  statementMarkdown: `## 【問題】
正の整数 $N$ が与えられます。$1 + 2 + \\dots + N$ の値を出力してください。

## 【入力形式】
\`\`\`
N
\`\`\`

## 【出力形式】
合計値を1行に出力してください。

## 【制約】
- $1 \\le N \\le 10000$
- 入力は整数
`,
  inputs: [
    ['5', true],
    ['10', true],
    ['1', false],
    ['100', false],
    ['10000', false],
  ],
  solve: (input) => {
    const n = ints(input)[0];
    return String((n * (n + 1)) / 2);
  },
  starter: EVEN_ODD.starter,
  solution: {
    C: `#include <stdio.h>

int main(void) {
    int n;
    scanf("%d", &n);
    int sum = 0;
    for (int i = 1; i <= n; i++) {
        sum += i;
    }
    printf("%d\\n", sum);
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() {
    int n = Integer.parseInt(IO.readln().trim());
    int sum = 0;
    for (int i = 1; i <= n; i++) {
        sum += i;
    }
    IO.println(sum);
}
`,
    JS: `const n = Number(readline().trim());
let sum = 0;
for (let i = 1; i <= n; i++) {
  sum += i;
}
print(sum);
`,
    TS: `const n: number = Number(readline().trim());
let sum: number = 0;
for (let i = 1; i <= n; i++) {
  sum += i;
}
print(sum);
`,
    PYTHON: `n = int(input())
total = 0
for i in range(1, n + 1):
    total += i
print(total)
`,
  },
};

const FIZZBUZZ: SampleProblem = {
  title: 'FizzBuzz',
  objective: { unit: '条件分岐', description: '繰り返しの中で、条件の判定順序を意識して分岐できる' },
  tags: ['サンプル', 'ループ', '条件分岐'],
  statementMarkdown: `## 【問題】
正の整数 $N$ が与えられます。$1$ から $N$ までの整数について、1行に1つずつ次の規則で出力してください。

- 3 と 5 の両方で割り切れるときは \`FizzBuzz\`
- 3 で割り切れるときは \`Fizz\`
- 5 で割り切れるときは \`Buzz\`
- それ以外はその数

## 【入力形式】
\`\`\`
N
\`\`\`

## 【出力形式】
$N$ 行出力してください。

## 【制約】
- $1 \\le N \\le 100$
- 入力は整数
`,
  inputs: [
    ['5', true],
    ['15', true],
    ['1', false],
    ['3', false],
    ['100', false],
  ],
  solve: (input) => {
    const n = ints(input)[0];
    const lines: string[] = [];
    for (let i = 1; i <= n; i++) {
      lines.push(i % 15 === 0 ? 'FizzBuzz' : i % 3 === 0 ? 'Fizz' : i % 5 === 0 ? 'Buzz' : String(i));
    }
    return lines.join('\n');
  },
  starter: EVEN_ODD.starter,
  solution: {
    C: `#include <stdio.h>

int main(void) {
    int n;
    scanf("%d", &n);
    for (int i = 1; i <= n; i++) {
        if (i % 15 == 0) {
            printf("FizzBuzz\\n");
        } else if (i % 3 == 0) {
            printf("Fizz\\n");
        } else if (i % 5 == 0) {
            printf("Buzz\\n");
        } else {
            printf("%d\\n", i);
        }
    }
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() {
    int n = Integer.parseInt(IO.readln().trim());
    for (int i = 1; i <= n; i++) {
        if (i % 15 == 0) {
            IO.println("FizzBuzz");
        } else if (i % 3 == 0) {
            IO.println("Fizz");
        } else if (i % 5 == 0) {
            IO.println("Buzz");
        } else {
            IO.println(i);
        }
    }
}
`,
    JS: `const n = Number(readline().trim());
for (let i = 1; i <= n; i++) {
  if (i % 15 === 0) print('FizzBuzz');
  else if (i % 3 === 0) print('Fizz');
  else if (i % 5 === 0) print('Buzz');
  else print(i);
}
`,
    TS: `const n: number = Number(readline().trim());
for (let i = 1; i <= n; i++) {
  if (i % 15 === 0) print('FizzBuzz');
  else if (i % 3 === 0) print('Fizz');
  else if (i % 5 === 0) print('Buzz');
  else print(i);
}
`,
    PYTHON: `n = int(input())
for i in range(1, n + 1):
    if i % 15 == 0:
        print("FizzBuzz")
    elif i % 3 == 0:
        print("Fizz")
    elif i % 5 == 0:
        print("Buzz")
    else:
        print(i)
`,
  },
};

interface SampleSetEntry {
  problem: SampleProblem;
  points: number;
  allowPartialCredit: boolean;
}

interface SampleSet {
  title: string;
  description: string;
  timeLimitMinutes: number | null;
  maxAttempts: number | null;
  aiHint: boolean;
  entries: SampleSetEntry[];
}

const SAMPLE_SETS: Record<SampleMode, SampleSet> = {
  EXAM: {
    title: 'サンプル試験',
    description:
      '作問サポートで作成したサンプル試験です。問題文・テストケース・解答例を自由に編集してからお使いください。',
    timeLimitMinutes: 60,
    maxAttempts: 1,
    aiHint: false,
    entries: [
      { problem: SUM, points: 30, allowPartialCredit: false },
      { problem: EVEN_ODD, points: 30, allowPartialCredit: false },
      { problem: MAX_OF_LIST, points: 40, allowPartialCredit: true },
    ],
  },
  PRACTICE: {
    title: 'サンプル演習',
    description:
      '作問サポートで作成したサンプル演習です。問題文・テストケース・解答例を自由に編集してからお使いください。',
    timeLimitMinutes: null,
    maxAttempts: null,
    aiHint: true,
    entries: [
      { problem: HELLO, points: 10, allowPartialCredit: false },
      { problem: SUM_TO_N, points: 10, allowPartialCredit: false },
      { problem: FIZZBUZZ, points: 10, allowPartialCredit: false },
    ],
  },
};

function toTask(
  entry: SampleSetEntry,
  language: Language,
  aiHint: boolean,
  objectiveIndex: number,
): PortableTask {
  const { problem } = entry;
  return {
    title: problem.title,
    statementMarkdown: problem.statementMarkdown,
    language,
    starterCode: problem.starter[language],
    points: entry.points,
    comparisonMode: 'EXACT',
    floatTolerance: 1e-6,
    allowPartialCredit: entry.allowPartialCredit,
    tags: problem.tags,
    aiHintEnabled: aiHint,
    aiHintMaxStage: 2,
    objectiveIndex,
    testCases: problem.inputs.map(([raw, isSample], order) => {
      // Every non-empty input ends with a newline: on the judge's JDK,
      // IO.readln() returns null for a last line without one.
      const input = raw === '' ? '' : `${raw}\n`;
      return {
        input,
        expectedOutput: problem.solve(input),
        isSample,
        order,
        timeLimitMs: JAVA_TIME_LIMIT_MS.default,
        memoryLimitMb: JAVA_MEMORY_LIMIT_MB.default,
      };
    }),
    solutions: [{ language, code: problem.solution[language] }],
  };
}

// Builds the sample set as a `wasm-exam/v1` document, so it is created through
// the same path as an exam import (always DRAFT, private tasks, no schedule).
export function buildSampleExam(mode: SampleMode, language: Language): PortableExam {
  const set = SAMPLE_SETS[mode];
  return {
    format: PORTABLE_EXAM_SCHEMA,
    exam: {
      title: `${set.title}（${LANGUAGE_NAME[language]}）`,
      description: set.description,
      mode,
      timeLimitMinutes: set.timeLimitMinutes,
      maxAttempts: set.maxAttempts,
      defaultLanguage: language,
    },
    objectives: set.entries.map((e) => e.problem.objective),
    tasks: set.entries.map((e, i) => toTask(e, language, set.aiHint, i)),
  };
}
