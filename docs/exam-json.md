# 試験・演習の JSON 形式（`wasm-exam/v2`）

「試験・演習」の一覧の「エクスポート」や、問題タブの「…」→「試験をJSONエクスポート」が書き出し、「＋ 新規作成」→「JSONからインポート」が読み込むファイルの定義です。使い方は[教員向けの手引き](./teacher-guide.md)にあります。手書きや別のツールで作ったファイルも、この形なら取り込めます。

- 1つのファイルに、試験と演習を合わせて200件まで入ります。
- 取り込みは最大 50MB、画像は合計 30MB までです。
- 知らない項目は無視します。形が違うときは、「2件目の試験・演習の3問目：配点（points）…」のように場所を示して、何も登録しません。
- **解答例・非公開のテストケース・開始の合言葉がそのまま入ります。** 生徒の手に渡らないように扱ってください。

## 全体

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

`exams` の各要素は、`exam`（設定）・`objectives`（学習のねらい、30件まで）・`tasks`（問題、200問まで。並びが問題の順番）です。

## `exam`：設定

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

## `tasks`：問題

「必須」のないものは省略できます。

| 項目 | 値 | 省略時 | 画面の項目 |
|---|---|---|---|
| `title` | 文字列 | 必須 | タイトル |
| `statementMarkdown` | 文字列（Markdown） | 必須 | 問題文 |
| `language` | `C` / `JAVA` / `JS` / `TS` / `PYTHON` | 必須 | 解答言語 |
| `starterCode` | 文字列 / `null` | 必須 | 初期テンプレートコード |
| `points` | 0以上の整数 | 必須 | 配点 |
| `comparisonMode` | `EXACT` / `TRIM_TRAILING_WS` / `IGNORE_BLANK_LINES` / `FLOAT` / `IGNORE_CASE` | 必須 | 出力の比較方法 |
| `floatTolerance` | 数値 | 必須 | 許容誤差（`FLOAT` のときだけ使う） |
| `allowPartialCredit` | 真偽値 | 必須 | 部分点 |
| `testCases` | 配列 | 必須 | テストケース |
| `solutions` | `[{ "language", "code" }]` | 必須 | 解答例（言語ごとに1つ） |
| `wrongAnswers` | `[{ "note", "code" }]`（5件まで） | `[]` | 誤答例 |
| `tags` | 文字列の配列 | `[]` | タグ |
| `isPublic` | 真偽値 | `false` | 問題バンクで公開 |
| `objectiveIndex` | `objectives` の位置（0から）/ `null` | `null` | 学習のねらい |
| `aiHintEnabled` / `aiHintMaxStage` | 真偽値 / 1〜3 | `false` / `2` | AIヒント |
| `explanationMarkdown` | 文字列（Markdown） | `""` | 正解した生徒に見せる解説 |
| `solutionAfterSolved` | 真偽値 | `false` | 正解した生徒に解答例も見せる |

`testCases` の各要素：

| 項目 | 値 | 省略時 |
|---|---|---|
| `input` / `expectedOutput` | 文字列 | 必須 |
| `isSample` | 真偽値（生徒に期待出力を見せるか） | 必須 |
| `order` | 0以上の整数。小さい順に並べる | 書いた順 |
| `timeLimitMs` / `memoryLimitMb` | 整数（Java だけが使う。範囲外の値は範囲内に直す） | `2000` / `128` |

## `images`：画像

`[{ "name": "….png", "data": "（Base64）" }]`。問題文・解説・試験の説明の `/uploads/….png` が指す画像です。取り込んだサーバーに保存し直し、本文の参照も書き換えます。

## 入らないもの

- 作成者・共同担当者（取り込んだ教員が作成者になります）
- 生徒の受験・提出・成績、時間延長などの個別の対応、受験中の連絡

## ほかの形式

- 以前の `wasm-exam/v1`（1つのファイルに試験1件。日程・クラス・公開の設定なし）も、そのまま読み込めます。
- 問題1つだけのファイルは `wasm-exam-task/v1` です（`{ "format", "tasks": [ … ], "images" }`。`tasks` の中身は上と同じ）。試験詳細の「問題バンクから追加」から取り込み、問題バンクでは常に非公開になります。
