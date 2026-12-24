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

## 開発環境

必要なもの：Node.js **26 以降**（LTS）、Docker。

```bash
npm ci
npm --prefix server ci
cp .env.example .env
cp server/.env.example server/.env     # 開発用の既定値のままで動きます
docker compose up -d db judge          # PostgreSQL（ホストの 5433番）と judge（127.0.0.1:4001）
npm --prefix server run db:migrate     # DB のテーブルを作成（以後はマイグレーションが増えたときに実行）
npm run dev:all                        # バックエンド（:4000）とフロントエンド（:5173）を起動
```

`http://localhost:5173` を開きます。**最初にサインアップしたアカウントが教員（管理者）になります**（2人目以降は生徒）。

コマンドやテストの一覧は [`docs/development.md`](./docs/development.md) にあります。

## 本番環境

フロントエンドのビルドを `server` が配信し、API と画面を1つのポート（4000番）で提供します。通常は `server` と judge をまとめてコンテナで動かす構成B を使います。

```bash
cp server/.env.prod.docker.example server/.env.prod.docker   # DATABASE_URL・CORS_ORIGIN を設定
npm run docker:prod
```

学内 LAN だけで使うなら、DB・HTTPS・証明書の配布ページまで含めた一式を、Docker だけで構築できます（[手順](./docs/network-setup.md#まとめて構築する)）。

```bash
scripts/lan.sh up 192.168.1.10   # このサーバーの IP アドレスかホスト名（Windows では scripts\lan.cmd）
```

構成の選び方、環境変数、必須の HTTP ヘッダー、バックアップなどは [`docs/operations.md`](./docs/operations.md) を参照してください。

## ドキュメント

| ドキュメント | 内容 |
|---|---|
| [`docs/lecture-preparation.md`](./docs/lecture-preparation.md) | 教員向け（時系列）：学期初めの準備から試験の後までの手順とチェックリスト |
| [`docs/teacher-guide.md`](./docs/teacher-guide.md) | 教員向け（機能リファレンス）：試験・問題・テストケースの作り方、成績の確認、演習モード、AI機能 |
| [`docs/languages.md`](./docs/languages.md) | 言語ごとの実行環境・入出力の書き方・制限、採点のルール |
| [`docs/operations.md`](./docs/operations.md) | 本番の構築・設定・運用（judge、セキュリティ、アカウント、バックアップ、トラブル対応） |
| [`docs/network-setup.md`](./docs/network-setup.md) | 公開方法ごとの設定（インターネット、学内 LAN、VPN など）：URL、DB の接続先、証明書、ファイアウォール |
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
