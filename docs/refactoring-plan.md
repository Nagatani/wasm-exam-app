# 軽量化・リファクタリング計画

100人規模の演習講義で軽く・安定して動かし続けること、そしてコードを読みやすく・調整しやすくすることを目的とした作業計画です。項目ごとに状態（`[x]` 完了 / `[ ]` 未着手）を更新します。

## 守るべき軸：軽量な成績判定

このシステムの要は、**成績判定が軽いこと**です。リファクタリングでも次の性質は崩しません。

1. **判定そのものは文字列比較だけ**。AC/WA/CE を決めるのは `server/src/lib/judge.ts` の `judgeSubmission()` だけで、DB とメモリ上の比較しか行わない。判定のために常駐プロセスや重いライブラリを増やさない。
2. **重い実行はサーバー本体の外に置く**。生徒の「実行」（C/JS/TS/Python）と演習の提出はブラウザで実行し、サーバーは結果の比較だけを行う。サーバーでの実行が必要なもの（Java の実行、試験の本採点、再採点）は judge コンテナで、リクエストごとの使い捨てプロセスとして実行する。
3. **ブラウザと judge は同じ実行環境・同じ制限**（`judge/runner/shared/`）。「実行」で AC なら本採点でも AC。
4. **提出は即時に確定し、採点は後から行う**。最終提出は状態を GRADING に変えるだけで返し（100人同時でも約0.2秒）、採点はキューが judge の能力に合わせて流す。
5. **負荷の見積もりは実測で確認する**。性能に関わる変更をしたら `server/scripts/loadtest-grading.ts` で測り直す。

## 想定する負荷

| 場面 | 規模 | 主な負荷 |
|---|---|---|
| 授業冒頭のログイン | 100人が数分以内 | scrypt（`UV_THREADPOOL_SIZE=16`） |
| 実行環境の取得 | 使う言語の分だけ（clang 約106MB／Pyodide 約10MB）×人数 | 学内回線。`SELF_HOST_RUNTIMES=1` で学内配信 |
| 演習中の「実行」・演習の提出 | 常時 | C/JS/TS/Python はブラウザ内。サーバーは比較のみ。Java だけ judge |
| 試験の最終提出 | 100人 × 5問を一斉 | judge。既定の2コアで全員の採点完了まで約1分 |

judge は1台で、コア数を増やすことで処理能力を上げます（実測：2コア 約57秒／4コア 約35秒／6コア 約27秒）。

## 決定事項

- **judge なしで採点する旧経路は廃止する**。試験の採点は常に judge で行う。judge が未設定でも試験の最終提出は受け付けて「採点中」として記録し（提出を失わない）、judge を設定して再起動すれば採点される。公開前チェックはエラーにする。演習（C/JS/TS/Python）はブラウザの結果で判定するので、judge がなくても動く（軸の 2）。
- **複数 judge への振り分け（`JUDGE_URLS`）は廃止する**。100人規模では judge 1台のコア数を増やす方が単純で、効果も十分なため。

## 作業項目

### 安定稼働・動作確認

確認方法は `docs/operations.md` の「動作確認（授業・試験の前に）」を参照。

- [x] **S1. 公開ヘルスチェック `GET /api/health`**：DB と judge の状態だけを返す（個人情報なし）。Docker の healthcheck や外部の監視から使う。
- [x] **S2. Docker healthcheck**：judge と server に healthcheck を付け、server は judge が healthy になってから起動する。
- [x] **S3. 採点の見回り（sweeper）**：一定間隔で、①キューに載っていない GRADING の受験を再投入し、②締切を過ぎた IN_PROGRESS の受験を確定する。judge が長く止まっていても、復旧後にサーバーを再起動せずに採点が終わる。生徒が誰もアクセスしなくても締切で確定する。
- [x] **S4. 採点環境の自己診断**：`POST /api/admin/self-test`（教員のみ）で、5言語の小さなプログラムを judge で実行して `judgeSubmission()` で判定し、言語ごとの結果と所要時間を返す。管理者メニューにボタンを置く。授業前の確認に使う。
- [x] **S5. 動作確認スクリプト `npm run smoke -- <URL>`**：稼働中のサーバーに対して、ヘルスチェック、必須ヘッダー（COOP/COEP/CSP）、SPA の配信、`/runtimes` を確認する。教員の認証情報を環境変数で渡せば S4 の自己診断も実行する。
- [x] **S6. 終了処理（graceful shutdown）**：SIGTERM／SIGINT で新規の受付を止め、DB 接続を閉じてから終了する。採点途中の受験は GRADING のまま残り、次の起動時に再開される。

### リファクタリング

- [x] **R1. 設定の一元化**：環境変数を `server/src/config.ts` に集め、起動時に値を検証して既定値を一覧できるようにする。同時実行数は `GRADING_CONCURRENCY` を `JUDGE_CONCURRENCY` から導き、構成B では `JUDGE_CONCURRENCY` を compose が `JUDGE_MAX_CONCURRENT` から導く。
  - 残り：パス・CORS・CSP（`app.ts`、`uploads.ts`、`runtimes.ts`）は従来どおりその場で読んでいる。必要になったら移す。
- [x] **R2. 手作業で揃えている値と型の共有**：
  - Java のテストケースごとの時間・メモリ制限（既定値・入力範囲・上限）を `judge/runner/shared/limits.js` に移しました。judge（起動時に読み込み）、サーバー（`judgeClient.ts` のタイムアウト計算、テストケースの既定値）、作問画面の `TestCaseRow` が同じ値を使います。サーバーは CommonJS なので、Node の `require(esm)` で読み込みます。
  - `compareOutput` と判定結果の型（`PerTestCaseResult`、`OverallStatus`、`ComparisonMode`、`Language` など）を、新しい `shared/judging.js`（＋`.d.ts`）にまとめました。サーバーとフロントエンドが同じ関数・同じ型を使います。
  - DB の列の既定値と Prisma の enum は Prisma の定義のまま残し、共有側と一致することをテストで確かめます（`runtimeParity.test.ts`・`typeParity.test.ts`）。
- [x] **R3. 旧採点経路の廃止**（上記の決定事項）：`attempts.ts` の `settleLegacyAttempt`、`student.ts` の旧提出処理、`isServerGraded()` の分岐、`SubmitPayload.serverGraded`／`serverExec`、フロントの提出前のブラウザ実行を削除する。統合テストは軽量なテスト用 judge（`server/test/integration/fakeJudge.ts`）で本番と同じ採点経路を通す。
- [x] **R4. 複数 judge 振り分けの廃止**（上記の決定事項）：`judgeClient.ts` のプール・フェイルオーバー・一時除外、`judgePool.test.ts`、管理画面のプール表示、`JUDGE_URLS` の記述を削除する。
- [x] **R5. ルートの整理**：
  - ルートの処理を `lib/` に移しました。`routes/exams.ts` は 991行 → 474行、`routes/student.ts` は 654行 → 177行です。移した先は `examCopy.ts`・`publishCheck.ts`・`submissionDetail.ts`・`studentAccommodations.ts`・`studentExams.ts`、`examResults.ts` の `examResultsCsv()` です。
  - 試験と演習で重なっていた「実行して判定する」処理を `lib/execution.ts` の `runAndJudge()` に、コースによる公開範囲の判定を `lib/visibility.ts` にまとめました。
  - **あわせて直した不具合**：Express 4 は async のルートで起きた例外を処理しないため、想定外のエラー（DB の一時的な接続断など）が1つ起きるとサーバーのプロセスが終了していました。すべてのルーターを `lib/http.ts` の `createRouter()` にして、エラーを最後のエラーハンドラーに渡すようにしました。`lib/` は `HttpError` を投げ、エラーハンドラーがステータスとメッセージを返します（想定外のエラーはログに出して 500）。
- [x] **R6. 大きな画面ファイルの分割**：中身を変えずに部品を別ファイルへ移し、まとまった処理はフックにしました。`TaskEditorPage.tsx` 2314行 → 1264行（`components/taskEditor/`、`useStatementImages`、`useSolutionCheck`）、`ExamResultsPage.tsx` 914行 → 396行（`components/examResults/`）、`ExamDetailPage.tsx` 909行 → 687行（`useBatchVerify`、`components/examDetail/BatchVerifyPanel`）、`AiAssistPanel.tsx` 1170行 → 898行（`ai/aiAssistVerify.ts`、`components/aiAssist/`）。分割の前に、作問画面と一括検証の E2E を追加しました。

### 進め方

- 1項目を1つの PR にし、既存のテスト（unit / integration / judge / E2E）がすべて通ることを確認する。
- 順番は S・R3・R4・R1・R2・R5・R6（すべて完了）。R5・R6 は動作を変えない移動から始める。
- 採点経路に触れる変更では、judge テスト（`npm run test:judge`）と負荷テスト（`loadtest-grading.ts`）の両方を実行する。
