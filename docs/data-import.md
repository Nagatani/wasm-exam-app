# ほかのシステムからのデータ取り込み

ほかのシステムで使っていた問題・試験・名簿を、このシステムへ移すための手順書です。手順1から順に進めてください。

- JSON の項目ごとの定義・上限・API は [JSON 形式の資料](./exam-json.md)にあります。
- このシステムどうし（別のサーバー、来年度など）で移すときは、変換は要りません。「エクスポート」で書き出したファイルを「インポート」で読み込んでください。

## 移せるものと移せないもの

| データ | 方法 |
|---|---|
| 問題（問題文・テストケース・解答例・画像） | JSON に変換してインポート（手順3〜6） |
| 試験・課題のまとまりと設定（日程・制限時間など） | 同上。日程などはインポートの画面で決めてもよい |
| クラスと生徒の名簿 | CSV をクラス管理に貼り付ける（手順2） |
| 生徒のパスワード | 移せない。初期パスワードを新しく発行する |
| 生徒の提出・成績・受験の記録 | 移せない。元のシステムで CSV などに書き出して保管する |

問題は、「**標準入力を読み、標準出力に答えを出すプログラムを書く**」形だけに対応しています。次のものは、そのままでは移せません。

- 選択式・記述式・穴埋めの問題
- 関数やクラスだけを書かせて、テストコードで調べる問題（標準入出力を使う形に直せば移せます）
- 複数ファイルの提出、外部ライブラリを使う問題
- Java と Python 以外でのファイルの読み書き（Java と Python なら、テストケースに入力ファイルと期待するファイルを付けられます。下の変換プログラムは対応していないので、取り込んだ後に問題編集の画面で足してください）
- 正解が何通りもあり、専用の判定プログラムで調べる問題（小数の誤差を許すだけなら、比較方法の `FLOAT` が使えます）
- C / JavaScript / TypeScript / Python / Java 以外の言語の問題

## 全体の流れ

- [ ] 手順1：元のシステムからデータを書き出し、移す問題を決める
- [ ] 手順2：クラスと生徒を登録する
- [ ] 手順3：変換の方法を選ぶ
- [ ] 手順4：**1〜2問だけ**変換して、手順5・6まで試す
- [ ] 手順5：インポートの画面で取り込む
- [ ] 手順6：取り込んだ問題を確かめる
- [ ] 残りの問題をまとめて変換し、手順5・6を行う
- [ ] 公開する

最初に少しだけ試すのは、改行や文字コード、比較方法の間違いがすべての問題に共通して出やすいためです。

## 手順1：元のデータを用意する

問題ごとに、次のものを元のシステムから集めます。

| 必要なもの | 補足 |
|---|---|
| 問題文 | Markdown に直す。HTML のタグは効かず、そのまま文字として表示される |
| テストケースの入力と期待される出力 | 生徒に見せるもの（サンプル）と見せないものを分ける |
| 解答例 | なくても取り込めるが、あると手順6でテストケースの間違いを見つけられる |
| 配点・解答言語 | 1問につき1つの言語。複数の言語で解かせる問題は、言語ごとに別の問題にする |
| 画像 | PNG / JPEG / GIF / WebP。1枚5MB、1ファイルの合計30MBまで |

元のファイルには解答例や非公開のテストケースが入ります。生徒が見られる場所に置かないでください。また、問題文やコードに生徒の氏名・学籍番号が残っていないか確かめてください。

## 手順2：クラスと生徒を登録する

インポートの画面では、すでにあるクラスだけを選べます。先にクラスを作っておくと、取り込みのときに割り当てられます。

1. メニューの「クラス管理」でクラスを作る。
2. 元のシステムの名簿を、1行に「学籍番号,氏名」の CSV にする。見出しの行はあってもかまいません。使うのは先頭の2列だけなので、列の順番を直しておきます。

   ```text
   学籍番号,氏名
   s001,見本 太郎
   s002,見本 花子
   ```

3. クラスの画面で「新しいアカウントを作成」に貼り付けるか、ファイルから読み込む。読み取った人数と、登録されない行が表示されるので、確かめてから作成する。

初期パスワードの配り方などは、教員向けガイドの[クラス（受講者名簿）](./teacher-guide.md#クラス受講者名簿)にあります。

## 手順3：変換の方法を選ぶ

| 元のデータ | 方法 |
|---|---|
| 数問だけ | 変換せず、画面で問題を作る。テストケースは[一括追加](./teacher-guide.md#テストケース)で貼り付けられる（CSV / TSV / JSON も可） |
| 表計算ソフトの表、CSV で書き出せるシステム | [表から変換する](#表csvから変換する) |
| 問題ごとにフォルダやファイルが分かれている | [フォルダから変換する](#フォルダから変換する) |
| 独自の JSON・XML・データベース | [対応表](#項目の対応)を見ながら、変換プログラムを書く |

変換プログラムは Python 3.9 以降の標準の機能だけで動きます。問題や生徒のデータを外部のサービスへ送りません。

## 手順4：JSON に変換する

### 項目の対応

| 元のシステムによくある項目 | 移し先 |
|---|---|
| 大会・課題・小テストなどのまとまり | `exams` の1件 |
| 時間制限のある試験 / 何度でも出せる課題 | `mode` の `EXAM` / `PRACTICE` |
| 提出期限 | 試験は `closesAt`、演習は `dueAt`（過ぎても提出できる目安） |
| 科目・グループ | `course`（名前で探す。クラスは先に作っておく） |
| 問題文 | `statementMarkdown` |
| 入力例・出力例 | `testCases` の `isSample: true` |
| 隠しテスト | `testCases` の `isSample: false` |
| テストごとの配点 | 移せない。`allowPartialCredit: true` にすると、通った数の割合で点が付く |
| 問題ごとの実行時間・メモリの制限 | Java だけ、テストケースの `timeLimitMs` / `memoryLimitMb` で指定できる。ほかの言語は固定 |
| 模範解答 | `solutions`（`language` は問題と同じもの） |
| 難易度・分野 | `tags` |
| 問題の ID や作成者 | 入らない（必要なら `tags` に書く） |

### 気をつけること

- **値の型**：`"points": "10"` のような文字列は受け付けません。真偽値も `true` / `false` で書きます（`0` / `1` は不可）。
- **改行**：テストケースの入力は、最後にも改行（`\n`）を付けておくのが無難です。`\r\n` は取り込むときに `\n` へ直します。
- **比較方法**：迷ったら `TRIM_TRAILING_WS`（行末の空白と末尾の空行を無視）にします。違いは[採点のルール](./languages.md#採点のルール)にあります。
- **問題文**：使えるのは見出し・箇条書き・表・コード・引用・リンク・画像・数式（`$…$`、`$$…$$`）です。
- **画像**：`images` に入れて `/uploads/名前` で参照します。`data:` の URL や相対パスの画像は表示されません。
- **JavaScript / TypeScript**：`process.stdin` や `require` は使えません。`readline()` で読みます。Node.js 向けの解答例・初期コードは書き換えが必要です。
- **Java**：クラス名は `Main` にします（`public class Solution` などはコンパイルエラー）。
- **C**：`long` は4バイトです。大きな整数を扱う解答例は `long long` に直します。
- **日時**：時差を必ず付けます（`2027-04-10T09:00:00+09:00`）。付けないとサーバーの時計の地域として読まれます。

### 表（CSV）から変換する

表計算ソフトで次の2つの表を作り、どちらも「**CSV UTF-8**」の形式で保存します。セルの中の改行は、そのまま問題文や入力の改行になります。

`problems.csv`（1行に1問）

| 試験名 | 問題名 | 問題文 | 言語 | 配点 | 解答例 |
|---|---|---|---|---|---|
| 第1回 演習 | 2倍 | 整数 n を読み取り、2倍にして出力してください。 | PYTHON | 10 | print(int(input()) * 2) |

`tests.csv`（1行に1テストケース）

| 試験名 | 問題名 | 入力 | 出力 | サンプル |
|---|---|---|---|---|
| 第1回 演習 | 2倍 | 3 | 6 | 1 |
| 第1回 演習 | 2倍 | -5 | -10 | |

- 言語は `C` / `JAVA` / `JS` / `TS` / `PYTHON` のどれかです。
- サンプルは、生徒に見せるものに `1` を書き、見せないものは空にします。
- 表計算ソフトは `001` を `1` に、`1/2` を日付に変えることがあります。入力・出力・解答例の列は、書く前にセルの書式を「文字列」にしてください。

次の内容を `convert_csv.py` という名前で保存します。

```python
import csv
import json
import sys


def rows(path):
    with open(path, encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def end_with_newline(text):
    return text if text == "" or text.endswith("\n") else text + "\n"


problems_csv, tests_csv, output = sys.argv[1:4]
exams = {}
tasks = {}
for row in rows(problems_csv):
    key = (row["試験名"], row["問題名"])
    if key in tasks:
        sys.exit(f"同じ問題名が2つあります：{key}")
    language = row["言語"].strip().upper()
    tasks[key] = {
        "title": row["問題名"],
        "statementMarkdown": row["問題文"],
        "language": language,
        "starterCode": None,
        "points": int(row["配点"]),
        "comparisonMode": "TRIM_TRAILING_WS",
        "floatTolerance": 0.000001,
        "allowPartialCredit": False,
        "testCases": [],
        "solutions": [{"language": language, "code": row["解答例"]}] if row["解答例"].strip() else [],
    }
    exam = {"exam": {"title": row["試験名"], "mode": "PRACTICE"}, "tasks": []}
    exams.setdefault(row["試験名"], exam)["tasks"].append(tasks[key])

for number, row in enumerate(rows(tests_csv), 1):
    key = (row["試験名"], row["問題名"])
    if key not in tasks:
        sys.exit(f"テストケースの{number}件目：問題が見つかりません：{key}")
    tasks[key]["testCases"].append({
        "input": end_with_newline(row["入力"]),
        "expectedOutput": end_with_newline(row["出力"]),
        "isSample": row["サンプル"].strip() == "1",
    })

for key, task in tasks.items():
    if not task["testCases"]:
        print(f"注意：テストケースがありません：{key}")
with open(output, "w", encoding="utf-8") as f:
    json.dump({"format": "wasm-exam/v2", "exams": list(exams.values())}, f, ensure_ascii=False, indent=2)
print(f"{len(exams)}件の試験・演習、{len(tasks)}問を書き出しました")
```

同じフォルダで実行します。Windows では `python3` の代わりに `py` を使います。

```bash
python3 convert_csv.py problems.csv tests.csv exams.json
```

### フォルダから変換する

次の並びのフォルダを変換します。フォルダの名前が、そのまま試験・演習と問題の名前になり、名前の順に並びます。

```text
problems/
  第1回 演習/
    01 2倍/
      statement.md      問題文（文字コードは UTF-8）
      solution.py       解答例（.c / .java / .js / .ts / .py。言語はこの拡張子で決まる）
      fig.png           問題文で ![図](fig.png) と書いた画像
      sample/1.in       サンプルの入力
      sample/1.out      サンプルの期待される出力
      secret/1.in       非公開のテストケース
      secret/1.out
```

次の内容を `convert_folder.py` という名前で保存します。

```python
import base64
import json
import re
import sys
from pathlib import Path

LANGUAGES = {".c": "C", ".java": "JAVA", ".js": "JS", ".ts": "TS", ".py": "PYTHON"}
POINTS = 10
images = []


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


def statement(folder):
    def embed(match):
        path = folder / match.group(2)
        if "://" in match.group(2) or not path.is_file():
            print(f"注意：画像を入れられません：{folder.name}：{match.group(2)}")
            return match.group(0)
        name = f"{len(images) + 1}{path.suffix.lower()}"
        images.append({"name": name, "data": base64.b64encode(path.read_bytes()).decode("ascii")})
        return f"![{match.group(1)}](/uploads/{name})"

    return re.sub(r"!\[([^\]]*)\]\(([^)]+)\)", embed, read(folder / "statement.md"))


def task(folder):
    solutions = [p for p in sorted(folder.glob("solution.*")) if p.suffix in LANGUAGES]
    if len(solutions) != 1:
        sys.exit(f"解答例のファイルを1つだけ置いてください：{folder}")
    language = LANGUAGES[solutions[0].suffix]
    return {
        "title": folder.name,
        "statementMarkdown": statement(folder),
        "language": language,
        "starterCode": None,
        "points": POINTS,
        "comparisonMode": "TRIM_TRAILING_WS",
        "floatTolerance": 0.000001,
        "allowPartialCredit": False,
        "testCases": test_cases(folder / "sample", True) + test_cases(folder / "secret", False),
        "solutions": [{"language": language, "code": read(solutions[0])}],
    }


root, output = Path(sys.argv[1]), Path(sys.argv[2])
exams = []
for folder in sorted(p for p in root.iterdir() if p.is_dir()):
    tasks = [task(p) for p in sorted(folder.iterdir()) if (p / "statement.md").is_file()]
    exams.append({"exam": {"title": folder.name, "mode": "PRACTICE"}, "tasks": tasks})
data = {"format": "wasm-exam/v2", "exams": exams, "images": images}
output.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
print(f"{len(exams)}件の試験・演習、{sum(len(e['tasks']) for e in exams)}問を書き出しました")
```

```bash
python3 convert_folder.py problems exams.json
```

### 変換プログラムを直すところ

- どちらの例も**演習**として書き出します。試験にするときは `"mode": "PRACTICE"` を `"mode": "EXAM", "timeLimitMinutes": 30` に変えるか、インポートの画面の「設定を変更」でモードと制限時間を変えます。
- 部分点を付けるときは `"allowPartialCredit": True` にします。
- 元の文字コードが Shift_JIS のときは、`encoding="utf-8-sig"` を `encoding="cp932"` に変えます。
- 解説・タグ・学習のねらいなども入れられます。項目は[問題の定義](./exam-json.md#tasks問題)にあります。

## 手順5：取り込む

1. メニューの「**インポート**」を開き、変換したファイルを選ぶ。形が正しければ、中の試験・演習が一覧になる。
2. 「まとめて設定」で、クラスと日程を決める。公開ステータスは「非公開」のままにする。
3. 件数・問題数・合計点が元のシステムと合っているか、「含まれる問題」で確かめる。
4. 「◯件を取り込む」を押す。ここで初めて登録される。1件でも取り込めないものがあれば、全部を取り込まない。

![インポートの画面](./images/teacher-import.png)

画面の各項目の説明は、教員向けガイドの[試験の設定と問題の追加](./teacher-guide.md#2-試験の設定と問題の追加)の「まとめて取り込む」にあります。

## 手順6：確かめてから公開する

取り込みが成功しても、テストケースの期待される出力が正しいとは限りません。試験・演習ごとに、次を確かめます。

- [ ] 問題タブの「…」→「**全問題の解答例を一括検証**」で、すべて正解になる
- [ ] 問題の一覧の上の**公開前チェック**に、直すべきものが残っていない
- [ ] 問題を「プレビュー」で開き、問題文の表・数式・画像・改行が崩れていない
- [ ] サンプルと非公開のテストケースの区別が正しい（サンプルは期待される出力が生徒に見える）
- [ ] 配点・比較方法・部分点が、元のシステムと同じ考え方になっている

問題がなければ、「設定」タブで公開ステータスを「公開中」にします。

**やり直すとき**は、取り込んだ試験・演習を「設定」タブの「危険な操作」から削除して、もう一度取り込みます。同じファイルを2回取り込むと2組できます（同じ問題かどうかは調べません）。

## うまくいかないとき

| 表示・症状 | 原因と直し方 |
|---|---|
| JSONとして読み込めませんでした | JSON の書き方の間違い（余分なカンマ、閉じていないかっこなど）。手で直さず、変換プログラムから書き出し直す |
| このシステムから書き出したファイルではないようです | 先頭の `"format": "wasm-exam/v2"` がないか、違う値になっている |
| 2件目の試験・演習の3問目：配点（points）… | 表示された場所の値を直す。間違いは最初の1つだけが出るので、直して読み込み直すと次が出る |
| ファイルのクラス「…」が見つからない | 同じ名前のクラスがない。クラスを先に作るか、画面で選ぶ |
| 日本語が文字化けする | 元のファイルが Shift_JIS。上の「変換プログラムを直すところ」を参照 |
| 画像が表示されない | `images` に入っていないか、問題文の参照が `/uploads/名前` になっていない |
| ファイルが大きすぎる | 1ファイルは50MBまで。試験・演習をいくつかのファイルに分ける |
| 解答例の検証が WA になる | 期待される出力の間違いか、比較方法が厳しすぎる。検証の結果で、期待と実際の出力を見比べる |
| 解答例の検証が CE / RE になる | 元のシステムとの言語の違い。[対応言語ガイド](./languages.md)の入出力の書き方に合わせる |

すべての間違いを一度に知りたいときは、[JSON Schema](https://github.com/Nagatani/wasm-exam-app/blob/main/docs/exam-json.schema.json) で検査します。

```bash
pip install check-jsonschema
check-jsonschema --schemafile exam-json.schema.json exams.json
```

何度も取り込むときや自動で取り込みたいときは、[API](./exam-json.md#画面を使わずに取り込むapi) が使えます。
