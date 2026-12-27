# 開発ガイド

開発環境の作り方は [開発環境のセットアップ](./setup-development.md) を参照してください。ここではディレクトリ構成・コマンド・自動テスト・CI をまとめます。全体の仕組みは [`architecture.md`](./architecture.md)、設計判断の詳細は [`CLAUDE.md`](../CLAUDE.md)（英語）、変更の進め方は [`CONTRIBUTING.md`](../CONTRIBUTING.md) にあります。

## ディレクトリ構成

```
.
├── src/                    # フロントエンド（React + Vite + TypeScript + 素の CSS。設計は frontend-css.md）
│   ├── runner/             # ブラウザ内の言語別ランナー（C / Java / JS / TS / Python）
│   └── ai/                 # ブラウザ内LLM（AI作問サポート・AIヒント）
├── server/                 # バックエンド（Node.js の node:http + TypeScript + PostgreSQL（postgres ドライバで SQL を直接書く））
│   ├── db/migrations/      # スキーマ（マイグレーションの SQL。適用は src/lib/migrate.ts）
│   ├── src/cli/            # 管理用 CLI（マイグレーション、パスワードの再設定。dist にもビルドされる）
│   ├── scripts/            # バックアップ・リストア、負荷試験、E2E 用DB準備、コンテナの起動スクリプト
│   ├── test/               # 単体・結合・judge 経由のテスト
│   └── Dockerfile          # 運用構成B（コンテナ実行）用のイメージ
├── judge/                  # 採点・Java 実行用サンドボックス（Docker）
│   └── runner/shared/      # ブラウザ・judge・サーバーが共有する実行コードと制限値
├── shared/                 # フロントエンドとサーバーが共有するコードと型（出力の比較、判定結果の型）
├── scripts/                # dev-all.mjs（開発環境の一括起動）、deploy.mjs（運用構成A のデプロイ）、fetch-runtimes.mjs（配信する実行環境の取得と照合。`npm run runtimes`）、smoke.mjs（デプロイ後の確認）、check.mjs（全検査の一括実行）、ci/（CI 用の補助）
├── e2e/                    # Playwright によるブラウザ E2E テスト
├── docker-compose.yml      # 開発・運用構成A：PostgreSQL + judge
├── docker-compose.prod.yml # 運用構成B：server + judge（judge は内部ネットワークのみ）
├── .github/                # CI、Dependabot、Issue・プルリクエストのテンプレート
└── docs/                   # ドキュメント（全体の仕組みは architecture.md）
```

フロントエンド（リポジトリ直下）と `server/` は別々の npm プロジェクトで、`node_modules` も別です。

## コマンド

### フロントエンド（リポジトリ直下）

| コマンド | 内容 |
|---|---|
| `npm run dev` | 開発サーバー（http://localhost:5173、HMR あり） |
| `npm run dev:all` | `docker compose up -d db judge`（起動済みならそのまま）→ DB・judge の応答待ち → バックエンド（`server/` の `npm run dev`）とフロントエンドの開発サーバーを1つのターミナルで同時起動。Ctrl+C で両サーバーを停止（コンテナは残る）。`-- --no-docker` で Docker の手順を省略。コンテナを止めるときは `docker compose stop db judge` |
| `npm run build` | 型チェック + 本番ビルド |
| `npm run build:full` | フロントエンドとサーバーの両方をビルド |
| `npm start` | ビルド済みサーバーを起動（画面と API を1プロセスで配信） |
| `npm run deploy` | 運用構成A の初回構築・アップグレード：`npm ci`（ルート・`server/`）→ `build:full` → マイグレーションの適用（`db:migrate`）→ judge の再ビルド・起動。`-- --no-judge` で judge を省略 |
| `npm run docker:prod` | 運用構成B（`docker-compose.prod.yml`）をビルドして起動（マイグレーションは `server` コンテナの起動時に適用） |
| `npm run lint` | oxlint による静的解析 |
| `npm run preview` | 本番ビルドのプレビュー |
| `npm run docs:screenshots` | ドキュメント用画面キャプチャ（`docs/images/*.png`）を自動再生成（`db` コンテナが必要） |

### バックエンド（`server/`）

| コマンド | 内容 |
|---|---|
| `npm run dev` | 開発サーバー（http://localhost:4000、`node --watch` で `src/index.ts` を直接実行） |
| `npm run build` / `npm run start` | ビルド（`tsc` で `dist/` へ。import の `.ts` は `.js` に書き換わる） / ビルド済みコードの実行 |
| `npm run db:migrate` | 未適用のマイグレーションを `DATABASE_URL` の DB に適用（開発・運用構成A 共通。`npm run deploy` も実行する） |
| `npm run db:status` | 未適用・適用後に変更された・このコードにないマイグレーションを表示するだけ（あれば終了コード 1） |
| `npm run db:new -- <名前>` | 新しいマイグレーション `db/migrations/<日時>_<名前>/migration.sql` を作る（中身の SQL は自分で書く） |
| `npm run backup` / `npm run restore` | DB のバックアップ / リストア（[operations.md](./operations.md#バックアップリストア)） |
| `npm run anonymize-users -- <学籍番号>...` | 無効にしたアカウントの学籍番号と氏名の消去。既定は表示だけ（[operations.md](./operations.md#個人情報の消去)） |
| `npm run prune-data` / `npm run unused-uploads` | 古いデータの整理 / 使われていない画像の一覧と削除。どちらも既定は表示だけ（[operations.md](./operations.md#年度の切り替えと古いデータの整理)） |
| `npm run reset-password -- <学籍番号> [新パスワード]` | パスワードの再設定（教員にも使える。[operations.md](./operations.md#生徒アカウントの一括作成と初期パスワード)） |

### Docker

| コマンド | 内容 |
|---|---|
| `docker compose up -d db judge` | PostgreSQL と judge を起動 |
| `docker compose up -d --build judge` | `judge/` を変更したときの再ビルド |
| `docker compose ps` / `docker compose logs -f judge` | 稼働状況 / judge のログ |

- `judge/runner/shared/` はブラウザ側のランナーも読み込む共有コードです（`limits.js` はサーバーも読み込みます）。挙動を変えるときはここを変更し（片側だけに複製しない）、judge イメージを再ビルドしてください。
- `shared/` はフロントエンドとサーバーが共有するコードと型です（出力の比較 `compareOutput`、判定 `judgeSubmission`、判定結果の型）。同じものを片側だけに定義し直さないでください。フロントエンド・サーバーとも ES モジュールで、`.js` 拡張子付きで import します。
- `docker-compose.yml` と `docker-compose.prod.yml` を同じディレクトリで同時に起動しないでください（同じプロジェクト名になり、judge が上書きされます）。
- リポジトリを更新してマイグレーションが増えたときは `npm --prefix server run db:migrate` を実行してください。
- **スキーマの変更**は `npm --prefix server run db:new -- <名前>` で作ったファイルに SQL を書き、`db:migrate` で適用します。列を足したら `server/src/lib/dbTypes.ts` の行の型にも足してください（`SELECT *` の結果の型です）。適用済みのマイグレーションは書き換えません（変更を検出すると適用を止めます）。enum に値を足すと `test/integration/schema.test.ts` が共有の型とのずれを知らせます。
- サーバーの DB アクセスは `server/src/lib/db.ts` の `sql`（[postgres](https://github.com/porsager/postgres)、依存なし）でタグ付きテンプレートの SQL を書きます。値は常にパラメータとして送られます。書き方の約束（列名は `"examId"` のように引用符付き、`count(*)::int`、複数文は `sql.begin`、ID と `updatedAt` は DB 側で設定）は `db.ts` の先頭のコメントにあります。

## 自動テスト

| コマンド | 内容 | 必要なもの |
|---|---|---|
| `npm test` | 単体テスト（フロントエンドの補助関数 + サーバーの採点ロジックなど。どちらも Node 標準の `node:test`） | なし |
| `npm run test:frontend` | フロントエンドの単体テストのみ | なし |
| `npm run test:integration` | 結合テスト（API を実際の DB に対して実行。judge はテスト用の代役 `server/test/integration/fakeJudge.ts` を使い、本番と同じ採点経路を通す） | `db` コンテナ |
| `npm run test:judge` | judge 経由のテスト（全言語の本採点・再採点、Java の実行など） | `db` と `judge` コンテナ |
| `npm run test:e2e` | ブラウザ E2E テスト（Playwright + Chromium） | `db` と `judge` コンテナ（初回は `npx playwright install chromium`） |
| `npm run check` | 上のすべてと lint・ビルドを、同時に動かせるものは並べて実行し、結果を一覧にする（`-- --quick` で DB も judge も使わない検査だけ） | `db` と `judge` コンテナ |
| `npm run smoke -- <URL>` | 稼働中のサーバーの動作確認（[運用ガイド](./operations.md#動作確認授業試験の前に)） | 確認したいサーバー |
| `npm --prefix server run test:all` | サーバーの単体・結合・judge 経由をすべて | `db` と `judge` コンテナ |
| `npm --prefix server run test:watch` | サーバーの単体テストを監視モードで実行（変更のたびに再実行） | なし |
| `npm --prefix server run typecheck:test` | テストコードの型チェック | なし |

### どのテストを実行するか

| 変更した場所 | 実行するもの |
|---|---|
| フロントエンドの補助関数（`src/lib/` など） | `npm run lint`、`npm run test:frontend`、`npm run build` |
| 画面・画面の流れ | 上に加えて `npm run test:e2e`。見た目が変わったら `npm run docs:screenshots` |
| サーバーの API・DB | `npm --prefix server test`、`npm --prefix server run typecheck:test`、`npm run test:integration` |
| 採点・judge・`judge/runner/shared/` | judge を再ビルドして `npm run test:judge` と `npm run test:e2e`。性能に関わるなら `loadtest-grading.ts` |
| `docs/` のうちヘルプに出る3つ | `npm run test:frontend`（リンク・見出し・画像の確認） |

### テストの仕組み

- サーバーのテストは `node:test` で、`server/test/run.ts`（`node test/run.ts unit|integration|judge`）がスイートごとの環境変数・オプションを設定して実行します。ファイルを指定すると、そのファイルだけを実行します（例：`npm --prefix server test -- test/csv.test.ts`。`node --test` のオプションは `--test-name-pattern=…` のように `=` でつなぐ）。アサーションは `server/test/expect.ts`（`node:assert` 上の `expect(x).toBe(y)` 形式の小さなヘルパーとモック関数）を使います。
- テストはそれぞれ専用の DB（`wasm_exam_test` / `wasm_exam_judge_test` / `wasm_exam_e2e_test`）を自動作成して使います。名前が `_test` で終わらない DB には接続しないため、開発用 DB が消えることはありません。
- E2E テストは本番と同じ構成（本番ビルドを `server` が配信）でポート 4173 に起動し、CSP を適用した状態で実行します。環境変数で範囲を広げられます。
  - `E2E_WITH_C=1` … C の実行も確認（clang 約106MB を取得）
  - `E2E_JUDGE_URL=<URL>` … 使う judge（既定 `http://localhost:4001`）。試験の提出は judge で採点されるので、judge は必須
  - `E2E_PREBUILT=1` … ビルドを省き、前の実行で作った `server/dist` と `.e2e-dist` を使う。spec を分けて同時に動かすときに、それぞれ別の `E2E_PORT` と `E2E_DATABASE_URL`（名前は `_test` で終わる）と一緒に指定する。`exam-access`・`exam-flow`・`navigation` は同じデータを使うので、この順で同じ組にする
  - 実行環境（Monaco・Pyodide・clang）は本番と同じく `/runtimes` から配信します。初回だけ `server/runtimes/` に約135MBを取得し、Chromium からは外部 CDN を名前解決できなくします。`E2E_RUNTIMES_DIR=<dir>` で置き場所を変え、`E2E_RUNTIMES=cdn` で公開 CDN を使います
- E2E の spec は `@playwright/test` ではなく `./test` から `test` / `expect` を import します。どの spec でも、画面で捕捉されない例外・コンソールのエラー・5xx の応答があると失敗します。わざと起こす spec は `test.use({ expectedProblems: [/…/] })` で書きます。
- `e2e/zy-lecture-flow.spec.ts` は、授業の流れ（クラスと名簿 → 作問・検証・公開 → 初回ログイン・受験・演習 → 採点結果の確認・コメント・公開 → 生徒の確認）を画面の操作だけで通します。`e2e/zz-pages.spec.ts` は、`App.tsx` の全ページを PC とスマートフォンの幅で開き、見出し・横はみ出し・ボタンや入力欄の名前などを確かめます。ページを足すと、一覧への追加を求めて失敗します。
- `server/test/integration/routeContract.test.ts` は、登録されているすべての API について、権限（401 / 403）と、極端な入力・同時の要求・作業中の削除で 500 にならないことを確かめます。書き込みの API を足したら、同じファイルの `bodies()` に有効な本文を足してください。
- `server/scripts/loadtest-grading.ts` は、多数の生徒の同時ログイン・同時最終提出・障害（WA/CE/TLE）混入・judge での Java の実行・教員の成績閲覧を再現し、p50/p95/p99 レイテンシや採点完了までの時間を測る負荷試験です（使い方はファイル冒頭）。

## AI機能の実機計測

ブラウザ内 LLM を使う機能は、プロンプトやモデルを変えたときの効果を自動テストでは確かめられません。そのため、実際のモデルで決まったケースを処理させて集計するページを用意しています。

- 開き方：教員でログインし、管理者メニュー →「開発・動作確認」→「AI機能の実機計測を開く」（`/teacher/ai-eval`）。WebGPU に対応したブラウザが必要です。
- 計測するもの（ケースは `src/ai/eval/evalCases.ts` に固定。Python と JavaScript だけなので judge は不要）
  - 下書き生成：アプリと同じ流れ（検証・自動修正・作り直し）で作り、最終的に問題のない下書きの割合と、1本目がそのまま使えた割合を出します。
  - 段階ヒント：1行のバグを含むコードに対するヒントを段階ごとに生成し、ケースごとの「直し方らしき表現」に一致した数を出します。一致は目印で、判定ではありません。本文を読んで確かめてください。
  - エラー解説：コンパイルエラー・実行時エラーになるコードについて、原因に触れた解説の割合を出します。
  - トークン数の見積もり：`promptBudget.ts` の見積もりと、モデルが数えた実際のトークン数を比べます。比が 1 を超えたもの（見積もり不足）は要注意です。
- 結果は画面に表示され、JSON で保存できます。サーバーには何も送りません。全部を3回ずつ実行すると、4B モデルで1時間前後かかります。
- 計測中は画面がスリープしないようにします（Screen Wake Lock。ノートPCのふたを閉じた場合などは防げません）。それでもスリープした場合は、そのとき処理中だったケースを捨て、モデルを読み込み直してやり直します（スリープ中は GPU が使えなくなり、実行の時間制限も過ぎてしまうため）。やり直した件数はレポートの `sleepRetries` に残ります。
- 進捗はケースごとにこのブラウザ（`localStorage`）に保存されます。再読み込みやタブの破棄で止まったときは、ページを開き直すと「続きから再開する」「途中までを JSON で保存」が出ます。
- プロンプトやモデルを変えるときは、変更の前後でこのページを実行して結果を比べてください。ケースを変えると以前の結果と比べられなくなるので、変えるときはケースの追加にとどめます。

## ドキュメントの更新

- 文書には現在の状態だけを書きます（日付入りの変更履歴は書きません）。挙動を変えたら、同じプルリクエストで該当する文書を直してください。

| 変えたもの | 直す文書 |
|---|---|
| 教員・生徒の画面や操作 | `teacher-guide.md`、手順に関わるなら `lecture-preparation.md` |
| 言語の実行環境・制限・判定ルール | `languages.md` |
| 試験・演習の設定、問題・テストケースの項目（JSON の形式） | `exam-json.md`・`exam-json.schema.json`、移行に関わるなら `data-import.md` |
| サーバーの環境変数 | `operations.md` の「環境変数の一覧」、`server/.env.example`、`server/.env.prod.docker.example` |
| 構成・データの流れ・テーブル | `architecture.md` |
| 設計上の約束 | `CLAUDE.md`、方針そのものなら `design-principles.md` |

### ヘルプに表示する文書

`docs/lecture-preparation.md`・`docs/teacher-guide.md`・`docs/languages.md`・`docs/data-import.md`・`docs/exam-json.md` は、教員向けの「ヘルプ」画面（`/teacher/help`）にもそのまま表示されます（`src/lib/helpDocs.ts` がリンクと画像をアプリ用に書き換えます）。これらのファイルでは、リンクは相対パスと GitHub の見出しアンカーで書き、Mermaid の図や HTML は使わないでください（アプリでは表示されません）。リンク先の見出しと画像の存在は `src/lib/helpDocs.test.ts` が確認します。

### スクリーンショット

`docs/teacher-guide.md` や `docs/lecture-preparation.md` で参照している画面キャプチャ（`docs/images/*.png`）は、Playwright で自動生成・更新できます。UI を変更したときは、以下のコマンドで最新の画面に差し替えてください。

```bash
# 開発用 DB と judge のコンテナが起動していることを確認
docker compose up -d db judge

# デモデータを自動投入し、docs/images/*.png を一括再生成
npm run docs:screenshots
```

- 設定ファイルは [`playwright.screenshots.config.ts`](../playwright.screenshots.config.ts)、撮影シナリオは [`e2e/screenshots/capture.spec.ts`](../e2e/screenshots/capture.spec.ts) にあります（通常の `npm run test:e2e` からは除外されています）。
- 使い捨てのテスト DB（`wasm_exam_e2e_test`）に対して実行されるため、開発用 DB のデータは消えません。
- デモデータの試験提出は judge で採点するため、`docker compose up -d db judge` で judge も起動しておいてください（別の judge を使う場合は `DOCS_SCREENSHOTS_JUDGE_URL`）。

## CI

`.github/workflows/ci.yml` が、プルリクエストと `main` への push ごとに次のジョブを実行します（Node の版は `.node-version`）。

| ジョブ | 内容 |
|---|---|
| `frontend` | lint、フロントエンド単体テスト、ビルド |
| `server` | ビルド、テストの型チェック、単体テスト、結合テスト（PostgreSQL 16） |
| `server-newest-postgres` | 同じ結合テストを PostgreSQL 19 で実行 |
| `judge` | `docker-compose.yml` の judge をビルド・起動し、judge 経由のテスト |
| `docker` | `docker-compose.prod.yml` の構文確認、サーバーのイメージのビルド、イメージ内の CLI と起動ファイルが読み込めることの確認 |
| `deploy-host` | 運用構成A を新しい環境に `npm run deploy` で構築し、`npm start` で起動して `npm run smoke`（採点環境の自己診断を含む）。2回目の `deploy` も通ることを確認 |
| `deploy-containers` | 運用構成B を起動して同じ確認。judge が外部に接続できないこと、コンテナを作り直しても画像の保存先とアカウントが残ることも確認 |
| `deploy-lan` | 学内 LAN 用の一式を `scripts/lan.sh` で構築して同じ確認。配布ページの証明書だけを入れた Chromium で C を実行できること、バックアップ・リストア、作り直しても CA とデータが残ることも確認 |
| `lan-windows` | Windows で clone しても `.sh` の改行が変わらないことと、`scripts\lan.cmd` が実行する docker のコマンド（Windows では Linux コンテナを動かせないので、代役の docker で確認） |
| `e2e` | 4つに分けて同時に実行する `e2e-part` の結果のまとめ。`e2e-part` は judge を起動し、`E2E_WITH_C=1` 付きで E2E テスト（失敗時はレポートを保存） |

このほか、GitHub の CodeQL（既定の設定）がコードを解析します。`main` へのマージに GitHub が成功を求めるのは、`frontend`・`server`・`judge`・`docker`・`e2e` の5つです（ブランチ保護の設定）。`deploy-host`・`deploy-containers`・`deploy-lan`・`lan-windows`・`server-newest-postgres` は必須ではないので、失敗していないかをマージの前に見てください。

## 依存の更新

- `.github/dependabot.yml` により、フロントエンド・`server/`・`server` の Docker イメージの Node（同じメジャー版の中）・GitHub Actions の更新が月1回、まとめてプルリクエストになります。脆弱性の修正は、これとは別に随時届きます。
- 次のものは自動更新の対象にしていません。生徒のコードを動かす環境で、ブラウザと judge の版をそろえる必要があるためです。上げるときは両側を同時に変え、judge を再ビルドして `npm run test:judge` と `npm run test:e2e` を実行してください（版のずれは `server/test/runtimeParity.test.ts` が検出します）。

| 対象 | 版を書いている場所 |
|---|---|
| Pyodide | `judge/runner/shared/limits.js` と `judge/runner/package.json` |
| sucrase | `package.json` と `judge/runner/package.json` |
| clang | `src/runner/runtimeVersions.js`（ブラウザ）と `judge/Dockerfile`（judge） |
| Monaco エディタ | `src/runner/runtimeVersions.js` |
| `@wasmer/sdk`（ブラウザの C の実行） | `package.json`（judge 側に対応するものはない。`E2E_WITH_C=1` の E2E で確認する） |
| Demitasse（ブラウザの Java） | `package.json`（配布ファイルの URL） |
| judge の Node・JDK | `judge/Dockerfile` |

これらの版が古くなっていないかは、`node scripts/check-runtimes.mjs` で確認できます（最新の版とサポート期限の表を出すだけで、何も変えません）。GitHub Actions（`runtime-versions.yml`）が毎月1日に実行し、更新があるもの・サポート終了が近いものがあれば、Issue「実行環境の版の確認（自動）」に書きます。上げずに見送るときは、理由と版をスクリプトの `reviewed` に書いてください。

judge の Node・JDK を上げたときは、`server/scripts/loadtest-grading.ts` で採点の速さも比べてください。
