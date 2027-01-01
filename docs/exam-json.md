# 試験・演習の JSON 形式（`wasm-exam/v2`）

試験・演習を書き出し・取り込みする JSON ファイルの、項目ごとの定義と API の資料です。ほかのシステムの問題を移す手順は[ほかのシステムからのデータ取り込み](./data-import.md)にあります。

- 書き出し：メニューの「エクスポート」（問題タブの「…」→「試験をJSONエクスポート」からも同じ画面が開きます）
- 取り込み：メニューの「インポート」
- 画面の使い方は[教員向けの手引き](./teacher-guide.md)、言語ごとの入出力の書き方は[対応言語ガイド](./languages.md)にあります。
- プログラムで検査するための JSON Schema が [`exam-json.schema.json`](./exam-json.schema.json) にあります。

> 解答例・非公開のテストケース・開始の合言葉などがそのまま入るファイルです（書き出すときに外すこともできます）。生徒の手に渡らないように扱ってください。

クラス・日程・公開ステータスは取り込むときに画面で決められるので、用意するのは**問題とテストケースが中心**です。書き出したファイルを1つ見ると、実際の形が分かります。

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
| `files` / `expectedFiles` | 入力ファイル／プログラムが書くはずのファイル（Java と Python だけ）。`[{ "name": "data.txt", "content": "1\n2\n" }]` の形で、それぞれ5個まで、1個 64KB まで。`name` は相対パス（`data/in.txt` も可） | `[]` |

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
