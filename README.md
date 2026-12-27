# wasm-exam-app

[![CI](https://github.com/Nagatani/wasm-exam-app/actions/workflows/ci.yml/badge.svg)](https://github.com/Nagatani/wasm-exam-app/actions/workflows/ci.yml)

プログラミング演習講義のための、ブラウザで受験・採点するオンライン試験／演習システムです。

- 解答言語は問題ごとに教員が1つ決めます（C / Java / JavaScript / TypeScript / Python）。生徒は Monaco エディタで解答します。
- 「実行」（お試し）は生徒のブラウザ内で動きます（Java は [Demitasse](https://github.com/Nagatani/Demitasse) による簡易実行）。本採点はサンドボックス化した `judge` コンテナが行い、C / JS / TS / Python はブラウザと同じ実行環境、Java は JDK 25 を使います。
- 学籍番号・氏名・成績を外部サービスに預けないよう、認証とデータは自前の Node.js + PostgreSQL サーバーに置きます。

![問題を解く画面（教員のプレビュー）](./docs/images/teacher-task-preview.png)

## できること

| | 内容 |
|---|---|
| **試験** | 制限時間・受験回数・公開日時の設定、下書きの自動保存、時間切れの自動提出、自動採点、成績の一覧と CSV 出力、時間延長・追加受験 |
| **演習** | 何度でも提出、提出履歴と差分、復習リスト、クラスの取り組み状況 |
| **作問** | テストケースの一括登録、解答例による検証、公開前チェック、問題バンク、サンプルからの作成、JSON での入出力 |
| **クラス運営** | 名簿からの一括登録、お知らせ、パスワードの再発行 |
| **AI 機能**（任意） | 教員の作問サポートと、演習での段階ヒント・エラー解説。モデルはブラウザ内で動き、外部の AI サービスには送信しない |

## 仕組み

| 構成要素 | 役割 | 主な技術 |
|---|---|---|
| フロントエンド（`src/`） | 画面と、ブラウザ内での「実行」 | React、Vite、TypeScript、Monaco エディタ、WebAssembly |
| `server/` | 認証、API、判定、採点の順番待ち、画面の配信 | Node.js（フレームワークなし）、PostgreSQL |
| `judge/` | 生徒のコードを隔離して実行 | Docker、JDK 25、clang 16、Pyodide |

詳しくは [`docs/architecture.md`](./docs/architecture.md) を参照してください。

## セットアップ

使い方に合う手順書を1つ選んでください。違いと選び方は[セットアップの選び方](./docs/setup.md)にあります。

| 手順書 | 使う場面 |
|---|---|
| [1. 開発環境](./docs/setup-development.md) | アプリの開発、自分の PC での試用 |
| [2. Docker での簡単セットアップ](./docs/setup-docker.md) | 学内 LAN で早く動かす。DB・HTTPS・証明書の配布ページまで一式を構築（Linux・Windows・macOS） |
| [3. 組織の DNS と証明書を使う](./docs/setup-lan.md) | 学内 LAN で、DNS の登録と証明書の発行を組織に頼める |
| [4. Linux への詳細セットアップ](./docs/setup-linux.md) | 学内 LAN で、DNS と証明書も自分で用意する |

インターネットへの公開などは、[そのほかの公開方法](./docs/setup-other.md)を参照してください。

### 学内 LAN で早く動かす場合（手順書2）

Docker を入れたサーバーで、そのサーバーの IP アドレスを指定します（`192.168.1.10` は例。指定するのは初回だけです）。

```bash
git clone https://github.com/Nagatani/wasm-exam-app.git
cd wasm-exam-app
scripts/lan.sh up 192.168.1.10      # Windows では scripts\lan.cmd up 192.168.1.10
```

この後、使う PC に証明書を入れます。必要な準備と続きは[手順書2](./docs/setup-docker.md)にあります。

## ドキュメント

| ドキュメント | 内容 |
|---|---|
| [`docs/lecture-preparation.md`](./docs/lecture-preparation.md) | 教員向け（時系列）：学期初めの準備から試験の後までの手順とチェックリスト |
| [`docs/teacher-guide.md`](./docs/teacher-guide.md) | 教員向け（機能リファレンス）：試験・問題・テストケースの作り方、成績の確認、演習モード、AI機能 |
| [`docs/languages.md`](./docs/languages.md) | 言語ごとの実行環境・入出力の書き方・制限、採点のルール |
| [`docs/data-import.md`](./docs/data-import.md) | 教員向け：ほかのシステムの問題・名簿を移す手順、変換プログラムの例 |
| [`docs/exam-json.md`](./docs/exam-json.md) | 試験・演習の JSON 形式の定義と、取り込みの API |
| [`docs/setup.md`](./docs/setup.md) | セットアップの選び方と、手順書1〜4 への入口 |
| [`docs/setup-reference.md`](./docs/setup-reference.md) | セットアップの共通資料：URL と DB の設定、証明書の入れ方、公開後の確認、困ったとき |
| [`docs/operations.md`](./docs/operations.md) | 構築後の運用と設定の詳細（judge、セキュリティ、アカウント、バックアップ、トラブル対応） |
| [`docs/architecture.md`](./docs/architecture.md) | 全体の仕組み：構成要素、採点の流れ、信頼の境界、権限、データ |
| [`docs/development.md`](./docs/development.md) | 開発者向け：ディレクトリ構成、コマンド、自動テスト、CI、依存の更新 |
| [`docs/frontend-css.md`](./docs/frontend-css.md) | 開発者向け：フロントエンドの CSS 設計（デザイントークン、レイヤー、コンポーネント、補助クラス） |
| [`docs/design-principles.md`](./docs/design-principles.md) | 設計の方針：軽量な成績判定、想定する負荷、生徒向け機能を選ぶ基準 |
| [`docs/roadmap.md`](./docs/roadmap.md) | 未対応の課題と、意図的に対象外としたもの |
| [`CLAUDE.md`](./CLAUDE.md) | アーキテクチャと設計判断の詳細（開発者・AIエージェント向け、英語） |

## 報告・参加

- 不具合の報告と提案：[Issue](https://github.com/Nagatani/wasm-exam-app/issues/new/choose)（個人情報や実際の試験問題は書かないでください）
- 脆弱性の報告：[`SECURITY.md`](./SECURITY.md)
- 変更の進め方：[`CONTRIBUTING.md`](./CONTRIBUTING.md)

## ライセンス

[MIT License](./LICENSE) です。利用しているライブラリや実行環境（Pyodide、clang、Monaco エディタ、AI モデルなど）には、それぞれのライセンスが適用されます。
