# 機能追加メモ

解答画面に追加した補助機能を、機能ごとに1ファイルでまとめています。各ファイルには、何が変わったか（画面・動作）、どのファイルをどう変えたか、確認方法を書いています。

## 選んだ基準

このアプリは、**超初心者向けの練習の場**として、キー入力数・貼り付け回数・貼り付け文字数・解答時間を記録しています（`TaskDraft` / `Submission` の編集指標）。講師はこの指標で「自分の手で打ったか」を見ています。

そのため、追加する機能は次の条件を満たすものに絞っています。

- **コードを代わりに書かない**：補完の強化、スニペット、AI による自動修正など、生徒が打つべき文字を減らす機能は入れない。
- **指標の意味を変えない**：キー入力数・貼り付けの数え方は変えない。エディタ以外の入力欄（自由入力欄など）への入力は、これまでどおり数えない。
- **つまずきを早く気づかせる**：全角文字のような、初心者が自力では原因にたどり着きにくい誤りを、実行前に知らせる。

## 一覧

| # | 機能 | 対象画面 | メモ |
|---|---|---|---|
| 1 | 全角文字の警告 | 試験・演習の解答画面 | [01-fullwidth-warning.md](./01-fullwidth-warning.md) |
| 2 | 自由入力で実行・サンプル表示の改善 | 試験・演習の解答画面 | [02-custom-input-run.md](./02-custom-input-run.md) |
| 3 | 初期コードに戻す | 試験・演習の解答画面 | [03-reset-to-starter.md](./03-reset-to-starter.md) |
| 4 | エディタの表示設定 | すべてのコードエディタ・設定画面 | [04-editor-settings.md](./04-editor-settings.md) |
| 5 | 問題ナビの状態表示・時間切れのときの自動保存 | 試験・演習の解答画面、演習セットのページ | [05-task-status-and-time-up.md](./05-task-status-and-time-up.md) |
| 6 | エラーメッセージの読み方（日本語の説明） | 試験・演習の解答画面 | [06-error-hints.md](./06-error-hints.md) |
| 7 | 実行結果の要約と、テストケースへの移動 | 試験・演習の解答画面 | [07-result-summary.md](./07-result-summary.md) |
| 8 | 質問用にコピー | 演習の解答画面のみ | [08-question-text-copy.md](./08-question-text-copy.md) |
| 9 | 列幅の調整 | 試験・演習の解答画面 | [09-resizable-columns.md](./09-resizable-columns.md) |
| 10 | 問題の条件（言語・配点・実行時間の上限）の表示 | 試験・演習の解答画面 | [10-task-limits.md](./10-task-limits.md) |
| 11 | 受験開始前の確認画面 | 生徒ダッシュボード | [11-start-exam-dialog.md](./11-start-exam-dialog.md) |
| 12 | 試験を演習として複製 | 教師ダッシュボード | [12-duplicate-as-practice.md](./12-duplicate-as-practice.md) |
| 13 | 問題バンクに過去の利用状況を表示 | 問題バンク（講師） | [13-task-bank-stats.md](./13-task-bank-stats.md) |
| 15 | 演習の状況で、つまずいている生徒を目立たせる | 演習の状況（講師） | [15-practice-struggling.md](./15-practice-struggling.md) |
| 16 | 問題の印刷用ページ | 試験詳細（講師） | [16-print-page.md](./16-print-page.md) |
