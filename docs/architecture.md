# アーキテクチャ

システム全体の仕組みを、初めてコードを読む人・運用する人向けにまとめたものです。なぜそうしているかは [`design-principles.md`](./design-principles.md)、実装上の約束の詳細は [`CLAUDE.md`](../CLAUDE.md)（英語）、構築の手順は [`setup.md`](./setup.md) にあります。

## 全体像

```mermaid
flowchart LR
  subgraph browser["生徒・教員のブラウザ"]
    ui["画面（React）"]
    run["言語別ランナー<br/>（Web Worker）"]
    llm["ブラウザ内 LLM<br/>（WebGPU・任意）"]
  end
  subgraph infra["学内で管理するサーバー"]
    server["server<br/>（Node.js）"]
    db[("PostgreSQL")]
    judge["judge<br/>（サンドボックスのコンテナ）"]
  end
  cdn["外部の配信元<br/>Hugging Face（AIモデル）など"]
  ui --- run
  ui --- llm
  ui -- "画面と API（同一オリジン）" --> server
  server --> db
  server -- "コードと入力" --> judge
  run -. "実行環境の取得（既定では使わず、server から配信）" .-> cdn
  llm -. "モデルの取得（学内ミラーに切り替え可）" .-> cdn
```

| 構成要素 | 役割 | しないこと |
|---|---|---|
| ブラウザ（`src/`） | 画面、「実行」（全言語）、AI 機能の推論 | 合否の決定。サーバーに送るのは出力だけ |
| `server/` | 認証、作問・受験・成績の API、合否の判定、採点の順番待ち、画面の配信 | 生徒のコードのコンパイル・実行 |
| `judge/` | 生徒のコードのコンパイルと実行 | 合否の判定、DB への接続。期待される出力は受け取らない |
| PostgreSQL | すべてのデータの保存 | — |

- 本番では `server` が画面と API を1つのポートで配信します。開発では画面を Vite（5173）、API を `server`（4000）が受け持ちます。
- `server` と judge はどちらも1台で動かします。採点の順番待ちやログイン試行の記録が `server` のメモリ上にあるためです。
- 学籍番号・氏名・成績・解答は外部のサービスに送りません。外部からは、実行環境（サーバーが取得して配信）と AI のモデルを取得するだけです。

## コードがどこで動くか

| 場面 | C / JS / TS / Python | Java |
|---|---|---|
| 「実行」（試験・演習）、自由入力で実行、自由に試す | ブラウザ | ブラウザ（Demitasse による簡易実行） |
| 演習の「提出する」 | ブラウザ（出力を送り、サーバーが判定） | judge（JDK 25） |
| 試験の本採点（最終提出・時間切れ・再採点） | judge | judge（JDK 25） |
| 教員の解答例の検証 | ブラウザ | judge（JDK 25） |

C / JS / TS / Python は、ブラウザと judge が同じ版の実行環境・同じ制限値・同じ入出力コード（`judge/runner/shared/`）を使うので、「実行」と本採点の結果がそろいます。Java だけは環境が違うため、「実行」の結果は採点に使いません。

ランナーの入口は `src/runner/clientRunner.ts`、judge の入口は `judge/Judge.java` です。言語ごとの詳細は [`languages.md`](./languages.md) を参照してください。

## 判定

合否（AC / WA / CE など）と得点を決めるのは、`shared/judging.js` の `judgeSubmission()` だけです。どこで実行しても、テストケースごとの出力と終了のしかたをこの関数に渡し、期待される出力と比べます。

- サーバーは採点・「実行」・演習の提出のすべてでこれを使います。
- 教員の「生徒画面でプレビュー」は、同じ関数をブラウザで動かして採点時と同じ結果を見せます。

## 試験の流れ

受験1回（`exam_attempts` の1行）は、次の状態を順に進みます。

```mermaid
stateDiagram-v2
  [*] --> IN_PROGRESS: 受験する
  IN_PROGRESS --> GRADING: 最終提出、または時間切れ
  GRADING --> SUBMITTED: 全問題の採点が完了
  SUBMITTED --> [*]
```

```mermaid
sequenceDiagram
  participant B as 生徒のブラウザ
  participant S as server
  participant D as PostgreSQL
  participant J as judge
  B->>S: 受験を開始
  S->>D: 受験を作成（IN_PROGRESS）
  loop 解答中
    B->>B: 「実行」（ブラウザ内で動かす）
    B->>S: 出力を送る
    S-->>B: 判定を返す（保存しない）
    B->>S: 下書きの自動保存
    S->>D: task_drafts を更新
  end
  B->>S: 最終提出
  S->>D: GRADING に変更（提出時刻を確定）
  S-->>B: 受け付け（すぐに返る）
  loop 下書きのある問題ごと
    S->>J: 保存済みのコードと入力
    J-->>S: 出力と終了のしかた
    S->>S: judgeSubmission() で判定
  end
  S->>D: submissions を記録し SUBMITTED に変更
  B->>S: 結果を問い合わせ（採点中は2秒ごと）
```

- **採点するのはサーバーに保存済みの下書き**です。最終提出のリクエストに含まれる内容は使いません。
- judge が止まっていても提出は受け付け、採点に失敗したら間隔を空けて再試行します。`server` の起動時と1分ごとの見回りでも、採点中のまま残っている受験を拾います。judge が大きすぎるとして断った提出（400 / 413）は再試行せず、判定も付けずに、教員が問題を直すのを待ちます（`server/src/lib/grading.ts`・`gradingSweeper.ts`）。
- 同じ見回りが、ブラウザを閉じたまま時間切れになった受験も締切時刻で提出します。
- judge を同時に使う数には上限があり（`JUDGE_CONCURRENCY`）、待っている人のいる処理（Java の演習の提出、教員の検証）を裏の採点より先に通します（`server/src/lib/executionQueue.ts`）。
- 一度記録した `submissions` を変えるのは、教員による「再採点」と「差し戻し」だけです。
- 演習の再採点は `practice_submissions` の元の判定を変えず、`regraded…` の列に書きます。進み具合や統計は、DB が計算する `currentStatus`・`currentScore`（再採点があればその値、なければ元の値）を読みます。
- 採点に使う設定（配点・比較設定・テストケース）が変わると、DB のトリガーが `tasks.gradingChangedAt` を更新します。`submissions.gradedAt` がそれより古い提出が「再採点が必要」です。再採点は提出1件ずつ、合計点と同じトランザクションで書きます。

## 演習の流れ

演習（`Exam.mode = PRACTICE`）は、試験と同じ作問の仕組みを使います。受験という単位がなく、`exam_attempts` は作りません。

- 「提出する」のたびに判定し、`practice_submissions` に1行ずつ追加します（上書き・削除はしません）。
- 編集中のコードはブラウザの `localStorage` にだけ控えます。サーバーに下書きは作りません。
- 試験の成績と混ざらないよう、テーブルも API（`/api/student/practice`）も分けています。

## 信頼の境界

ブラウザから届くものは、利用者が書き換えられる前提で扱います。

| 項目 | 扱い |
|---|---|
| 試験の成績 | サーバーが保存済みのコードを judge で動かして決める。ブラウザの申告は使わない |
| 「実行」と、演習の提出（Java 以外） | ブラウザが申告した出力をサーバーが判定する。出力を偽ることはできるが、成績には影響しない |
| 打鍵数・貼り付け・操作の記録（と、それで付く「気になる点」） | ブラウザの申告値。指導の目安として見せるだけで、得点には使わない |
| 画面の出し分け（`ProtectedRoute` など） | 使いやすさのためのもの。権限は必ずサーバーの API で確認する |

**生徒に送らないもの**：非公開テストケースの期待される出力と、解答例は、生徒向けの API から返しません（入力は「実行」に必要なので返します）。教員が結果の公開を設定した試験でだけ、受付終了後または受験回数を使い切った後に、解答例を返します（`server/src/lib/studentResultDetail.ts`）。非公開テストケースの期待される出力は、その場合も返しません。

**生徒のコードの隔離**：judge のコンテナ自体がサンドボックスです。権限をすべて外し、書き込みできる場所・プロセス数・メモリ・CPU を制限しています。推奨の構成B では外向きの通信もできません（[運用ガイド](./operations.md#judge採点java-実行)）。

## 認証と権限

- ログインは学籍番号とパスワードです。セッションは DB に保存し、ブラウザには `httpOnly` の Cookie で渡します。DB にあるので、強制ログアウトがすぐに効きます。
- 役割は生徒（`STUDENT`）と教員（`TEACHER`）で、教員の一部が管理者（`isAdmin`）です。最初に登録した1人が管理者の教員になり、以後の昇格は教員が行います。使わなくなったアカウントは無効（`disabledAt`）にします。記録は残り、ログインはできません。
- 教員はすべての試験を閲覧できます。編集できるのは、作成者・共同担当者・管理者だけです（`server/src/lib/examAccess.ts`）。
- 成績・試験・アカウントを変える教員の操作は、同じトランザクションで `audit_logs`（操作履歴。追記だけ）に残します（`server/src/lib/auditLog.ts`）。
- 問題や試験の保存では、変更した項目と、画面を開いたときのその値（`expected`）を送ります。DB の値がそれと違えば 409 を返し、ほかの人の変更を上書きしません。

| API | 使える人 | 内容 |
|---|---|---|
| `/health`、`/api/health` | 誰でも | プロセスの応答、DB と judge の状態 |
| `/api/auth` | 誰でも（一部はログイン後） | ログイン、新規登録、パスワード |
| `/api/student`、`/api/student/practice` | ログインした人 | 受験、演習、結果、お知らせ |
| `/api/exams`、`/api/tasks`、`/api/test-cases`、`/api/task-bank`、`/api/uploads` | 教員 | 作問、成績、画像 |
| `/api/courses`、`/api/students`、`/api/announcements` | 教員 | クラス、生徒アカウント、お知らせ |
| `/api/admin` | 教員（管理者の変更は管理者だけ） | 昇格、サービス状態、自己診断、操作履歴 |

ルートは `server/src/app.ts` で登録し、処理の本体は `server/src/lib/` にあります。

## データ

主なテーブルの関係です（列の一覧は `server/src/lib/dbTypes.ts`、定義は `server/db/migrations/`）。

```mermaid
erDiagram
  users ||--o{ enrollments : "受講"
  courses ||--o{ enrollments : ""
  courses |o--o{ exams : "対象クラス（任意）"
  users ||--o{ exams : "作成"
  exams ||--o{ tasks : ""
  tasks ||--o{ test_cases : ""
  tasks ||--o{ solutions : "解答例"
  exams ||--o{ exam_attempts : ""
  users ||--o{ exam_attempts : "受験"
  exam_attempts ||--o{ task_drafts : "下書き"
  exam_attempts |o--o{ submissions : "採点結果"
  tasks ||--o{ practice_submissions : "演習の提出"
```

| まとまり | テーブル |
|---|---|
| アカウント | `users`、`sessions`、`recovery_codes`、`password_reset_requests` |
| 操作履歴 | `audit_logs` |
| クラス・連絡 | `courses`、`enrollments`、`announcements` |
| 作問 | `exams`、`exam_editors`（共同担当者）、`exam_objectives`（学習のねらい）、`tasks`、`test_cases`、`solutions` |
| 試験 | `exam_attempts`、`task_drafts`、`submissions`、`submission_feedback`（コメント）、`code_claims`（未保存コードの申告）、`exam_time_extensions`（時間延長）、`exam_attempt_grants`（追加受験）、`exam_late_access`（この生徒の受付終了）、`exam_notices`（受験中の連絡）、`attempt_devices`（受験した端末と IP アドレス）、`signal_reviews`（気になる点の確認済みとメモ。演習の分も） |
| 演習 | `practice_submissions`、`practice_notes`（自分用メモ） |
| 操作の記録 | `activity_logs` |

個人情報は DB にすべて集まっています（`users` の学籍番号・氏名・初期パスワード、受験と提出の記録、受験した端末の IP アドレス）。バックアップの扱いは[運用ガイド](./operations.md#バックアップリストア)を参照してください。

## 共有しているコード

同じ値や処理を2か所に書かないよう、次の2つのディレクトリを複数の構成要素から読み込みます。

| 場所 | 内容 | 使う側 |
|---|---|---|
| [`shared/`](../shared/README.md) | 出力の比較、判定、判定結果の型 | ブラウザ、`server` |
| [`judge/runner/shared/`](../judge/runner/shared/README.md) | 実行の制限値、JS / TS / Python の実行コード、出力の上限 | ブラウザ、`server`、judge |

## AI 機能

LLM は利用者のブラウザ内（WebGPU）で動きます。`server` に AI 用の API はなく、問題文やコードを外部の AI サービスに送ることもありません。ブラウザごとに利用者が有効にしたときだけ、モデルを取得します。生徒向けの機能は演習だけで、非公開テストケースの期待される出力は AI にも渡しません。コードは `src/ai/` にあります。
