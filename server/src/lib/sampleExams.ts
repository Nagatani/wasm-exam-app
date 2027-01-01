import type { Language } from './dbTypes.ts';
import { LANGUAGE_NAME } from './language.ts';
import type { ExamToCreate } from './examCopy.ts';
import type { PortableTask } from './taskPortable.ts';
import { HttpError } from './http.ts';
import {
  APPEND_LOG,
  FILE_SUM,
  HELLO_FILE,
  LINE_NUMBERS,
  MERGE_FILES,
  PASSED_LIST,
  SALES_REPORT,
  SQUARE_TABLE,
  UPDATE_STOCK,
  VISIT_COUNTER,
  type FileProblem,
} from './sampleFileProblems.ts';
import { FILE_LANGUAGES, FILE_LANGUAGES_LABEL } from '../../../shared/taskFiles.js';
import { JAVA_MEMORY_LIMIT_MB, JAVA_TIME_LIMIT_MS } from '../../../judge/runner/shared/limits.js';

// 作問サポート: ready-made sample exam / practice sets a teacher can create in
// one click (POST /api/exams/samples) and then edit. The content is fixed and
// lives here (the file problems in sampleFileProblems.ts), in every answer
// language; the teacher picks the mode, the content and the language. Each
// problem's expected outputs are computed by its `solve()` (never hand-typed),
// and the judge suite runs every reference solution against them in every
// language it has (test/judge/judge.test.ts).

export type SampleMode = 'EXAM' | 'PRACTICE';
// FILES: reading and writing files, FILE_LANGUAGES only.
export type SampleContent = 'BASIC' | 'FILES';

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

const JAVA_HEAD = '// Java 25（JEP 512）: クラス宣言なしのコンパクトソースファイル + インスタンス main\n';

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

// ---------------------------------------------------------------------------
// Starters shared by several problems (input reading only).

const STRING_STARTER: Record<Language, string> = {
  C: `#include <stdio.h>
#include <string.h>

int main(void) {
    char s[101];
    scanf("%100s", s);
    // ここにコードを書く

    return 0;
}
`,
  JAVA: `${JAVA_HEAD}void main() {
    String s = IO.readln().trim();
    // ここにコードを書く

}
`,
  JS: `const s = readline().trim();
// ここにコードを書く
`,
  TS: `const s: string = readline().trim();
// ここにコードを書く
`,
  PYTHON: `s = input().strip()
# ここにコードを書く
`,
};

// Reads "N" then "v_1 ... v_N" into an array named `v`.
function listStarter(v: string): Record<Language, string> {
  return {
    C: `#include <stdio.h>

int main(void) {
    int n;
    scanf("%d", &n);
    int ${v}[1000];
    for (int i = 0; i < n; i++) {
        scanf("%d", &${v}[i]);
    }
    // ここにコードを書く

    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() {
    int n = Integer.parseInt(IO.readln().trim());
    String[] parts = IO.readln().trim().split("\\\\s+");
    int[] ${v} = new int[n];
    for (int i = 0; i < n; i++) {
        ${v}[i] = Integer.parseInt(parts[i]);
    }
    // ここにコードを書く

}
`,
    JS: `const n = Number(readline().trim());
const ${v} = readline().trim().split(/\\s+/).map(Number);
// ここにコードを書く
`,
    TS: `const n: number = Number(readline().trim());
const ${v}: number[] = readline().trim().split(/\\s+/).map(Number);
// ここにコードを書く
`,
    PYTHON: `n = int(input())
${v} = list(map(int, input().split()))
# ここにコードを書く
`,
  };
}

// Reads one line of space-separated integers into the named variables.
function intsStarter(names: string[]): Record<Language, string> {
  const cScanf = `scanf("${names.map(() => '%d').join(' ')}", ${names.map((n) => `&${n}`).join(', ')});`;
  const javaParse = names.map((n, i) => `    int ${n} = Integer.parseInt(parts[${i}]);`).join('\n');
  return {
    C: `#include <stdio.h>

int main(void) {
    int ${names.join(', ')};
    ${cScanf}
    // ここにコードを書く

    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() {
    String[] parts = IO.readln().trim().split("\\\\s+");
${javaParse}
    // ここにコードを書く

}
`,
    JS: `const [${names.join(', ')}] = readline().trim().split(/\\s+/).map(Number);
// ここにコードを書く
`,
    TS: `const [${names.join(', ')}]: number[] = readline().trim().split(/\\s+/).map(Number);
// ここにコードを書く
`,
    PYTHON: `${names.join(', ')} = map(int, input().split())
# ここにコードを書く
`,
  };
}

// ---------------------------------------------------------------------------
// Exam problems (short and easy: one idea each).

const QUOTIENT_REMAINDER: SampleProblem = {
  title: '商と余り',
  objective: { unit: '変数と演算', description: '整数の割り算で商と余りを求められる' },
  tags: ['サンプル', '演算'],
  statementMarkdown: `## 【問題】
正の整数 $A, B$ が与えられます。$A$ を $B$ で割ったときの商と余りを出力してください。

## 【入力形式】
\`\`\`
A B
\`\`\`

## 【出力形式】
商と余りをこの順に空白区切りで1行に出力してください。

## 【制約】
- $1 \\le A \\le 10^4$
- $1 \\le B \\le 100$
- 入力はすべて整数
`,
  inputs: [
    ['17 5', true],
    ['20 4', true],
    ['1 1', false],
    ['3 7', false],
    ['10000 100', false],
    ['9999 37', false],
  ],
  solve: (input) => {
    const [a, b] = ints(input);
    return `${Math.floor(a / b)} ${a % b}`;
  },
  starter: SUM.starter,
  solution: {
    C: `#include <stdio.h>

int main(void) {
    int a, b;
    scanf("%d %d", &a, &b);
    printf("%d %d\\n", a / b, a % b);
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() {
    String[] parts = IO.readln().trim().split("\\\\s+");
    int a = Integer.parseInt(parts[0]);
    int b = Integer.parseInt(parts[1]);
    IO.println((a / b) + " " + (a % b));
}
`,
    JS: `const [a, b] = readline().trim().split(/\\s+/).map(Number);
print(Math.floor(a / b) + ' ' + (a % b));
`,
    TS: `const [a, b]: number[] = readline().trim().split(/\\s+/).map(Number);
print(Math.floor(a / b) + ' ' + (a % b));
`,
    PYTHON: `a, b = map(int, input().split())
print(a // b, a % b)
`,
  },
};

const ADMISSION_FEE: SampleProblem = {
  title: '入場料金',
  objective: { unit: '条件分岐', description: '境界の値（等号を含むかどうか）を意識して条件を書ける' },
  tags: ['サンプル', '条件分岐'],
  statementMarkdown: `## 【問題】
ある博物館の入場料金は、年齢によって次のように決まっています。

| 年齢 | 料金 |
| --- | --- |
| 0 歳以上 5 歳以下 | 0 円 |
| 6 歳以上 12 歳以下 | 400 円 |
| 13 歳以上 64 歳以下 | 1000 円 |
| 65 歳以上 | 700 円 |

年齢 $N$ が与えられます。入場料金（円）を出力してください。

## 【入力形式】
\`\`\`
N
\`\`\`

## 【出力形式】
料金を表す整数を1行に出力してください（「円」は付けません）。

## 【制約】
- $0 \\le N \\le 120$
- 入力は整数
`,
  inputs: [
    ['8', true],
    ['30', true],
    ['0', false],
    ['5', false],
    ['6', false],
    ['12', false],
    ['13', false],
    ['64', false],
    ['65', false],
    ['120', false],
  ],
  solve: (input) => {
    const n = ints(input)[0];
    return String(n <= 5 ? 0 : n <= 12 ? 400 : n <= 64 ? 1000 : 700);
  },
  starter: EVEN_ODD.starter,
  solution: {
    C: `#include <stdio.h>

int main(void) {
    int n;
    scanf("%d", &n);
    int fee;
    if (n <= 5) {
        fee = 0;
    } else if (n <= 12) {
        fee = 400;
    } else if (n <= 64) {
        fee = 1000;
    } else {
        fee = 700;
    }
    printf("%d\\n", fee);
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() {
    int n = Integer.parseInt(IO.readln().trim());
    int fee;
    if (n <= 5) {
        fee = 0;
    } else if (n <= 12) {
        fee = 400;
    } else if (n <= 64) {
        fee = 1000;
    } else {
        fee = 700;
    }
    IO.println(fee);
}
`,
    JS: `const n = Number(readline().trim());
let fee;
if (n <= 5) fee = 0;
else if (n <= 12) fee = 400;
else if (n <= 64) fee = 1000;
else fee = 700;
print(fee);
`,
    TS: `const n: number = Number(readline().trim());
let fee: number;
if (n <= 5) fee = 0;
else if (n <= 12) fee = 400;
else if (n <= 64) fee = 1000;
else fee = 700;
print(fee);
`,
    PYTHON: `n = int(input())
if n <= 5:
    fee = 0
elif n <= 12:
    fee = 400
elif n <= 64:
    fee = 1000
else:
    fee = 700
print(fee)
`,
  },
};

const STAR_TRIANGLE: SampleProblem = {
  title: '星の三角形',
  objective: { unit: '二重ループ', description: '繰り返しの回数を外側の変数に合わせて変えられる' },
  tags: ['サンプル', 'ループ'],
  statementMarkdown: `## 【問題】
正の整数 $N$ が与えられます。$i$ 行目に \`*\` を $i$ 個並べた $N$ 行の三角形を出力してください。

例えば $N = 3$ のときは次のようになります。

\`\`\`
*
**
***
\`\`\`

## 【入力形式】
\`\`\`
N
\`\`\`

## 【出力形式】
$N$ 行出力してください。各行の \`*\` の間に空白は入れません。

## 【制約】
- $1 \\le N \\le 20$
- 入力は整数
`,
  inputs: [
    ['3', true],
    ['1', true],
    ['5', false],
    ['10', false],
    ['20', false],
  ],
  solve: (input) => {
    const n = ints(input)[0];
    return Array.from({ length: n }, (_, i) => '*'.repeat(i + 1)).join('\n');
  },
  starter: EVEN_ODD.starter,
  solution: {
    C: `#include <stdio.h>

int main(void) {
    int n;
    scanf("%d", &n);
    for (int i = 1; i <= n; i++) {
        for (int j = 0; j < i; j++) {
            putchar('*');
        }
        putchar('\\n');
    }
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() {
    int n = Integer.parseInt(IO.readln().trim());
    for (int i = 1; i <= n; i++) {
        StringBuilder line = new StringBuilder();
        for (int j = 0; j < i; j++) {
            line.append('*');
        }
        IO.println(line);
    }
}
`,
    JS: `const n = Number(readline().trim());
for (let i = 1; i <= n; i++) {
  let line = '';
  for (let j = 0; j < i; j++) {
    line += '*';
  }
  print(line);
}
`,
    TS: `const n: number = Number(readline().trim());
for (let i = 1; i <= n; i++) {
  let line: string = '';
  for (let j = 0; j < i; j++) {
    line += '*';
  }
  print(line);
}
`,
    PYTHON: `n = int(input())
for i in range(1, n + 1):
    print("*" * i)
`,
  },
};

const REVERSE_STRING: SampleProblem = {
  title: '文字列の反転',
  objective: { unit: '文字列', description: '文字列を1文字ずつ扱い、並べ替えて出力できる' },
  tags: ['サンプル', '文字列'],
  statementMarkdown: `## 【問題】
英小文字からなる文字列 $S$ が与えられます。$S$ を後ろから順に読んだ文字列を出力してください。

## 【入力形式】
\`\`\`
S
\`\`\`

## 【出力形式】
反転した文字列を1行に出力してください。

## 【制約】
- $S$ は英小文字（\`a\`〜\`z\`）のみからなる
- $1 \\le |S| \\le 100$（$|S|$ は $S$ の長さ）
`,
  inputs: [
    ['hello', true],
    ['abc', true],
    ['a', false],
    ['level', false],
    ['programming', false],
    ['abcdefghijklmnopqrstuvwxyz', false],
  ],
  solve: (input) => input.trim().split('').reverse().join(''),
  starter: STRING_STARTER,
  solution: {
    C: `#include <stdio.h>
#include <string.h>

int main(void) {
    char s[101];
    scanf("%100s", s);
    int len = strlen(s);
    for (int i = len - 1; i >= 0; i--) {
        putchar(s[i]);
    }
    putchar('\\n');
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() {
    String s = IO.readln().trim();
    StringBuilder out = new StringBuilder();
    for (int i = s.length() - 1; i >= 0; i--) {
        out.append(s.charAt(i));
    }
    IO.println(out);
}
`,
    JS: `const s = readline().trim();
let out = '';
for (let i = s.length - 1; i >= 0; i--) {
  out += s[i];
}
print(out);
`,
    TS: `const s: string = readline().trim();
let out: string = '';
for (let i = s.length - 1; i >= 0; i--) {
  out += s[i];
}
print(out);
`,
    PYTHON: `s = input().strip()
print(s[::-1])
`,
  },
};

const IS_PRIME = (n: number): boolean => {
  if (n < 2) return false;
  for (let d = 2; d * d <= n; d++) if (n % d === 0) return false;
  return true;
};

const PRIME_CHECK: SampleProblem = {
  title: '素数判定',
  objective: { unit: '繰り返し', description: '繰り返しの途中で条件を満たしたら判定を確定できる' },
  tags: ['サンプル', 'ループ', '条件分岐'],
  statementMarkdown: `## 【問題】
2 以上の整数 $N$ が与えられます。$N$ が素数なら \`Yes\`、素数でなければ \`No\` と出力してください。

素数とは、1 と自分自身以外に正の約数を持たない 2 以上の整数のことです。

## 【入力形式】
\`\`\`
N
\`\`\`

## 【出力形式】
\`Yes\` または \`No\` を1行に出力してください。

## 【制約】
- $2 \\le N \\le 10^5$
- 入力は整数
`,
  inputs: [
    ['7', true],
    ['9', true],
    ['2', false],
    ['4', false],
    ['49', false],
    ['97', false],
    ['100', false],
    ['99991', false],
    ['99999', false],
  ],
  solve: (input) => (IS_PRIME(ints(input)[0]) ? 'Yes' : 'No'),
  starter: EVEN_ODD.starter,
  solution: {
    C: `#include <stdio.h>

int main(void) {
    int n;
    scanf("%d", &n);
    int isPrime = 1;
    for (int d = 2; d * d <= n; d++) {
        if (n % d == 0) {
            isPrime = 0;
            break;
        }
    }
    printf("%s\\n", isPrime ? "Yes" : "No");
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() {
    int n = Integer.parseInt(IO.readln().trim());
    boolean isPrime = true;
    for (int d = 2; d * d <= n; d++) {
        if (n % d == 0) {
            isPrime = false;
            break;
        }
    }
    IO.println(isPrime ? "Yes" : "No");
}
`,
    JS: `const n = Number(readline().trim());
let isPrime = true;
for (let d = 2; d * d <= n; d++) {
  if (n % d === 0) {
    isPrime = false;
    break;
  }
}
print(isPrime ? 'Yes' : 'No');
`,
    TS: `const n: number = Number(readline().trim());
let isPrime: boolean = true;
for (let d = 2; d * d <= n; d++) {
  if (n % d === 0) {
    isPrime = false;
    break;
  }
}
print(isPrime ? 'Yes' : 'No');
`,
    PYTHON: `n = int(input())
is_prime = True
d = 2
while d * d <= n:
    if n % d == 0:
        is_prime = False
        break
    d += 1
print("Yes" if is_prime else "No")
`,
  },
};

// ---------------------------------------------------------------------------
// Practice problems (richer: a story, worked examples and the edge cases to
// think through; the hidden tests aim at the usual mistakes).

const LONGEST_RISE: SampleProblem = {
  title: '気温が上がり続けた日数',
  objective: { unit: '配列', description: '配列を走査しながら「今の連続」と「これまでの最長」を別々に管理できる' },
  tags: ['サンプル', '配列', 'ループ'],
  statementMarkdown: `## 【問題】
ある町の $N$ 日間の最高気温 $T_1, T_2, \\dots, T_N$ が記録されています。

「前の日より気温が**真に高い**」日が続いている連続した期間を考えます。そのような期間のうち、最も長いものの日数を出力してください。期間の最初の日も日数に数えます。

例えば気温が \`3 4 4 5 6\` のとき、

- 1日目〜2日目（3 → 4）は上がり続けているので 2 日間
- 3日目は 2日目と同じ 4 なので、ここで期間が途切れます
- 3日目〜5日目（4 → 5 → 6）は 3 日間

なので、答えは \`3\` です。一度も気温が上がらないときは、どの1日だけでも「1日間」と考えるので答えは \`1\` です。

## 【入力形式】
\`\`\`
N
T_1 T_2 ... T_N
\`\`\`

## 【出力形式】
最も長い期間の日数を1行に出力してください。

## 【制約】
- $1 \\le N \\le 1000$
- $-50 \\le T_i \\le 50$
- 入力はすべて整数

## 【考えてみよう】
- 「今続いている期間の長さ」と「これまでで一番長い期間の長さ」は同じ変数で足りるでしょうか。
- 最も長い期間が**最後の日まで続いている**とき、あなたのプログラムは正しく数えられますか。
`,
  inputs: [
    ['5\n3 4 4 5 6', true],
    ['6\n10 9 8 7 6 5', true],
    ['1\n0', false],
    ['4\n-3 -2 -1 0', false],
    ['5\n2 2 2 2 2', false],
    ['7\n1 2 3 1 2 3 4', false],
    ['8\n5 6 7 8 1 2 3 0', false],
    ['10\n-50 50 -50 50 -50 50 -50 50 -50 50', false],
  ],
  solve: (input) => {
    const [n, ...t] = ints(input);
    let best = 1;
    let cur = 1;
    for (let i = 1; i < n; i++) {
      cur = t[i] > t[i - 1] ? cur + 1 : 1;
      best = Math.max(best, cur);
    }
    return String(best);
  },
  starter: listStarter('t'),
  solution: {
    C: `#include <stdio.h>

int main(void) {
    int n;
    scanf("%d", &n);
    int t[1000];
    for (int i = 0; i < n; i++) {
        scanf("%d", &t[i]);
    }
    int best = 1;
    int cur = 1;
    for (int i = 1; i < n; i++) {
        if (t[i] > t[i - 1]) {
            cur++;
        } else {
            cur = 1;
        }
        if (cur > best) {
            best = cur;
        }
    }
    printf("%d\\n", best);
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() {
    int n = Integer.parseInt(IO.readln().trim());
    String[] parts = IO.readln().trim().split("\\\\s+");
    int[] t = new int[n];
    for (int i = 0; i < n; i++) {
        t[i] = Integer.parseInt(parts[i]);
    }
    int best = 1;
    int cur = 1;
    for (int i = 1; i < n; i++) {
        if (t[i] > t[i - 1]) {
            cur++;
        } else {
            cur = 1;
        }
        if (cur > best) {
            best = cur;
        }
    }
    IO.println(best);
}
`,
    JS: `const n = Number(readline().trim());
const t = readline().trim().split(/\\s+/).map(Number);
let best = 1;
let cur = 1;
for (let i = 1; i < n; i++) {
  if (t[i] > t[i - 1]) {
    cur++;
  } else {
    cur = 1;
  }
  if (cur > best) best = cur;
}
print(best);
`,
    TS: `const n: number = Number(readline().trim());
const t: number[] = readline().trim().split(/\\s+/).map(Number);
let best: number = 1;
let cur: number = 1;
for (let i = 1; i < n; i++) {
  if (t[i] > t[i - 1]) {
    cur++;
  } else {
    cur = 1;
  }
  if (cur > best) best = cur;
}
print(best);
`,
    PYTHON: `n = int(input())
t = list(map(int, input().split()))
best = 1
cur = 1
for i in range(1, n):
    if t[i] > t[i - 1]:
        cur += 1
    else:
        cur = 1
    best = max(best, cur)
print(best)
`,
  },
};

const COINS = [500, 100, 50, 10, 5, 1];

const CHANGE_COINS: SampleProblem = {
  title: 'おつりの硬貨',
  objective: { unit: '変数と演算', description: '商と余りを組み合わせて、量を大きい単位から順に分解できる' },
  tags: ['サンプル', '演算', 'ループ'],
  statementMarkdown: `## 【問題】
お店のレジで、$X$ 円の商品に対して $Y$ 円を受け取りました。おつり $Y - X$ 円を、500 円・100 円・50 円・10 円・5 円・1 円の硬貨で渡します。

渡す硬貨の枚数の合計ができるだけ少なくなるように渡すとき、それぞれの硬貨を何枚使うかを求めてください。

## 【入力形式】
\`\`\`
X Y
\`\`\`

## 【出力形式】
- 1枚以上使う硬貨だけを、**金額の大きい順**に \`金額 枚数\`（空白区切り）の形で1行ずつ出力してください。
- 最後の行に、使う硬貨の合計枚数を出力してください。
- おつりが 0 円のときは、合計枚数 \`0\` の1行だけを出力します。

## 【入出力例】
$X = 766, Y = 1000$ のとき、おつりは 234 円です。100 円 2 枚・10 円 3 枚・1 円 4 枚で合計 9 枚になるので、次のように出力します（50 円・5 円は使わないので出力しません）。

\`\`\`
100 2
10 3
1 4
9
\`\`\`

## 【制約】
- $1 \\le X \\le Y \\le 10000$
- 入力はすべて整数

## 【考えてみよう】
- 234 円から「100 円を何枚使えるか」と「残りはいくらか」は、どんな計算で求められるでしょうか。
- 6 種類の硬貨について同じ計算を6回書く代わりに、配列と繰り返しでまとめられないでしょうか。
`,
  inputs: [
    ['766 1000', true],
    ['120 120', true],
    ['995 1000', false],
    ['386 1000', false],
    ['450 1000', false],
    ['1 1000', false],
    ['1 10000', false],
    ['9999 10000', false],
  ],
  solve: (input) => {
    const [x, y] = ints(input);
    let change = y - x;
    let total = 0;
    const lines: string[] = [];
    for (const c of COINS) {
      const k = Math.floor(change / c);
      change %= c;
      if (k > 0) {
        lines.push(`${c} ${k}`);
        total += k;
      }
    }
    lines.push(String(total));
    return lines.join('\n');
  },
  starter: intsStarter(['x', 'y']),
  solution: {
    C: `#include <stdio.h>

int main(void) {
    int x, y;
    scanf("%d %d", &x, &y);
    int coins[6] = {500, 100, 50, 10, 5, 1};
    int change = y - x;
    int total = 0;
    for (int i = 0; i < 6; i++) {
        int k = change / coins[i];
        change %= coins[i];
        if (k > 0) {
            printf("%d %d\\n", coins[i], k);
            total += k;
        }
    }
    printf("%d\\n", total);
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() {
    String[] parts = IO.readln().trim().split("\\\\s+");
    int x = Integer.parseInt(parts[0]);
    int y = Integer.parseInt(parts[1]);
    int[] coins = {500, 100, 50, 10, 5, 1};
    int change = y - x;
    int total = 0;
    for (int c : coins) {
        int k = change / c;
        change %= c;
        if (k > 0) {
            IO.println(c + " " + k);
            total += k;
        }
    }
    IO.println(total);
}
`,
    JS: `const [x, y] = readline().trim().split(/\\s+/).map(Number);
const coins = [500, 100, 50, 10, 5, 1];
let change = y - x;
let total = 0;
for (const c of coins) {
  const k = Math.floor(change / c);
  change %= c;
  if (k > 0) {
    print(c + ' ' + k);
    total += k;
  }
}
print(total);
`,
    TS: `const [x, y]: number[] = readline().trim().split(/\\s+/).map(Number);
const coins: number[] = [500, 100, 50, 10, 5, 1];
let change: number = y - x;
let total: number = 0;
for (const c of coins) {
  const k: number = Math.floor(change / c);
  change %= c;
  if (k > 0) {
    print(c + ' ' + k);
    total += k;
  }
}
print(total);
`,
    PYTHON: `x, y = map(int, input().split())
change = y - x
total = 0
for c in [500, 100, 50, 10, 5, 1]:
    k = change // c
    change %= c
    if k > 0:
        print(c, k)
        total += k
print(total)
`,
  },
};

const DAY_OF_YEAR: SampleProblem = {
  title: '1年の何日目？',
  objective: { unit: '条件分岐', description: '複数の条件を論理演算子で組み合わせ、規則どおりに判定できる' },
  tags: ['サンプル', '条件分岐', '配列'],
  statementMarkdown: `## 【問題】
日付 $Y$ 年 $M$ 月 $D$ 日が与えられます。この日がその年の1月1日から数えて何日目かを出力してください（1月1日は1日目です）。

各月の日数は次のとおりです。

| 月 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 日数 | 31 | 28 または 29 | 31 | 30 | 31 | 30 | 31 | 31 | 30 | 31 | 30 | 31 |

2月が29日まである年を**うるう年**といい、次の規則で決まります。

1. 西暦が 4 で割り切れる年はうるう年
2. ただし、100 で割り切れる年はうるう年ではない
3. ただし、400 で割り切れる年はうるう年

## 【入力形式】
\`\`\`
Y M D
\`\`\`

## 【出力形式】
何日目かを表す整数を1行に出力してください。

## 【入出力例】
- \`2025 3 1\` → 1月（31日）と2月（28日）のあとなので $31 + 28 + 1 = 60$ 日目
- \`2024 3 1\` → 2024 年はうるう年なので $31 + 29 + 1 = 61$ 日目

## 【制約】
- $1 \\le Y \\le 9999$
- $Y$ 年 $M$ 月 $D$ 日は実在する日付
- 入力はすべて整数

## 【考えてみよう】
- 3つの規則を1つの条件式にまとめると、どう書けるでしょうか。1900 年と 2000 年がうるう年かどうかで確かめてみましょう。
- 月ごとの日数を1つずつ \`if\` で書く代わりに、配列にしておくと何が楽になるでしょうか。
`,
  inputs: [
    ['2025 3 1', true],
    ['2024 3 1', true],
    ['2024 1 1', false],
    ['2023 12 31', false],
    ['2024 12 31', false],
    ['2000 2 29', false],
    ['2000 3 1', false],
    ['1900 3 1', false],
    ['2100 12 31', false],
    ['1 7 7', false],
  ],
  solve: (input) => {
    const [y, m, d] = ints(input);
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return String(days.slice(0, m - 1).reduce((s, v) => s + v, 0) + d);
  },
  starter: intsStarter(['y', 'm', 'd']),
  solution: {
    C: `#include <stdio.h>

int main(void) {
    int y, m, d;
    scanf("%d %d %d", &y, &m, &d);
    int days[12] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
    if ((y % 4 == 0 && y % 100 != 0) || y % 400 == 0) {
        days[1] = 29;
    }
    int total = d;
    for (int i = 0; i < m - 1; i++) {
        total += days[i];
    }
    printf("%d\\n", total);
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() {
    String[] parts = IO.readln().trim().split("\\\\s+");
    int y = Integer.parseInt(parts[0]);
    int m = Integer.parseInt(parts[1]);
    int d = Integer.parseInt(parts[2]);
    int[] days = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
    if ((y % 4 == 0 && y % 100 != 0) || y % 400 == 0) {
        days[1] = 29;
    }
    int total = d;
    for (int i = 0; i < m - 1; i++) {
        total += days[i];
    }
    IO.println(total);
}
`,
    JS: `const [y, m, d] = readline().trim().split(/\\s+/).map(Number);
const days = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
if ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0) {
  days[1] = 29;
}
let total = d;
for (let i = 0; i < m - 1; i++) {
  total += days[i];
}
print(total);
`,
    TS: `const [y, m, d]: number[] = readline().trim().split(/\\s+/).map(Number);
const days: number[] = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
if ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0) {
  days[1] = 29;
}
let total: number = d;
for (let i = 0; i < m - 1; i++) {
  total += days[i];
}
print(total);
`,
    PYTHON: `y, m, d = map(int, input().split())
days = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
if (y % 4 == 0 and y % 100 != 0) or y % 400 == 0:
    days[1] = 29
print(sum(days[:m - 1]) + d)
`,
  },
};

const RUN_LENGTH: SampleProblem = {
  title: '文字列の圧縮',
  objective: { unit: '文字列', description: '同じ文字が続く区間を見つけ、区間ごとに処理できる' },
  tags: ['サンプル', '文字列', 'ループ'],
  statementMarkdown: `## 【問題】
英小文字からなる文字列 $S$ を、次の規則で短く書き直します。

- 同じ文字が**連続して** 2 文字以上並んでいる部分は、「その文字」のあとに「並んでいる個数」を書く
- 1 文字だけの部分は、その文字だけを書く

例えば \`aaabccdddd\` は、\`aaa\` / \`b\` / \`cc\` / \`dddd\` に分かれるので \`a3bc2d4\` になります。

書き直した文字列を出力してください。

## 【入力形式】
\`\`\`
S
\`\`\`

## 【出力形式】
書き直した文字列を1行に出力してください。

## 【入出力例】
- \`aaabccdddd\` → \`a3bc2d4\`
- \`abc\` → \`abc\`（どの文字も1文字だけなので、そのまま）
- \`aabbaa\` → \`a2b2a2\`（離れた場所にある \`a\` はまとめません）

## 【制約】
- $S$ は英小文字（\`a\`〜\`z\`）のみからなる
- $1 \\le |S| \\le 100$（$|S|$ は $S$ の長さ）

## 【考えてみよう】
- 「同じ文字が続いている区間」の始まりと終わりは、どうすればわかるでしょうか。
- 同じ文字が 10 個以上続くと、個数は 2 桁になります（例：\`z\` が 12 個なら \`z12\`）。
- 文字列の最後の区間を出力し忘れていませんか。
`,
  inputs: [
    ['aaabccdddd', true],
    ['abc', true],
    ['aabbaa', true],
    ['a', false],
    ['zzzzzzzzzzzz', false],
    ['abbbbbbbbbbbc', false],
    ['xyzzy', false],
    ['q'.repeat(100), false],
  ],
  solve: (input) => {
    const s = input.trim();
    let out = '';
    let i = 0;
    while (i < s.length) {
      let j = i;
      while (j < s.length && s[j] === s[i]) j++;
      out += s[i] + (j - i >= 2 ? String(j - i) : '');
      i = j;
    }
    return out;
  },
  starter: STRING_STARTER,
  solution: {
    C: `#include <stdio.h>
#include <string.h>

int main(void) {
    char s[101];
    scanf("%100s", s);
    int len = strlen(s);
    int i = 0;
    while (i < len) {
        int j = i;
        while (j < len && s[j] == s[i]) {
            j++;
        }
        putchar(s[i]);
        if (j - i >= 2) {
            printf("%d", j - i);
        }
        i = j;
    }
    putchar('\\n');
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() {
    String s = IO.readln().trim();
    StringBuilder out = new StringBuilder();
    int i = 0;
    while (i < s.length()) {
        int j = i;
        while (j < s.length() && s.charAt(j) == s.charAt(i)) {
            j++;
        }
        out.append(s.charAt(i));
        if (j - i >= 2) {
            out.append(j - i);
        }
        i = j;
    }
    IO.println(out);
}
`,
    JS: `const s = readline().trim();
let out = '';
let i = 0;
while (i < s.length) {
  let j = i;
  while (j < s.length && s[j] === s[i]) {
    j++;
  }
  out += s[i];
  if (j - i >= 2) {
    out += j - i;
  }
  i = j;
}
print(out);
`,
    TS: `const s: string = readline().trim();
let out: string = '';
let i: number = 0;
while (i < s.length) {
  let j: number = i;
  while (j < s.length && s[j] === s[i]) {
    j++;
  }
  out += s[i];
  if (j - i >= 2) {
    out += String(j - i);
  }
  i = j;
}
print(out);
`,
    PYTHON: `s = input().strip()
out = ""
i = 0
while i < len(s):
    j = i
    while j < len(s) and s[j] == s[i]:
        j += 1
    out += s[i]
    if j - i >= 2:
        out += str(j - i)
    i = j
print(out)
`,
  },
};

const BRACKETS: SampleProblem = {
  title: 'かっこの対応',
  objective: { unit: '繰り返し', description: '繰り返しの中で状態（数）を更新し、途中で破綻したことを検出できる' },
  tags: ['サンプル', '文字列', 'ループ'],
  statementMarkdown: `## 【問題】
\`(\` と \`)\` だけからなる文字列 $S$ が与えられます。$S$ のかっこが正しく対応しているかを判定してください。

かっこが正しく対応しているとは、すべての \`(\` に、それより**後ろ**にある \`)\` がちょうど1つずつ対応していることをいいます。例えば \`(()())\` や \`()()\` は正しく対応していますが、\`(()\` や \`())(\` は正しく対応していません。

さらに、正しく対応しているときは、かっこの**最大の深さ**も求めてください。深さとは、ある位置がいくつのかっこの内側にあるかを表す数です。\`(()())\` では内側の \`()\` が2重のかっこの中にあるので、最大の深さは 2 です。

## 【入力形式】
\`\`\`
S
\`\`\`

## 【出力形式】
- 正しく対応しているときは、1行目に \`Yes\`、2行目に最大の深さを出力してください。
- 正しく対応していないときは、\`No\` の1行だけを出力してください。

## 【入出力例】
- \`(()())\` → \`Yes\` と \`2\`
- \`())(\` → \`No\`（\`(\` と \`)\` の個数は同じ 2 個ずつですが、3文字目の \`)\` に対応する \`(\` が前にありません）

## 【制約】
- $S$ は \`(\` と \`)\` のみからなる
- $1 \\le |S| \\le 100$（$|S|$ は $S$ の長さ）

## 【考えてみよう】
- 左から1文字ずつ読みながら「まだ閉じていない \`(\` の数」を数えると、何がわかるでしょうか。
- その数が途中でマイナスになったら、何が起きているでしょうか。
- 最後まで読み終えたとき、その数がいくつなら正しく対応しているといえるでしょうか。
`,
  inputs: [
    ['(()())', true],
    ['())(', true],
    ['()', false],
    ['((()))', false],
    ['()()()', false],
    ['(((())))()', false],
    ['((', false],
    [')(', false],
    ['(()', false],
    ['(()))(()', false],
  ],
  solve: (input) => {
    const s = input.trim();
    let depth = 0;
    let maxDepth = 0;
    for (const ch of s) {
      depth += ch === '(' ? 1 : -1;
      if (depth < 0) return 'No';
      maxDepth = Math.max(maxDepth, depth);
    }
    return depth === 0 ? `Yes\n${maxDepth}` : 'No';
  },
  starter: STRING_STARTER,
  solution: {
    C: `#include <stdio.h>

int main(void) {
    char s[101];
    scanf("%100s", s);
    int depth = 0;
    int maxDepth = 0;
    int ok = 1;
    for (int i = 0; s[i] != '\\0'; i++) {
        if (s[i] == '(') {
            depth++;
            if (depth > maxDepth) {
                maxDepth = depth;
            }
        } else {
            depth--;
            if (depth < 0) {
                ok = 0;
                break;
            }
        }
    }
    if (ok && depth == 0) {
        printf("Yes\\n%d\\n", maxDepth);
    } else {
        printf("No\\n");
    }
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() {
    String s = IO.readln().trim();
    int depth = 0;
    int maxDepth = 0;
    boolean ok = true;
    for (int i = 0; i < s.length(); i++) {
        if (s.charAt(i) == '(') {
            depth++;
            if (depth > maxDepth) {
                maxDepth = depth;
            }
        } else {
            depth--;
            if (depth < 0) {
                ok = false;
                break;
            }
        }
    }
    if (ok && depth == 0) {
        IO.println("Yes");
        IO.println(maxDepth);
    } else {
        IO.println("No");
    }
}
`,
    JS: `const s = readline().trim();
let depth = 0;
let maxDepth = 0;
let ok = true;
for (const ch of s) {
  if (ch === '(') {
    depth++;
    if (depth > maxDepth) maxDepth = depth;
  } else {
    depth--;
    if (depth < 0) {
      ok = false;
      break;
    }
  }
}
if (ok && depth === 0) {
  print('Yes');
  print(maxDepth);
} else {
  print('No');
}
`,
    TS: `const s: string = readline().trim();
let depth: number = 0;
let maxDepth: number = 0;
let ok: boolean = true;
for (const ch of s) {
  if (ch === '(') {
    depth++;
    if (depth > maxDepth) maxDepth = depth;
  } else {
    depth--;
    if (depth < 0) {
      ok = false;
      break;
    }
  }
}
if (ok && depth === 0) {
  print('Yes');
  print(maxDepth);
} else {
  print('No');
}
`,
    PYTHON: `s = input().strip()
depth = 0
max_depth = 0
ok = True
for ch in s:
    if ch == "(":
        depth += 1
        max_depth = max(max_depth, depth)
    else:
        depth -= 1
        if depth < 0:
            ok = False
            break
if ok and depth == 0:
    print("Yes")
    print(max_depth)
else:
    print("No")
`,
  },
};

interface SampleSetEntry {
  problem: SampleProblem | FileProblem;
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

const BASIC_SETS: Record<SampleMode, SampleSet> = {
  EXAM: {
    title: 'サンプル試験',
    description:
      '作問サポートで作成したサンプル試験です。問題文・テストケース・解答例を自由に編集してからお使いください。',
    timeLimitMinutes: 90,
    maxAttempts: 1,
    aiHint: false,
    entries: [
      { problem: SUM, points: 10, allowPartialCredit: false },
      { problem: QUOTIENT_REMAINDER, points: 10, allowPartialCredit: false },
      { problem: EVEN_ODD, points: 10, allowPartialCredit: false },
      { problem: ADMISSION_FEE, points: 10, allowPartialCredit: true },
      { problem: STAR_TRIANGLE, points: 15, allowPartialCredit: false },
      { problem: REVERSE_STRING, points: 15, allowPartialCredit: false },
      { problem: MAX_OF_LIST, points: 15, allowPartialCredit: true },
      { problem: PRIME_CHECK, points: 15, allowPartialCredit: true },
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
      { problem: CHANGE_COINS, points: 20, allowPartialCredit: false },
      { problem: DAY_OF_YEAR, points: 20, allowPartialCredit: false },
      { problem: LONGEST_RISE, points: 20, allowPartialCredit: false },
      { problem: RUN_LENGTH, points: 20, allowPartialCredit: false },
      { problem: BRACKETS, points: 20, allowPartialCredit: false },
    ],
  },
};

const FILE_SETS: Record<SampleMode, SampleSet> = {
  EXAM: {
    title: 'サンプル試験 ファイルの読み書き',
    description:
      '作問サポートで作成した、ファイルの読み書きのサンプル試験です。問題文・テストケース・解答例を自由に編集してからお使いください。',
    timeLimitMinutes: 60,
    maxAttempts: 1,
    aiHint: false,
    entries: [
      { problem: HELLO_FILE, points: 20, allowPartialCredit: false },
      { problem: SQUARE_TABLE, points: 20, allowPartialCredit: false },
      { problem: FILE_SUM, points: 20, allowPartialCredit: false },
      { problem: LINE_NUMBERS, points: 20, allowPartialCredit: true },
      { problem: APPEND_LOG, points: 20, allowPartialCredit: true },
    ],
  },
  PRACTICE: {
    title: 'サンプル演習 ファイルの読み書き',
    description:
      '作問サポートで作成した、ファイルの読み書きのサンプル演習です。問題文・テストケース・解答例を自由に編集してからお使いください。',
    timeLimitMinutes: null,
    maxAttempts: null,
    aiHint: true,
    entries: [
      { problem: VISIT_COUNTER, points: 20, allowPartialCredit: false },
      { problem: SALES_REPORT, points: 20, allowPartialCredit: false },
      { problem: PASSED_LIST, points: 20, allowPartialCredit: false },
      { problem: UPDATE_STOCK, points: 20, allowPartialCredit: false },
      { problem: MERGE_FILES, points: 20, allowPartialCredit: false },
    ],
  },
};

const taskFiles = (files: Record<string, string>) => Object.entries(files).map(([name, content]) => ({ name, content }));

// What the test cases of a problem hold, with the outcome `solve()` gives.
function casesOf(problem: SampleProblem | FileProblem) {
  // Every non-empty input ends with a newline: on the judge's JDK,
  // IO.readln() returns null for a last line without one.
  const line = (raw: string) => (raw === '' ? '' : `${raw}\n`);
  if ('inputs' in problem) {
    return problem.inputs.map(([raw, isSample]) => {
      const input = line(raw);
      return { input, expectedOutput: problem.solve(input), isSample, files: [], expectedFiles: [] };
    });
  }
  return problem.cases.map(({ input: raw = '', files = {}, isSample = false }) => {
    const input = line(raw);
    const expected = problem.solve(input, files);
    return {
      input,
      expectedOutput: expected.stdout ?? '',
      isSample,
      files: taskFiles(files),
      expectedFiles: taskFiles(expected.files),
    };
  });
}

function toTask(
  entry: SampleSetEntry,
  language: Language,
  aiHint: boolean,
  objectiveIndex: number,
): PortableTask {
  const { problem } = entry;
  // buildSampleExam() refuses a language the problem isn't written in.
  const starter: Partial<Record<Language, string>> = problem.starter;
  const solution: Partial<Record<Language, string>> = problem.solution;
  return {
    title: problem.title,
    statementMarkdown: problem.statementMarkdown,
    language,
    starterCode: starter[language] ?? null,
    points: entry.points,
    comparisonMode: 'EXACT',
    floatTolerance: 1e-6,
    allowPartialCredit: entry.allowPartialCredit,
    tags: problem.tags,
    isPublic: false,
    aiHintEnabled: aiHint,
    aiHintMaxStage: 2,
    explanationMarkdown: '',
    solutionAfterSolved: false,
    objectiveIndex,
    testCases: casesOf(problem).map((tc, order) => ({
      ...tc,
      order,
      timeLimitMs: JAVA_TIME_LIMIT_MS.default,
      memoryLimitMb: JAVA_MEMORY_LIMIT_MB.default,
    })),
    solutions: [{ language, code: solution[language] ?? '' }],
    wrongAnswers: [],
  };
}

// Builds the sample set as portable content, so it is created through the same
// path as an exam import (always DRAFT, private tasks, no schedule).
export function buildSampleExam(mode: SampleMode, language: Language, content: SampleContent = 'BASIC'): ExamToCreate {
  if (content === 'FILES' && !FILE_LANGUAGES.includes(language)) {
    throw new HttpError(400, `ファイルの読み書きのサンプルは ${FILE_LANGUAGES_LABEL} だけです。`);
  }
  const set = (content === 'FILES' ? FILE_SETS : BASIC_SETS)[mode];
  return {
    settings: {
      title: `${set.title}（${LANGUAGE_NAME[language]}）`,
      description: set.description,
      mode,
      status: 'DRAFT',
      courseId: null,
      timeLimitMinutes: set.timeLimitMinutes,
      maxAttempts: set.maxAttempts,
      defaultLanguage: language,
      opensAt: null,
      closesAt: null,
      dueAt: null,
      startCode: null,
      editorCompletion: true,
      practiceDuringExam: false,
      shuffleTasks: false,
      isTrial: false,
      scoresHeld: false,
      resultsReleased: false,
      solutionsReleased: false,
    },
    content: {
      objectives: set.entries.map((e) => e.problem.objective),
      tasks: set.entries.map((e, i) => toTask(e, language, set.aiHint, i)),
    },
  };
}
