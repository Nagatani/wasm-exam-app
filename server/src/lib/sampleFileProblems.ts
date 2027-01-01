import type { Language } from './dbTypes.ts';

// The problems of the file sample sets (lib/sampleExams.ts, content FILES):
// reading and, above all, writing files. As with the others, the expected
// output and files are computed by `solve()`, and the judge suite runs every
// solution and starter.

type Files = Record<string, string>; // name → content

export interface FileProblem {
  title: string;
  statementMarkdown: string;
  tags: string[];
  objective: { unit: string; description: string };
  cases: Array<{ input?: string; files?: Files; isSample?: true }>;
  solve: (input: string, files: Files) => { stdout?: string; files: Files };
  starter: Record<Language, string>;
  solution: Record<Language, string>;
}

const JAVA_HEAD = '// Java 25（JEP 512）: Files・Path・List などは import なしで使えます\n';

const linesOf = (text: string) => (text === '' ? [] : text.replace(/\n$/, '').split('\n'));
const textOf = (lines: Array<string | number>) => lines.map((l) => `${l}\n`).join('');

export const HELLO_FILE: FileProblem = {
  title: 'あいさつをファイルに書く',
  objective: { unit: 'ファイル', description: 'ファイルを新しく作り、文字列を書き込める' },
  tags: ['サンプル', 'ファイル'],
  statementMarkdown: `## 【問題】
名前 $S$ が標準入力から与えられます。\`hello.txt\` というファイルを作り、\`Hello, 名前!\` と1行書き込んでください。

## 【入力形式】
\`\`\`
S
\`\`\`

## 【出力するファイル】
- \`hello.txt\`：\`Hello, \` に続けて $S$ と \`!\` を書いた1行

標準出力には何も出力しません。

## 【制約】
- $S$ は半角英字だけの文字列で、長さは 1 以上 50 以下
`,
  cases: [
    { input: 'Taro', isSample: true },
    { input: 'Hanako' },
    { input: 'X' },
    { input: 'abcdefghijklmnopqrstuvwxyABCDEFGHIJKLMNOPQRSTUVWXY' },
  ],
  solve: (input) => ({ files: { 'hello.txt': `Hello, ${input.trim()}!\n` } }),
  starter: {
    C: `#include <stdio.h>

int main(void) {
    char s[64];
    scanf("%63s", s);
    // ここに、hello.txt へ書き込むコードを書く

    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() throws IOException {
    String s = IO.readln().trim();
    // ここに、hello.txt へ書き込むコードを書く

}
`,
    JS: `const s = readline();
// ここに、hello.txt へ書き込むコードを書く
`,
    TS: `const s: string = readline();
// ここに、hello.txt へ書き込むコードを書く
`,
    PYTHON: `s = input()
# ここに、hello.txt へ書き込むコードを書く
`,
  },
  solution: {
    C: `#include <stdio.h>

int main(void) {
    char s[64];
    scanf("%63s", s);
    FILE *out = fopen("hello.txt", "w");
    if (out == NULL) {
        return 1;
    }
    fprintf(out, "Hello, %s!\\n", s);
    fclose(out);
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() throws IOException {
    String s = IO.readln().trim();
    Files.writeString(Path.of("hello.txt"), "Hello, " + s + "!\\n");
}
`,
    JS: `const s = readline();
fs.writeFileSync('hello.txt', 'Hello, ' + s + '!\\n');
`,
    TS: `const s: string = readline();
fs.writeFileSync('hello.txt', 'Hello, ' + s + '!\\n');
`,
    PYTHON: `s = input()
with open("hello.txt", "w") as f:
    f.write("Hello, " + s + "!\\n")
`,
  },
};

export const SQUARE_TABLE: FileProblem = {
  title: '平方の表をファイルに書く',
  objective: { unit: 'ファイル', description: '繰り返しを使って、ファイルに複数の行を書き込める' },
  tags: ['サンプル', 'ファイル', 'ループ'],
  statementMarkdown: `## 【問題】
整数 $N$ が標準入力から与えられます。$1$ から $N$ までの整数と、その2乗の表を \`squares.txt\` に書き込んでください。

## 【入力形式】
\`\`\`
N
\`\`\`

## 【出力するファイル】
- \`squares.txt\`：$N$ 行。$i$ 行目には、$i$ と $i^2$ を空白1つで区切って書く

標準出力には何も出力しません。

## 【制約】
- $1 \\le N \\le 100$
- 入力は整数
`,
  cases: [{ input: '3', isSample: true }, { input: '1' }, { input: '10' }, { input: '100' }],
  solve: (input) => ({
    files: { 'squares.txt': textOf(Array.from({ length: Number(input) }, (_, i) => `${i + 1} ${(i + 1) ** 2}`)) },
  }),
  starter: {
    C: `#include <stdio.h>

int main(void) {
    int n;
    scanf("%d", &n);
    // ここに、squares.txt へ書き込むコードを書く

    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() throws IOException {
    int n = Integer.parseInt(IO.readln().trim());
    // ここに、squares.txt へ書き込むコードを書く

}
`,
    JS: `const n = Number(readline());
// ここに、squares.txt へ書き込むコードを書く
`,
    TS: `const n: number = Number(readline());
// ここに、squares.txt へ書き込むコードを書く
`,
    PYTHON: `n = int(input())
# ここに、squares.txt へ書き込むコードを書く
`,
  },
  solution: {
    C: `#include <stdio.h>

int main(void) {
    int n;
    scanf("%d", &n);
    FILE *out = fopen("squares.txt", "w");
    if (out == NULL) {
        return 1;
    }
    for (int i = 1; i <= n; i++) {
        fprintf(out, "%d %d\\n", i, i * i);
    }
    fclose(out);
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() throws IOException {
    int n = Integer.parseInt(IO.readln().trim());
    try (BufferedWriter out = Files.newBufferedWriter(Path.of("squares.txt"))) {
        for (int i = 1; i <= n; i++) {
            out.write(i + " " + (i * i) + "\\n");
        }
    }
}
`,
    JS: `const n = Number(readline());
let text = '';
for (let i = 1; i <= n; i++) {
  text += i + ' ' + i * i + '\\n';
}
fs.writeFileSync('squares.txt', text);
`,
    TS: `const n: number = Number(readline());
let text: string = '';
for (let i = 1; i <= n; i++) {
  text += i + ' ' + i * i + '\\n';
}
fs.writeFileSync('squares.txt', text);
`,
    PYTHON: `n = int(input())
with open("squares.txt", "w") as f:
    for i in range(1, n + 1):
        print(i, i * i, file=f)
`,
  },
};

export const FILE_SUM: FileProblem = {
  title: 'ファイルの数の合計',
  objective: { unit: 'ファイル', description: 'ファイルを最後まで読み、計算した結果を別のファイルに書き込める' },
  tags: ['サンプル', 'ファイル', 'ループ'],
  statementMarkdown: `## 【問題】
\`numbers.txt\` には、整数が1行に1つずつ書かれています。整数の個数と合計を求めて、\`result.txt\` に書き込んでください。

整数がいくつあるかは、ファイルには書かれていません。最後まで読んで数えてください。

## 【入力ファイル】
- \`numbers.txt\`：1行に1つの整数

標準入力はありません。

## 【出力するファイル】
- \`result.txt\`：1行目に整数の個数、2行目に合計を書く

標準出力には何も出力しません。

## 【制約】
- 整数の個数は 1 以上 1000 以下
- それぞれの整数は $-10^4$ 以上 $10^4$ 以下
`,
  cases: [
    { files: { 'numbers.txt': textOf([10, 20, 30]) }, isSample: true },
    { files: { 'numbers.txt': textOf([-7]) } },
    { files: { 'numbers.txt': textOf([5, -5, 0, 10000, -10000]) } },
    { files: { 'numbers.txt': textOf(Array.from({ length: 1000 }, (_, i) => 10000 - i)) } },
  ],
  solve: (_, files) => {
    const numbers = linesOf(files['numbers.txt']).map(Number);
    return { files: { 'result.txt': textOf([numbers.length, numbers.reduce((a, b) => a + b, 0)]) } };
  },
  starter: {
    C: `#include <stdio.h>

int main(void) {
    FILE *in = fopen("numbers.txt", "r");
    if (in == NULL) {
        return 1;
    }
    // ここにコードを書く

    fclose(in);
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() throws IOException {
    List<String> lines = Files.readAllLines(Path.of("numbers.txt"));
    // ここにコードを書く

}
`,
    JS: `const lines = fs.readFileSync('numbers.txt', 'utf8').trimEnd().split('\\n');
// ここにコードを書く
`,
    TS: `const lines: string[] = fs.readFileSync('numbers.txt', 'utf8').trimEnd().split('\\n');
// ここにコードを書く
`,
    PYTHON: `with open("numbers.txt") as f:
    lines = f.readlines()
# ここにコードを書く
`,
  },
  solution: {
    C: `#include <stdio.h>

int main(void) {
    FILE *in = fopen("numbers.txt", "r");
    if (in == NULL) {
        return 1;
    }
    int x;
    int count = 0;
    int sum = 0;
    while (fscanf(in, "%d", &x) == 1) {
        count++;
        sum += x;
    }
    fclose(in);

    FILE *out = fopen("result.txt", "w");
    if (out == NULL) {
        return 1;
    }
    fprintf(out, "%d\\n%d\\n", count, sum);
    fclose(out);
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() throws IOException {
    List<String> lines = Files.readAllLines(Path.of("numbers.txt"));
    int sum = 0;
    for (String line : lines) {
        sum += Integer.parseInt(line.trim());
    }
    Files.writeString(Path.of("result.txt"), lines.size() + "\\n" + sum + "\\n");
}
`,
    JS: `const lines = fs.readFileSync('numbers.txt', 'utf8').trimEnd().split('\\n');
let sum = 0;
for (const line of lines) {
  sum += Number(line);
}
fs.writeFileSync('result.txt', lines.length + '\\n' + sum + '\\n');
`,
    TS: `const lines: string[] = fs.readFileSync('numbers.txt', 'utf8').trimEnd().split('\\n');
let sum: number = 0;
for (const line of lines) {
  sum += Number(line);
}
fs.writeFileSync('result.txt', lines.length + '\\n' + sum + '\\n');
`,
    PYTHON: `with open("numbers.txt") as f:
    lines = f.readlines()
numbers = [int(line) for line in lines]
with open("result.txt", "w") as f:
    print(len(numbers), file=f)
    print(sum(numbers), file=f)
`,
  },
};

export const LINE_NUMBERS: FileProblem = {
  title: '行番号を付けて書き出す',
  objective: { unit: 'ファイル', description: 'ファイルを1行ずつ読み、加工して別のファイルに書き込める' },
  tags: ['サンプル', 'ファイル', '文字列'],
  statementMarkdown: `## 【問題】
\`input.txt\` の各行の先頭に行番号を付けて、\`output.txt\` に書き込んでください。

行の中に空白があっても、そのまま残します。文字のない行（空行）にも番号を付けます。

## 【入力ファイル】
- \`input.txt\`：文章

標準入力はありません。

## 【出力するファイル】
- \`output.txt\`：$i$ 行目に、\`行番号: もとの行\` の形で書く（行番号は 1 から。\`:\` の後に空白1つ）

標準出力には何も出力しません。

## 【制約】
- 行数は 1 以上 100 以下
- 各行は半角の英数字・記号・空白だけで、長さは 0 以上 100 以下
- 最後の行は空行ではない
`,
  cases: [
    { files: { 'input.txt': 'Hello world\nThis is a pen.\nGoodbye\n' }, isSample: true },
    { files: { 'input.txt': 'only one line\n' } },
    { files: { 'input.txt': 'first\n\n  indented  text\n\nlast\n' } },
    { files: { 'input.txt': textOf(Array.from({ length: 100 }, (_, i) => (i === 50 ? 'x'.repeat(100) : `line ${i * 7}`))) } },
  ],
  solve: (_, files) => ({
    files: { 'output.txt': textOf(linesOf(files['input.txt']).map((line, i) => `${i + 1}: ${line}`)) },
  }),
  starter: {
    C: `#include <stdio.h>

int main(void) {
    char line[128];
    // ここにコードを書く

    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() throws IOException {
    // ここにコードを書く

}
`,
    JS: `// ここにコードを書く
`,
    TS: `// ここにコードを書く
`,
    PYTHON: `# ここにコードを書く
`,
  },
  solution: {
    C: `#include <stdio.h>

int main(void) {
    char line[128];
    FILE *in = fopen("input.txt", "r");
    FILE *out = fopen("output.txt", "w");
    if (in == NULL || out == NULL) {
        return 1;
    }
    int number = 1;
    while (fgets(line, sizeof line, in) != NULL) {
        // fgets は行末の改行も読み込むので、\\n は付けない
        fprintf(out, "%d: %s", number, line);
        number++;
    }
    fclose(in);
    fclose(out);
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() throws IOException {
    try (BufferedReader in = Files.newBufferedReader(Path.of("input.txt"));
         BufferedWriter out = Files.newBufferedWriter(Path.of("output.txt"))) {
        String line;
        int number = 1;
        while ((line = in.readLine()) != null) {
            out.write(number + ": " + line + "\\n");
            number++;
        }
    }
}
`,
    JS: `// 最後の改行だけを除いてから、行に分ける
const lines = fs.readFileSync('input.txt', 'utf8').replace(/\\n$/, '').split('\\n');
let text = '';
for (let i = 0; i < lines.length; i++) {
  text += i + 1 + ': ' + lines[i] + '\\n';
}
fs.writeFileSync('output.txt', text);
`,
    TS: `// 最後の改行だけを除いてから、行に分ける
const lines: string[] = fs.readFileSync('input.txt', 'utf8').replace(/\\n$/, '').split('\\n');
let text: string = '';
for (let i = 0; i < lines.length; i++) {
  text += i + 1 + ': ' + lines[i] + '\\n';
}
fs.writeFileSync('output.txt', text);
`,
    PYTHON: `with open("input.txt") as fin, open("output.txt", "w") as fout:
    for number, line in enumerate(fin, 1):
        # line は行末の改行を含むので、\\n は付けない
        fout.write(f"{number}: {line}")
`,
  },
};

export const APPEND_LOG: FileProblem = {
  title: '記録を追記する',
  objective: { unit: 'ファイル', description: '上書きと追記の違いを理解し、もとの内容を残して追記できる' },
  tags: ['サンプル', 'ファイル'],
  statementMarkdown: `## 【問題】
\`log.txt\` には、これまでの記録が1行に1件ずつ書かれています。標準入力から与えられる1行のメッセージ $M$ を、\`log.txt\` の最後に1行追加してください。もとの記録は消さずに残します。

そのあと、追加した後の記録の件数を標準出力に出力してください。

## 【入力形式】
\`\`\`
M
\`\`\`

## 【入力ファイル】
- \`log.txt\`：これまでの記録。1件もないとき（空のファイル）もある

## 【出力形式】
追加した後の記録の件数を1行に出力してください。

## 【出力するファイル】
- \`log.txt\`：もとの記録の後に $M$ を追加したもの

## 【制約】
- もとの記録は 0 件以上 100 件以下で、どの行も改行で終わる
- $M$ と各記録は、半角の英数字・記号・空白だけの文字列で、長さは 1 以上 100 以下。先頭と末尾は空白ではない
`,
  cases: [
    { input: 'logout', files: { 'log.txt': 'start\nlogin\n' }, isSample: true },
    { input: 'first record', files: { 'log.txt': '' } },
    { input: 'save data.txt', files: { 'log.txt': 'open data.txt\n' } },
    { input: 'the end', files: { 'log.txt': textOf(Array.from({ length: 100 }, (_, i) => `record ${i + 1}`)) } },
  ],
  solve: (input, files) => {
    const log = files['log.txt'] + input;
    return { stdout: String(linesOf(log).length), files: { 'log.txt': log } };
  },
  starter: {
    C: `#include <stdio.h>

int main(void) {
    char message[128];
    fgets(message, sizeof message, stdin);  // 行末の改行も入る
    // ここにコードを書く

    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() throws IOException {
    String message = IO.readln();
    // ここにコードを書く

}
`,
    JS: `const message = readline();
// ここにコードを書く
`,
    TS: `const message: string = readline();
// ここにコードを書く
`,
    PYTHON: `message = input()
# ここにコードを書く
`,
  },
  solution: {
    C: `#include <stdio.h>

int main(void) {
    char message[128];
    fgets(message, sizeof message, stdin);  // 行末の改行も入る
    FILE *out = fopen("log.txt", "a");
    if (out == NULL) {
        return 1;
    }
    fputs(message, out);
    fclose(out);

    FILE *in = fopen("log.txt", "r");
    if (in == NULL) {
        return 1;
    }
    char line[128];
    int count = 0;
    while (fgets(line, sizeof line, in) != NULL) {
        count++;
    }
    fclose(in);
    printf("%d\\n", count);
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() throws IOException {
    String message = IO.readln();
    Path log = Path.of("log.txt");
    Files.writeString(log, message + "\\n", StandardOpenOption.APPEND);
    IO.println(Files.readAllLines(log).size());
}
`,
    JS: `const message = readline();
fs.appendFileSync('log.txt', message + '\\n');
const lines = fs.readFileSync('log.txt', 'utf8').trimEnd().split('\\n');
print(lines.length);
`,
    TS: `const message: string = readline();
fs.appendFileSync('log.txt', message + '\\n');
const lines: string[] = fs.readFileSync('log.txt', 'utf8').trimEnd().split('\\n');
print(lines.length);
`,
    PYTHON: `message = input()
with open("log.txt", "a") as f:
    f.write(message + "\\n")
with open("log.txt") as f:
    print(len(f.readlines()))
`,
  },
};

export const VISIT_COUNTER: FileProblem = {
  title: '訪問カウンター',
  objective: { unit: 'ファイル', description: 'ファイルがない場合を考えて、値を読み込み、更新して保存できる' },
  tags: ['サンプル', 'ファイル', '条件分岐'],
  statementMarkdown: `## 【問題】
実行するたびに 1 ずつ増えるカウンターを作ります。これまでの回数は \`count.txt\` に保存されています。

- \`count.txt\` があれば、書かれている回数に 1 を足します。
- \`count.txt\` がなければ、今回が 1 回目です。

新しい回数を \`count.txt\` に保存し、標準出力にも出力してください。

## 【入力ファイル】
- \`count.txt\`：これまでの回数（整数1つ）。**ファイルがないこともある**

標準入力はありません。

## 【出力形式】
新しい回数を1行に出力してください。

## 【出力するファイル】
- \`count.txt\`：新しい回数を1行に書く

## 【入出力例】
\`count.txt\` に \`41\` と書かれているときは、\`count.txt\` を \`42\` に書き換え、\`42\` と出力します。

## 【制約】
- これまでの回数は 0 以上 $10^6$ 以下の整数

## 【考えてみよう】
- ないファイルを読もうとすると、何が起こるでしょうか。読む前、または読もうとしたときに、どうすれば確かめられるでしょうか。
- \`9\` を \`10\` に書き換えるとき、もとの内容は残るでしょうか、消えるでしょうか。
`,
  cases: [
    { files: { 'count.txt': '41\n' }, isSample: true },
    { isSample: true },
    { files: { 'count.txt': '0\n' } },
    { files: { 'count.txt': '9\n' } },
    { files: { 'count.txt': '999999\n' } },
  ],
  solve: (_, files) => {
    const count = String(Number(files['count.txt'] ?? 0) + 1);
    return { stdout: count, files: { 'count.txt': `${count}\n` } };
  },
  starter: {
    C: `#include <stdio.h>

int main(void) {
    int count = 0;
    // ここにコードを書く

    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() throws IOException {
    int count = 0;
    // ここにコードを書く

}
`,
    JS: `let count = 0;
// ここにコードを書く
`,
    TS: `let count: number = 0;
// ここにコードを書く
`,
    PYTHON: `count = 0
# ここにコードを書く
`,
  },
  solution: {
    C: `#include <stdio.h>

int main(void) {
    int count = 0;
    FILE *in = fopen("count.txt", "r");
    if (in != NULL) {  // ファイルがなければ NULL
        fscanf(in, "%d", &count);
        fclose(in);
    }
    count++;

    FILE *out = fopen("count.txt", "w");
    if (out == NULL) {
        return 1;
    }
    fprintf(out, "%d\\n", count);
    fclose(out);
    printf("%d\\n", count);
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() throws IOException {
    int count = 0;
    Path path = Path.of("count.txt");
    if (Files.exists(path)) {
        count = Integer.parseInt(Files.readString(path).trim());
    }
    count++;
    Files.writeString(path, count + "\\n");
    IO.println(count);
}
`,
    JS: `let count = 0;
if (fs.existsSync('count.txt')) {
  count = Number(fs.readFileSync('count.txt', 'utf8'));
}
count++;
fs.writeFileSync('count.txt', count + '\\n');
print(count);
`,
    TS: `let count: number = 0;
if (fs.existsSync('count.txt')) {
  count = Number(fs.readFileSync('count.txt', 'utf8'));
}
count++;
fs.writeFileSync('count.txt', count + '\\n');
print(count);
`,
    PYTHON: `count = 0
try:
    with open("count.txt") as f:
        count = int(f.read())
except FileNotFoundError:
    pass
count += 1
with open("count.txt", "w") as f:
    print(count, file=f)
print(count)
`,
  },
};

export const SALES_REPORT: FileProblem = {
  title: '売上の集計レポート',
  objective: { unit: 'ファイル', description: '1行に複数の項目があるファイルを読み、計算結果の一覧を書き出せる' },
  tags: ['サンプル', 'ファイル', '演算'],
  statementMarkdown: `## 【問題】
\`sales.txt\` には、売れた商品の名前・単価・個数が1行に1件ずつ書かれています。商品ごとの金額（単価 × 個数）と合計金額を \`report.txt\` に書き込んでください。

## 【入力ファイル】
- \`sales.txt\`：各行に \`商品名 単価 個数\`（空白区切り）

標準入力はありません。

## 【出力するファイル】
- \`report.txt\`：\`sales.txt\` と同じ順番で、各行に \`商品名 金額\` を書く。最後の行に \`TOTAL 合計金額\` を書く

標準出力には何も出力しません。

## 【入出力例】
\`sales.txt\` が次の内容のとき、

\`\`\`
apple 120 3
milk 200 1
\`\`\`

\`report.txt\` は次のようになります。

\`\`\`
apple 360
milk 200
TOTAL 560
\`\`\`

## 【制約】
- 行数は 1 以上 100 以下
- 商品名は半角英小文字だけの文字列で、長さは 1 以上 20 以下。同じ商品名が何度も出ることがある（まとめずに、1件ずつ書く）
- 単価は 1 以上 $10^4$ 以下、個数は 0 以上 100 以下の整数

## 【考えてみよう】
- 合計金額は全部の行を読むまで決まりません。金額の行はいつ書けばよいでしょうか。
- 全部の行を配列に覚えておく必要はあるでしょうか。
`,
  cases: [
    { files: { 'sales.txt': 'apple 120 3\nmilk 200 1\n' }, isSample: true },
    { files: { 'sales.txt': 'pen 100 0\n' } },
    { files: { 'sales.txt': 'egg 25 10\nbread 180 2\negg 25 6\n' } },
    { files: { 'sales.txt': 'abcdefghijklmnopqrst 10000 100\nx 1 1\n' } },
    { files: { 'sales.txt': textOf(Array.from({ length: 100 }, (_, i) => `item${'abcdefghij'[i % 10]} ${100 + i * 99} ${i + 1}`)) } },
  ],
  solve: (_, files) => {
    const amounts = linesOf(files['sales.txt']).map((line) => {
      const [name, price, count] = line.split(' ');
      return { name, amount: Number(price) * Number(count) };
    });
    const total = amounts.reduce((sum, a) => sum + a.amount, 0);
    return { files: { 'report.txt': textOf([...amounts.map((a) => `${a.name} ${a.amount}`), `TOTAL ${total}`]) } };
  },
  starter: {
    C: `#include <stdio.h>

int main(void) {
    char name[32];
    int price, count;
    // ここにコードを書く

    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() throws IOException {
    // ここにコードを書く

}
`,
    JS: `// ここにコードを書く
`,
    TS: `// ここにコードを書く
`,
    PYTHON: `# ここにコードを書く
`,
  },
  solution: {
    C: `#include <stdio.h>

int main(void) {
    char name[32];
    int price, count;
    FILE *in = fopen("sales.txt", "r");
    FILE *out = fopen("report.txt", "w");
    if (in == NULL || out == NULL) {
        return 1;
    }
    int total = 0;
    while (fscanf(in, "%31s %d %d", name, &price, &count) == 3) {
        int amount = price * count;
        fprintf(out, "%s %d\\n", name, amount);
        total += amount;
    }
    fprintf(out, "TOTAL %d\\n", total);
    fclose(in);
    fclose(out);
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() throws IOException {
    int total = 0;
    try (BufferedWriter out = Files.newBufferedWriter(Path.of("report.txt"))) {
        for (String line : Files.readAllLines(Path.of("sales.txt"))) {
            String[] parts = line.split(" ");
            int amount = Integer.parseInt(parts[1]) * Integer.parseInt(parts[2]);
            out.write(parts[0] + " " + amount + "\\n");
            total += amount;
        }
        out.write("TOTAL " + total + "\\n");
    }
}
`,
    JS: `const lines = fs.readFileSync('sales.txt', 'utf8').trimEnd().split('\\n');
let text = '';
let total = 0;
for (const line of lines) {
  const [name, price, count] = line.split(' ');
  const amount = Number(price) * Number(count);
  text += name + ' ' + amount + '\\n';
  total += amount;
}
text += 'TOTAL ' + total + '\\n';
fs.writeFileSync('report.txt', text);
`,
    TS: `const lines: string[] = fs.readFileSync('sales.txt', 'utf8').trimEnd().split('\\n');
let text: string = '';
let total: number = 0;
for (const line of lines) {
  const [name, price, count] = line.split(' ');
  const amount: number = Number(price) * Number(count);
  text += name + ' ' + amount + '\\n';
  total += amount;
}
text += 'TOTAL ' + total + '\\n';
fs.writeFileSync('report.txt', text);
`,
    PYTHON: `total = 0
with open("sales.txt") as fin, open("report.txt", "w") as fout:
    for line in fin:
        name, price, count = line.split()
        amount = int(price) * int(count)
        print(name, amount, file=fout)
        total += amount
    print("TOTAL", total, file=fout)
`,
  },
};

export const PASSED_LIST: FileProblem = {
  title: '合格者と不合格者に分ける',
  objective: { unit: 'ファイル', description: '条件によって、書き込むファイルを使い分けられる' },
  tags: ['サンプル', 'ファイル', '条件分岐'],
  statementMarkdown: `## 【問題】
\`scores.txt\` には、生徒の名前と点数が1行に1人ずつ書かれています。合格点 $B$ が標準入力から与えられるので、点数が $B$ **以上**の人の名前を \`passed.txt\` に、そうでない人の名前を \`failed.txt\` に書き込んでください。

そのあと、合格者の人数を標準出力に出力してください。

## 【入力形式】
\`\`\`
B
\`\`\`

## 【入力ファイル】
- \`scores.txt\`：各行に \`名前 点数\`（空白区切り）

## 【出力形式】
合格者の人数を1行に出力してください。

## 【出力するファイル】
- \`passed.txt\`：合格者の名前。1行に1人ずつ、\`scores.txt\` と同じ順番で書く
- \`failed.txt\`：不合格者の名前。書き方は \`passed.txt\` と同じ

書く人が1人もいないときも、**空のファイルを作ってください**。

## 【入出力例】
$B = 60$ で、\`scores.txt\` が次の内容のとき、

\`\`\`
sato 75
suzuki 48
tanaka 60
\`\`\`

\`passed.txt\` には \`sato\` と \`tanaka\`、\`failed.txt\` には \`suzuki\` を書き、\`2\` と出力します。

## 【制約】
- 人数は 1 以上 100 以下
- 名前は半角英小文字だけの文字列で、長さは 1 以上 20 以下
- 点数と $B$ は 0 以上 100 以下の整数

## 【考えてみよう】
- ちょうど合格点の人は、どちらのファイルに入るでしょうか。
- 全員が合格したとき、\`failed.txt\` は作られるでしょうか。ファイルはいつ作られるのかを考えてみましょう。
`,
  cases: [
    { input: '60', files: { 'scores.txt': 'sato 75\nsuzuki 48\ntanaka 60\n' }, isSample: true },
    { input: '0', files: { 'scores.txt': 'ito 0\nkato 100\n' } },
    { input: '100', files: { 'scores.txt': 'ito 99\nkato 0\nmori 50\n' } },
    { input: '80', files: { 'scores.txt': 'abe 80\n' } },
    {
      input: '55',
      files: { 'scores.txt': textOf(Array.from({ length: 100 }, (_, i) => `s${'abcdefghij'[Math.floor(i / 10)]}${'abcdefghij'[i % 10]} ${(i * 37) % 101}`)) },
    },
  ],
  solve: (input, files) => {
    const border = Number(input);
    const people = linesOf(files['scores.txt']).map((line) => line.split(' '));
    const passed = people.filter(([, score]) => Number(score) >= border);
    const failed = people.filter(([, score]) => Number(score) < border);
    const names = (list: string[][]) => textOf(list.map(([name]) => name));
    return { stdout: String(passed.length), files: { 'passed.txt': names(passed), 'failed.txt': names(failed) } };
  },
  starter: {
    C: `#include <stdio.h>

int main(void) {
    int border;
    scanf("%d", &border);
    // ここにコードを書く

    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() throws IOException {
    int border = Integer.parseInt(IO.readln().trim());
    // ここにコードを書く

}
`,
    JS: `const border = Number(readline());
// ここにコードを書く
`,
    TS: `const border: number = Number(readline());
// ここにコードを書く
`,
    PYTHON: `border = int(input())
# ここにコードを書く
`,
  },
  solution: {
    C: `#include <stdio.h>

int main(void) {
    int border;
    scanf("%d", &border);
    FILE *in = fopen("scores.txt", "r");
    FILE *passed = fopen("passed.txt", "w");
    FILE *failed = fopen("failed.txt", "w");
    if (in == NULL || passed == NULL || failed == NULL) {
        return 1;
    }
    char name[32];
    int score;
    int count = 0;
    while (fscanf(in, "%31s %d", name, &score) == 2) {
        if (score >= border) {
            fprintf(passed, "%s\\n", name);
            count++;
        } else {
            fprintf(failed, "%s\\n", name);
        }
    }
    fclose(in);
    fclose(passed);
    fclose(failed);
    printf("%d\\n", count);
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() throws IOException {
    int border = Integer.parseInt(IO.readln().trim());
    List<String> passed = new ArrayList<>();
    List<String> failed = new ArrayList<>();
    for (String line : Files.readAllLines(Path.of("scores.txt"))) {
        String[] parts = line.split(" ");
        if (Integer.parseInt(parts[1]) >= border) {
            passed.add(parts[0]);
        } else {
            failed.add(parts[0]);
        }
    }
    Files.write(Path.of("passed.txt"), passed);
    Files.write(Path.of("failed.txt"), failed);
    IO.println(passed.size());
}
`,
    JS: `const border = Number(readline());
const lines = fs.readFileSync('scores.txt', 'utf8').trimEnd().split('\\n');
let passed = '';
let failed = '';
let count = 0;
for (const line of lines) {
  const [name, score] = line.split(' ');
  if (Number(score) >= border) {
    passed += name + '\\n';
    count++;
  } else {
    failed += name + '\\n';
  }
}
fs.writeFileSync('passed.txt', passed);
fs.writeFileSync('failed.txt', failed);
print(count);
`,
    TS: `const border: number = Number(readline());
const lines: string[] = fs.readFileSync('scores.txt', 'utf8').trimEnd().split('\\n');
let passed: string = '';
let failed: string = '';
let count: number = 0;
for (const line of lines) {
  const [name, score] = line.split(' ');
  if (Number(score) >= border) {
    passed += name + '\\n';
    count++;
  } else {
    failed += name + '\\n';
  }
}
fs.writeFileSync('passed.txt', passed);
fs.writeFileSync('failed.txt', failed);
print(count);
`,
    PYTHON: `border = int(input())
count = 0
with open("scores.txt") as fin, open("passed.txt", "w") as passed, open("failed.txt", "w") as failed:
    for line in fin:
        name, score = line.split()
        if int(score) >= border:
            print(name, file=passed)
            count += 1
        else:
            print(name, file=failed)
print(count)
`,
  },
};

export const UPDATE_STOCK: FileProblem = {
  title: '在庫ファイルの更新',
  objective: { unit: 'ファイル', description: 'ファイルの内容を読み込み、一部を書き換えて同じファイルに保存できる' },
  tags: ['サンプル', 'ファイル', '配列'],
  statementMarkdown: `## 【問題】
\`stock.txt\` には、商品の名前と在庫の数が1行に1つずつ書かれています。商品名 $S$ と増減 $D$ が標準入力から与えられるので、\`stock.txt\` を次のように書き換えてください。

- $S$ が \`stock.txt\` にあれば、その在庫の数に $D$ を足します（$D$ が負なら減ります）。
- $S$ が \`stock.txt\` になければ、最後の行に \`S D\` を追加します。

ほかの商品の行と、行の順番は変えません。

## 【入力形式】
\`\`\`
S D
\`\`\`

## 【入力ファイル】
- \`stock.txt\`：各行に \`商品名 在庫の数\`（空白区切り）

## 【出力するファイル】
- \`stock.txt\`：書き換えた後の在庫

標準出力には何も出力しません。

## 【入出力例】
\`orange -2\` が与えられ、\`stock.txt\` が次の内容のとき、

\`\`\`
apple 10
orange 5
melon 1
\`\`\`

\`stock.txt\` を次のように書き換えます。

\`\`\`
apple 10
orange 3
melon 1
\`\`\`

## 【制約】
- \`stock.txt\` の行数は 1 以上 100 以下で、同じ商品名は2度出ない
- 商品名は半角英小文字だけの文字列で、長さは 1 以上 20 以下
- 在庫の数は 0 以上 $10^4$ 以下、$D$ は 0 でない $-10^4$ 以上 $10^4$ 以下の整数
- 書き換えた後の在庫の数は 0 以上になる

## 【考えてみよう】
- 読み終わる前に \`stock.txt\` を書き込み用に開くと、まだ読んでいない行はどうなるでしょうか。
- 商品が見つからなかったことは、いつ分かるでしょうか。
`,
  cases: [
    { input: 'orange -2', files: { 'stock.txt': 'apple 10\norange 5\nmelon 1\n' }, isSample: true },
    { input: 'grape 7', files: { 'stock.txt': 'apple 10\norange 5\n' }, isSample: true },
    { input: 'apple 90', files: { 'stock.txt': 'apple 10\norange 5\nmelon 1\n' } },
    { input: 'melon -10000', files: { 'stock.txt': 'apple 0\nmelon 10000\n' } },
    { input: 'apple 3', files: { 'stock.txt': 'pineapple 4\napples 8\n' } },
    {
      input: 'itemjj 1',
      files: { 'stock.txt': textOf(Array.from({ length: 100 }, (_, i) => `item${'abcdefghij'[Math.floor(i / 10)]}${'abcdefghij'[i % 10]} ${i * 100}`)) },
    },
  ],
  solve: (input, files) => {
    const [target, diff] = input.trim().split(' ');
    const stock = linesOf(files['stock.txt']).map((line) => line.split(' '));
    const row = stock.find(([name]) => name === target);
    if (row) row[1] = String(Number(row[1]) + Number(diff));
    else stock.push([target, diff]);
    return { files: { 'stock.txt': textOf(stock.map((r) => r.join(' '))) } };
  },
  starter: {
    C: `#include <stdio.h>
#include <string.h>

int main(void) {
    char target[32];
    int diff;
    scanf("%31s %d", target, &diff);
    // ここにコードを書く

    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() throws IOException {
    String[] input = IO.readln().trim().split(" ");
    String target = input[0];
    int diff = Integer.parseInt(input[1]);
    // ここにコードを書く

}
`,
    JS: `const [target, d] = readline().split(' ');
const diff = Number(d);
// ここにコードを書く
`,
    TS: `const [target, d] = readline().split(' ');
const diff: number = Number(d);
// ここにコードを書く
`,
    PYTHON: `target, diff = input().split()
diff = int(diff)
# ここにコードを書く
`,
  },
  solution: {
    C: `#include <stdio.h>
#include <string.h>

int main(void) {
    char target[32];
    int diff;
    scanf("%31s %d", target, &diff);

    // 先に全部の行を読み込む（追加する1行の分も用意する）
    char names[101][32];
    int counts[101];
    int n = 0;
    FILE *in = fopen("stock.txt", "r");
    if (in == NULL) {
        return 1;
    }
    while (n < 100 && fscanf(in, "%31s %d", names[n], &counts[n]) == 2) {
        n++;
    }
    fclose(in);

    int found = 0;
    for (int i = 0; i < n; i++) {
        if (strcmp(names[i], target) == 0) {
            counts[i] += diff;
            found = 1;
        }
    }
    if (!found) {
        strcpy(names[n], target);
        counts[n] = diff;
        n++;
    }

    FILE *out = fopen("stock.txt", "w");
    if (out == NULL) {
        return 1;
    }
    for (int i = 0; i < n; i++) {
        fprintf(out, "%s %d\\n", names[i], counts[i]);
    }
    fclose(out);
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() throws IOException {
    String[] input = IO.readln().trim().split(" ");
    String target = input[0];
    int diff = Integer.parseInt(input[1]);

    Path path = Path.of("stock.txt");
    List<String> result = new ArrayList<>();
    boolean found = false;
    for (String line : Files.readAllLines(path)) {
        String[] parts = line.split(" ");
        if (parts[0].equals(target)) {
            result.add(target + " " + (Integer.parseInt(parts[1]) + diff));
            found = true;
        } else {
            result.add(line);
        }
    }
    if (!found) {
        result.add(target + " " + diff);
    }
    Files.write(path, result);
}
`,
    JS: `const [target, d] = readline().split(' ');
const diff = Number(d);
const lines = fs.readFileSync('stock.txt', 'utf8').trimEnd().split('\\n');
let text = '';
let found = false;
for (const line of lines) {
  const [name, count] = line.split(' ');
  if (name === target) {
    text += name + ' ' + (Number(count) + diff) + '\\n';
    found = true;
  } else {
    text += line + '\\n';
  }
}
if (!found) {
  text += target + ' ' + diff + '\\n';
}
fs.writeFileSync('stock.txt', text);
`,
    TS: `const [target, d] = readline().split(' ');
const diff: number = Number(d);
const lines: string[] = fs.readFileSync('stock.txt', 'utf8').trimEnd().split('\\n');
let text: string = '';
let found: boolean = false;
for (const line of lines) {
  const [name, count] = line.split(' ');
  if (name === target) {
    text += name + ' ' + (Number(count) + diff) + '\\n';
    found = true;
  } else {
    text += line + '\\n';
  }
}
if (!found) {
  text += target + ' ' + diff + '\\n';
}
fs.writeFileSync('stock.txt', text);
`,
    PYTHON: `target, diff = input().split()
diff = int(diff)

# 先に全部の行を読み込む
with open("stock.txt") as f:
    stock = [line.split() for line in f]

found = False
for row in stock:
    if row[0] == target:
        row[1] = int(row[1]) + diff
        found = True
if not found:
    stock.append([target, diff])

with open("stock.txt", "w") as f:
    for name, count in stock:
        print(name, count, file=f)
`,
  },
};

export const MERGE_FILES: FileProblem = {
  title: '2つのファイルを合わせる',
  objective: { unit: 'ファイル', description: '2つのファイルを並行して読み、1つのファイルにまとめられる' },
  tags: ['サンプル', 'ファイル', 'アルゴリズム'],
  statementMarkdown: `## 【問題】
\`a.txt\` と \`b.txt\` には、それぞれ整数が**小さい順**に、1行に1つずつ書かれています。両方の整数をすべて合わせて、小さい順に \`merged.txt\` に書き込んでください。同じ整数が何度出ても、すべて書きます。

## 【入力ファイル】
- \`a.txt\`、\`b.txt\`：1行に1つの整数。**空のファイルのこともある**

標準入力はありません。

## 【出力するファイル】
- \`merged.txt\`：合わせた整数を、小さい順に1行に1つずつ書く

標準出力には何も出力しません。

## 【入出力例】
\`a.txt\` が \`1\`・\`4\`・\`9\`、\`b.txt\` が \`2\`・\`4\` のとき、\`merged.txt\` は次のようになります。

\`\`\`
1
2
4
4
9
\`\`\`

## 【制約】
- それぞれのファイルの整数の個数は 0 以上 500 以下（両方とも 0 個になることはない）
- それぞれの整数は $-10^6$ 以上 $10^6$ 以下

## 【考えてみよう】
- どちらのファイルも小さい順に並んでいます。次に書く整数の候補は、いつもいくつあるでしょうか。
- 片方のファイルを読み終わったとき、もう片方の残りはどうすればよいでしょうか。
`,
  cases: [
    { files: { 'a.txt': textOf([1, 4, 9]), 'b.txt': textOf([2, 4]) }, isSample: true },
    { files: { 'a.txt': '', 'b.txt': textOf([-3, 0, 8]) } },
    { files: { 'a.txt': textOf([5]), 'b.txt': '' } },
    { files: { 'a.txt': textOf([10, 20, 30]), 'b.txt': textOf([-1000000, 9, 100, 1000000]) } },
    {
      files: {
        'a.txt': textOf(Array.from({ length: 500 }, (_, i) => i * 3 - 700)),
        'b.txt': textOf(Array.from({ length: 500 }, (_, i) => i * 5 - 1200)),
      },
    },
  ],
  solve: (_, files) => {
    const all = [...linesOf(files['a.txt']), ...linesOf(files['b.txt'])].map(Number);
    return { files: { 'merged.txt': textOf(all.sort((x, y) => x - y)) } };
  },
  starter: {
    C: `#include <stdio.h>

int main(void) {
    // ここにコードを書く

    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() throws IOException {
    // ここにコードを書く

}
`,
    JS: `// ここにコードを書く
`,
    TS: `// ここにコードを書く
`,
    PYTHON: `# ここにコードを書く
`,
  },
  solution: {
    C: `#include <stdio.h>

int main(void) {
    FILE *a = fopen("a.txt", "r");
    FILE *b = fopen("b.txt", "r");
    FILE *out = fopen("merged.txt", "w");
    if (a == NULL || b == NULL || out == NULL) {
        return 1;
    }
    int x, y;
    int hasX = fscanf(a, "%d", &x) == 1;
    int hasY = fscanf(b, "%d", &y) == 1;
    while (hasX || hasY) {
        // y が残っていないか、x のほうが小さい（または同じ）なら x を書く
        if (!hasY || (hasX && x <= y)) {
            fprintf(out, "%d\\n", x);
            hasX = fscanf(a, "%d", &x) == 1;
        } else {
            fprintf(out, "%d\\n", y);
            hasY = fscanf(b, "%d", &y) == 1;
        }
    }
    fclose(a);
    fclose(b);
    fclose(out);
    return 0;
}
`,
    JAVA: `${JAVA_HEAD}void main() throws IOException {
    try (BufferedReader a = Files.newBufferedReader(Path.of("a.txt"));
         BufferedReader b = Files.newBufferedReader(Path.of("b.txt"));
         BufferedWriter out = Files.newBufferedWriter(Path.of("merged.txt"))) {
        String x = a.readLine();
        String y = b.readLine();
        while (x != null || y != null) {
            // y が残っていないか、x のほうが小さい（または同じ）なら x を書く
            if (y == null || (x != null && Integer.parseInt(x) <= Integer.parseInt(y))) {
                out.write(x + "\\n");
                x = a.readLine();
            } else {
                out.write(y + "\\n");
                y = b.readLine();
            }
        }
    }
}
`,
    JS: `function readNumbers(name) {
  const text = fs.readFileSync(name, 'utf8').trim();
  return text === '' ? [] : text.split('\\n').map(Number);
}

const a = readNumbers('a.txt');
const b = readNumbers('b.txt');
let text = '';
let i = 0;
let j = 0;
while (i < a.length || j < b.length) {
  // b が残っていないか、a のほうが小さい（または同じ）なら a を書く
  if (j >= b.length || (i < a.length && a[i] <= b[j])) {
    text += a[i] + '\\n';
    i++;
  } else {
    text += b[j] + '\\n';
    j++;
  }
}
fs.writeFileSync('merged.txt', text);
`,
    TS: `function readNumbers(name: string): number[] {
  const text: string = fs.readFileSync(name, 'utf8').trim();
  return text === '' ? [] : text.split('\\n').map(Number);
}

const a: number[] = readNumbers('a.txt');
const b: number[] = readNumbers('b.txt');
let text: string = '';
let i = 0;
let j = 0;
while (i < a.length || j < b.length) {
  // b が残っていないか、a のほうが小さい（または同じ）なら a を書く
  if (j >= b.length || (i < a.length && a[i] <= b[j])) {
    text += a[i] + '\\n';
    i++;
  } else {
    text += b[j] + '\\n';
    j++;
  }
}
fs.writeFileSync('merged.txt', text);
`,
    PYTHON: `with open("a.txt") as a, open("b.txt") as b, open("merged.txt", "w") as out:
    x = a.readline()
    y = b.readline()
    while x or y:
        # y が残っていないか、x のほうが小さい（または同じ）なら x を書く
        if not y or (x and int(x) <= int(y)):
            out.write(x)
            x = a.readline()
        else:
            out.write(y)
            y = b.readline()
`,
  },
};
