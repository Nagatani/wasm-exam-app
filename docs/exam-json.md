# 試験・演習の JSON 形式（`wasm-exam/v2`）と、ほかのシステムからの取り込み

試験・演習を書き出し・取り込みする JSON ファイルの定義と、ほかのシステムの問題をこの形に変換するための資料です。

- 書き出し：「試験・演習」の一覧の「エクスポート」（問題タブの「…」→「試験をJSONエクスポート」からも同じ画面が開きます）
- 取り込み：「試験・演習」の一覧の「インポート」
- 画面の使い方は[教員向けの手引き](./teacher-guide.md)、言語ごとの入出力の書き方は[対応言語ガイド](./languages.md)にあります。
- プログラムで検査するための JSON Schema が [`exam-json.schema.json`](./exam-json.schema.json) にあります。

> 解答例・非公開のテストケース・開始の合言葉などがそのまま入るファイルです（書き出すときに外すこともできます）。生徒の手に渡らないように扱ってください。

## 取り込みの流れ

1. 元のシステムの問題を、この資料の形の JSON ファイル（UTF-8）に変換する。
2. まず1〜2問だけのファイルを取り込んで、見え方と採点を確かめる。
3. 「インポート」の画面でファイルを選ぶ。形が正しければ、中の試験・演習が一覧になる。
4. 取り込むものと内容を選び、クラス・日程・制限時間などを画面で直して、「取り込む」を押す（ここで初めて登録される）。
5. 非公開のまま「全問題の解答例を一括検証」と「公開前チェック」を確認し、公開する。

クラス・日程・公開ステータスは画面で決められるので、変換で用意するのは**問題とテストケースが中心**です。書き出したファイルを1つ見ると、実際の形が分かります。

## いちばん小さい例

```json
{
  "format": "wasm-exam/v2",
  "exams": [
    {
      "exam": { "title": "第1回 演習", "mode": "PRACTICE" },
      "tasks": [
        {
          "title": "2倍",
          "statementMarkdown": "整数 n を読み取り、2倍にして出力してください。",
          "language": "PYTHON",
          "starterCode": null,
          "points": 10,
          "comparisonMode": "TRIM_TRAILING_WS",
          "floatTolerance": 0.000001,
          "allowPartialCredit": false,
          "testCases": [
            { "input": "3\n", "expectedOutput": "6\n", "isSample": true }
          ],
          "solutions": []
        }
      ]
    }
  ]
}
```

## 項目の定義

ファイル全体は次の形です。

```json
{
  "format": "wasm-exam/v2",
  "exams": [
    {
      "exam": { "title": "第1回 小テスト", "mode": "EXAM", "timeLimitMinutes": 30 },
      "objectives": [{ "unit": "入出力", "description": "整数を読み取って計算できる" }],
      "tasks": [
        {
          "title": "2つの整数の和",
          "statementMarkdown": "2つの整数を読み取り、和を出力してください。",
          "language": "PYTHON",
          "starterCode": null,
          "points": 10,
          "comparisonMode": "TRIM_TRAILING_WS",
          "floatTolerance": 0.000001,
          "allowPartialCredit": false,
          "objectiveIndex": 0,
          "testCases": [
            { "input": "1 2\n", "expectedOutput": "3\n", "isSample": true },
            { "input": "-5 5\n", "expectedOutput": "0\n", "isSample": false }
          ],
          "solutions": [{ "language": "PYTHON", "code": "print(sum(map(int, input().split())))" }]
        }
      ]
    }
  ],
  "images": []
}
```

| 項目 | 値 | 省略時 |
|---|---|---|
| `format` | `"wasm-exam/v2"` | 必須 |
| `exams` | 試験・演習の配列（1〜200件） | 必須 |
| `exams[].exam` | 設定 | 必須 |
| `exams[].objectives` | 学習のねらい（30件まで） | `[]` |
| `exams[].tasks` | 問題（200問まで。並びが問題の順番） | 必須（空でもよい） |
| `images` | 画像 | なし |

知らない項目は無視します。`"$schema": "./exam-json.schema.json"` を足しておくと、VS Code などで入力の補助が効きます。

### `exam`：設定

必須は `title` と、試験モードの `timeLimitMinutes` だけです。

| 項目 | 値 | 省略時 | 画面の項目 |
|---|---|---|---|
| `title` | 文字列 | 必須 | タイトル |
| `description` | 文字列 / `null` | `null` | 説明・受験前の連絡 |
| `mode` | `EXAM` / `PRACTICE` | `EXAM` | モード（試験 / 演習） |
| `status` | `DRAFT` / `PUBLISHED` | `DRAFT` | 公開ステータス ※ |
| `course` | `{ "name", "term" }` / `null` | `null` | クラス ※ |
| `defaultLanguage` | `C` / `JAVA` / `JS` / `TS` / `PYTHON` | `C` | 既定の解答言語 |
| `opensAt` | 日時 / `null` | `null` | 公開開始日時 |
| `editorCompletion` | 真偽値 | `true` | 入力補完 |
| `timeLimitMinutes` | 1〜10080 | （試験は必須） | 制限時間（試験のみ） |
| `maxAttempts` | 1〜100 / `null`（無制限） | `1` | 受験可能回数（試験のみ） |
| `closesAt` | 日時 / `null` | `null` | 受付終了日時（試験のみ） |
| `startCode` | 50文字まで / `null` | `null` | 開始の合言葉（試験のみ） |
| `isTrial` | 真偽値 | `false` | お試し試験（試験のみ） |
| `shuffleTasks` | 真偽値 | `false` | 問題の順番を生徒ごとに変える（試験のみ） |
| `practiceDuringExam` | 真偽値 | `false` | 受験中も演習などを開ける（試験のみ） |
| `scoresHeld` | 真偽値 | `false` | 返却するまで得点を見せない（試験のみ） |
| `resultsReleased` | 真偽値 | `false` | 結果の詳細を公開（試験のみ）※ |
| `solutionsReleased` | 真偽値 | `false` | 解答例も公開（試験のみ）※ |
| `dueAt` | 日時 / `null` | `null` | 目安の期限（演習のみ） |

- 日時は `2027-04-10T00:00:00.000Z` のような ISO 8601 の文字列です（`Z` は協定世界時。日本時間なら `2027-04-10T09:00:00+09:00` とも書けます）。
- モードに関係のない項目は、取り込むときに捨てます。
- ※ インポートの画面では、`status` は非公開、`resultsReleased` と `solutionsReleased` はオフに直した状態から始まります。`course` は同じ名前（同じ名前が複数あれば学期も同じもの）のクラスを選びます。どれも画面で変えられます。

### `tasks`：問題

「必須」のないものは省略できます。

| 項目 | 値 | 省略時 | 画面の項目 |
|---|---|---|---|
| `title` | 文字列 | 必須 | タイトル |
| `statementMarkdown` | 文字列（Markdown） | 必須 | 問題文 |
| `language` | `C` / `JAVA` / `JS` / `TS` / `PYTHON` | 必須 | 解答言語 |
| `starterCode` | 文字列 / `null` | 必須 | 初期テンプレートコード |
| `points` | 0〜10000 の整数 | 必須 | 配点 |
| `comparisonMode` | `EXACT` / `TRIM_TRAILING_WS` / `IGNORE_BLANK_LINES` / `FLOAT` / `IGNORE_CASE` | 必須 | 出力の比較方法 |
| `floatTolerance` | 0より大きい数値 | 必須 | 許容誤差（`FLOAT` のときだけ使うが、常に必要。ふだんは `0.000001`） |
| `allowPartialCredit` | 真偽値 | 必須 | 部分点 |
| `testCases` | 配列 | 必須 | テストケース |
| `solutions` | `[{ "language", "code" }]` | 必須 | 解答例（言語ごとに1つ） |
| `wrongAnswers` | `[{ "note", "code" }]`（5件まで） | `[]` | 誤答例 |
| `tags` | 文字列の配列 | `[]` | タグ |
| `isPublic` | 真偽値 | `false` | 問題バンクで公開 |
| `objectiveIndex` | `objectives` の位置（0から）/ `null` | `null` | 学習のねらい |
| `aiHintEnabled` / `aiHintMaxStage` | 真偽値 / 1〜3 | `false` / `2` | AIヒント（演習のみ） |
| `explanationMarkdown` | 文字列（Markdown） | `""` | 正解した生徒に見せる解説（演習のみ） |
| `solutionAfterSolved` | 真偽値 | `false` | 正解した生徒に解答例も見せる（演習のみ） |

`testCases` の各要素：

| 項目 | 値 | 省略時 |
|---|---|---|
| `input` / `expectedOutput` | 文字列 | 必須 |
| `isSample` | 真偽値（生徒に期待出力を見せるか） | 必須 |
| `order` | 0以上の整数。小さい順に並べる | 書いた順 |
| `timeLimitMs` / `memoryLimitMb` | 整数（Java だけが使う。範囲外の値は範囲内に直す） | `2000` / `128` |

### `objectives`：学習のねらい

`[{ "unit": "条件分岐", "description": "…できる" }]`。`unit`（単元）は40文字まで（省略時は空）、`description` は必須で500文字まで。教員にだけ見えます。

### `images`：画像

`[{ "name": "fig1.png", "data": "（Base64）" }]`。問題文・解説・試験の説明に `![図](/uploads/fig1.png)` と書くと、`name` が `fig1.png` の画像が使われます。

- 取り込んだサーバーに新しい名前で保存し直し、本文の参照も書き換えます。`name` はファイルの中で重ならなければ何でもかまいません（空白・かっこ・引用符・`<`・`>`・`?`・`#` は使えません）。
- PNG / JPEG / GIF / WebP。1枚5MB、合計30MB、500枚まで。
- `data` には Base64 の本体だけを入れます（`data:image/png;base64,` は付けません）。
- 本文から参照していない画像は保存しません。参照した画像が足りないときは、取り込みの後に枚数を表示します。

### 大きさの上限

| 対象 | 上限 | 超えたとき |
|---|---|---|
| ファイル全体 | 50MB | 取り込めない |
| 解答例・誤答例のコード | 1つ 200,000 バイト | 誤答例は取り込めない。解答例は取り込めるが、検証できない |
| 1問のテストケースの入力の合計 | 1.5MB | 取り込めるが、採点できない（公開前チェックに出る） |
| 1つのテストケースの期待される出力 | 64KB | 取り込めるが、正解にならない（公開前チェックに出る） |

Nginx などのリバースプロキシを使っているときは、そちらの本文サイズの上限も関係します。

## ほかのシステムから変換するとき

### 向いているもの・向かないもの

このシステムの問題は、「**標準入力を読み、標準出力に答えを出すプログラムを書く**」形だけです。次のものは、そのままでは移せません。

- 選択式・記述式・穴埋めの問題
- 関数やクラスだけを書かせて、テストコードで調べる問題（標準入出力を使う形に直す必要があります）
- 複数ファイルの提出、ファイルの読み書き、外部ライブラリを使う問題
- 正解が何通りもあり、専用の判定プログラムで調べる問題（誤差の許容だけなら `FLOAT` が使えます）
- 実行時間やメモリの制限を変える問題（変えられるのは Java だけ）

生徒の成績・提出・アカウントは、このファイルでは移せません。アカウントは[クラス管理の名簿登録](./teacher-guide.md)を使ってください。

### 対応の考え方

| 元のシステムによくある項目 | 移し先 |
|---|---|
| 大会・課題・小テストなどのまとまり | `exams` の1件 |
| 時間制限のある試験 / 何度でも出せる課題 | `mode` の `EXAM` / `PRACTICE` |
| 提出期限 | 試験は `closesAt`、演習は `dueAt`（過ぎても提出できる目安） |
| 科目・グループ | `course`（名前で探す。クラスは先に作っておく） |
| 問題文（HTML・Word など） | `statementMarkdown`（Markdown に直す） |
| 入力例・出力例 | `testCases` の `isSample: true` |
| 隠しテスト | `testCases` の `isSample: false` |
| テストごとの配点 | 移せない。`allowPartialCredit: true` にすると、通った数の割合で点が付く |
| 複数の言語で解答できる問題 | 1問に1言語。言語ごとに別の問題にする |
| 模範解答 | `solutions`（`language` は問題と同じもの） |
| 難易度・分野 | `tags` |
| 問題の ID や作成者 | 入らない（必要なら `tags` に書く） |

### 気をつけること

- **値の型**：`"points": "10"` のような文字列は受け付けません。真偽値も `true` / `false` で書きます（`0` / `1` は不可）。
- **改行**：文字列の中の改行は `\n` です。`\r\n` は、テストケースでは取り込むときに `\n` へ直します。入力の最後にも改行を付けておくのが無難です。
- **比較方法**：迷ったら `TRIM_TRAILING_WS`（行末の空白と末尾の空行を無視）にします。`EXACT` は途中の行の行末の空白も区別します。違いは[採点のルール](./languages.md#採点のルール)にあります。
- **問題文**：HTML のタグは、効かずにそのまま文字として表示されます。使えるのは見出し・箇条書き・表・コード・引用・リンク・画像・数式（`$…$`、`$$…$$`）です。
- **画像**：`images` に入れて `/uploads/名前` で参照します。`data:` の URL や相対パスの画像は表示されません。ほかのサイトの画像は、設定によって表示されないことがあります。
- **JavaScript / TypeScript**：`process.stdin` や `require` は使えません。`readline()` で読みます。Node.js 向けの解答例・初期コードは書き換えが必要です。
- **Java**：クラス名は `Main` にします（`public class Solution` などはコンパイルエラー）。
- **C**：`long` は4バイトです。大きな整数を扱う解答例は `long long` に直します。
- **日時**：時差を必ず付けます（`2027-04-10T09:00:00+09:00`）。付けないとサーバーの時計の地域として読まれます。
- **二重の取り込み**：同じファイルを2回取り込むと、2組できます。同じ問題かどうかは調べません。

### 変換プログラムの例

問題ごとのフォルダに `statement.md`・`solution.py`・`sample/*.in`・`sample/*.out`・`secret/*.in`・`secret/*.out` がある場合の例です（Python の標準ライブラリだけで動きます）。

```python
import json
import sys
from pathlib import Path

LANGUAGE, SOLUTION = "PYTHON", "solution.py"


def read(path):
    return path.read_text(encoding="utf-8-sig")


def test_cases(folder, is_sample):
    return [
        {
            "input": read(path),
            "expectedOutput": read(path.with_suffix(".out")),
            "isSample": is_sample,
        }
        for path in sorted(folder.glob("*.in"))
    ]


def task(folder):
    solution = folder / SOLUTION
    return {
        "title": folder.name,
        "statementMarkdown": read(folder / "statement.md"),
        "language": LANGUAGE,
        "starterCode": None,
        "points": 10,
        "comparisonMode": "TRIM_TRAILING_WS",
        "floatTolerance": 0.000001,
        "allowPartialCredit": False,
        "testCases": test_cases(folder / "sample", True) + test_cases(folder / "secret", False),
        "solutions": [{"language": LANGUAGE, "code": read(solution)}] if solution.exists() else [],
    }


root, title, output = Path(sys.argv[1]), sys.argv[2], Path(sys.argv[3])
tasks = [task(folder) for folder in sorted(root.iterdir()) if (folder / "statement.md").exists()]
exam = {"exam": {"title": title, "mode": "PRACTICE"}, "tasks": tasks}
data = {"format": "wasm-exam/v2", "exams": [exam]}
output.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
print(f"{len(tasks)}問を書き出しました")
```

```bash
python3 convert.py ./problems "第1回 演習" exams.json
```

## 正しいか確かめる

- **インポートの画面で読み込む**のがいちばん確実です。「取り込む」を押すまで何も登録しません。
- 間違いは、最初の1つだけを「2件目の試験・演習の3問目：配点（points）の形式が正しくありません。」のように表示します。直して読み込み直すと、次の間違いが出ます。
- 変換プログラムの中で調べるときは JSON Schema を使います（例：`pip install check-jsonschema` の後、`check-jsonschema --schemafile exam-json.schema.json exams.json`）。すべての間違いが一度に分かります。次の3つは JSON Schema では調べません：`objectiveIndex` が `objectives` の範囲内か、`solutions` に同じ言語が2つないか、画像の中身。
- 形が正しくても、テストケースの期待される出力が正しいとは限りません。取り込んだ後に「全問題の解答例を一括検証」で確かめてください。

## 画面を使わずに取り込む（API）

何度も取り込むときは、教員のアカウントで API を直接呼べます。画面と同じ検査をします。

| 手順 | リクエスト | 内容 |
|---|---|---|
| 1 | `POST /api/auth/login` | `{ "studentNumber", "password" }`。応答の Cookie を以後のリクエストに付ける |
| 2 | `POST /api/exams/import/check` | 本文はファイルの中身。`{ "exams": [{ "settings", "course", "tasks", … }] }` が返る。何も登録しない |
| 3 | `GET /api/courses` | クラスの `id` を調べる（クラスを指定するとき） |
| 4 | `POST /api/exams/import` | `{ "file", "exams": [{ "index", "settings" }], "parts", "publicTasks" }`。201 と `{ "exams", "missingImages" }` が返る |

- `file` はファイルの中身、`index` は `file.exams` の位置（0から）です。`exams` に書かなかったものは取り込みません。
- **設定は `settings` のものだけを使い、ファイルの `exam` は見ません。** 省略した項目は上の表の「省略時」の値になるので、手順2で返る `settings` を直して送ってください。形は `exam` と同じですが、クラスは `course` ではなく `courseId`（`id`、なければ `null`）で指定します。
- 画面と違い、`status` などは自動では直しません。`"status": "PUBLISHED"` を送ると、すぐに公開されます。
- `parts` は問題のうち取り込む内容で、省略するとすべて取り込みます。使える値は、下の表の `hiddenTests` から `bank` までです。
- `publicTasks` を `true` にすると、`isPublic` を引き継ぎます。
- 1件でも失敗すると、全部を登録しません。形の間違いは 400、大きすぎるときは 413 で、`{ "error" }` に理由が入ります。
- 書き出しは `POST /api/exams/export`（`{ "examIds": [ … ], "parts": [ … ] }`）です。`parts` は書き出す内容で、省略するとすべて入ります。外したものは、上の表の「省略時」の値になります（形式は変わりません）。

| `parts` の値 | 入るもの |
|---|---|
| `course` / `schedule` / `startCode` | クラス / `opensAt`・`closesAt`・`dueAt` / 開始の合言葉 |
| `release` | `status`・`scoresHeld`・`resultsReleased`・`solutionsReleased` |
| `options` | `editorCompletion`・`practiceDuringExam`・`shuffleTasks`・`isTrial` |
| `hiddenTests` | `isSample` が `false` のテストケース |
| `solutions` / `wrongAnswers` | 解答例 / 誤答例 |
| `explanations` | `explanationMarkdown`・`solutionAfterSolved` |
| `objectives` | `objectives` と `objectiveIndex` |
| `aiHints` / `bank` / `images` | `aiHintEnabled`・`aiHintMaxStage` / `tags`・`isPublic` / 画像 |

## 入らないもの

- 作成者・共同担当者（取り込んだ教員が作成者になります）
- 生徒の受験・提出・成績、時間延長などの個別の対応、受験中の連絡

## ほかの形式

- 以前の `wasm-exam/v1`（1つのファイルに試験1件。日程・クラス・公開の設定なし）も、そのまま読み込めます。
- 問題1つだけのファイルは `wasm-exam-task/v1` です（`{ "format", "tasks": [ … ], "images" }`。`tasks` の中身は上と同じ）。試験詳細の「問題バンクから追加」から取り込み、問題バンクでは常に非公開になります。
