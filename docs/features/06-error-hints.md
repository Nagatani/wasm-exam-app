# 6. エラーメッセージの読み方（日本語の説明）

## 何が変わったか

コンパイルエラーや実行時エラーのメッセージの下に、「**エラーメッセージの読み方**」として、意味と確認する場所を日本語で表示するようにしました。

- 表示する場所：
  - 試験・演習の解答画面で「実行」「提出」がコンパイルエラーになったとき（エラーメッセージの下）
  - 「自由入力で実行」のコンパイルエラーと、エラー出力（実行時エラー）の下
- 元のエラーメッセージはこれまでどおりそのまま表示します。説明はその補足です。
- 1つのメッセージにつき最大3件。最初に出たエラーから順に、同じ説明は1回だけ表示します。
- 当てはまる説明がないときは何も表示しません。

主な対象（`src/lib/errorHints.ts` に一覧があります）：

| 言語 | メッセージの例 | 表示する説明の例 |
|---|---|---|
| C | `expected ';'` | 「;」（セミコロン）が足りないようです。表示された行か、その1つ前の行の文の終わりを確認してください。 |
| C | `call to undeclared library function 'printf'` | 関数「printf」が見つかりません。関数名のつづりと、必要な #include（printf・scanf なら #include <stdio.h>）があるかを確認してください。 |
| C | `use of undeclared identifier 'sum'` / `undefined symbol: main` / 括弧の対応 / 書式指定と型の不一致 / 全角文字 | 宣言・つづり・括弧・%d と %f などを確認するよう案内 |
| Java | `';' expected` / `cannot find symbol`（`symbol: class string`） / `reached end of file while parsing` / `possible lossy conversion from double to int` / `illegal character: '；'` など | セミコロン、見つからない名前（「string」（クラス））、大文字・小文字、} の不足、型の違い、全角文字 |
| Python | `IndentationError` / `expected ':'` / `NameError` / `can only concatenate str (not "int") to str` / `invalid literal for int()` / `EOFError` / `IndexError` など | インデント、コロン、つづり、input() は文字列であること、split() での分割、入力の行数、添字の範囲 |
| JavaScript / TypeScript | `Invalid or unexpected token` / `Unexpected token` / `Unexpected end of input` / `ReferenceError: x is not defined` / `Cannot read properties of undefined` など | 全角文字・引用符、記号の過不足、括弧の対応、宣言、入力の読み方 |

メッセージの文言は、judge コンテナの clang 16・javac（JDK 24）・Pyodide（Python 3.13）・V8/sucrase で実際に出力させて確かめてから規則にしました。

### なぜ入れたか

AI のエラー説明は演習モードのみで、ブラウザごとにオンにする必要があり、モデルのダウンロードも要ります。この機能は**試験でも使え、ダウンロードも不要**です。初心者がよく出すエラーについて、英語のメッセージを読み解く手助けをします。

### 練習の記録への影響

ありません。

- 説明は、メッセージの意味と「どこを確認するか」だけを示す決まった文です。**修正後のコードは示しません**（AI を使わないので、答えに近づきすぎることもありません）。
- 表示するだけで、コードには触れません。

## 変更したファイル

| ファイル | 変更内容 |
|---|---|
| `src/lib/errorHints.ts`（新規） | 言語ごとの規則（正規表現 → 説明文）と、メッセージから説明を最大3件取り出す `explainErrorMessage()` |
| `src/lib/errorHints.test.ts`（新規） | 単体テスト。各言語の代表的なメッセージ（実際の clang 16 の出力を含む）、重複の除去、件数の上限 |
| `src/components/ErrorHints.tsx`（新規） | 「エラーメッセージの読み方」の枠。当てはまらなければ何も表示しない |
| `src/pages/StudentTaskPage.tsx` / `src/pages/PracticeTaskPage.tsx` | コンパイルエラーの表示の下に `ErrorHints` を追加 |
| `src/components/CustomInputRunner.tsx` | 自由入力で実行のコンパイルエラーとエラー出力の下に `ErrorHints` を追加 |
| `e2e/exam-flow.spec.ts` | 試験の構文エラーで説明が出ること、自由入力で実行の `ReferenceError` で説明が出ることを確認 |

サーバー・DB の変更はありません。

## 確認方法

- 単体テスト：`npm run test:frontend`
- E2E：`npm run test:e2e`
- 画面：C の問題で `printf` を `#include` なしで使って実行すると、エラーメッセージの下に「#include <stdio.h>」を確認するよう説明が出る。

## 規則を足すとき

`src/lib/errorHints.ts` の言語ごとの配列に `{ pattern, hint }` を足し、`errorHints.test.ts` に実際のメッセージを使ったテストを1行足してください。説明文には「直し方の答え（書くべきコード）」ではなく、「意味」と「確認する場所」を書きます。
