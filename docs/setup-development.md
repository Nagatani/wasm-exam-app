# 1. 開発環境のセットアップ

アプリを開発する、または自分の PC で試すための手順です。画面は `http://localhost:5173` で、**この PC からだけ**開けます。IP アドレス・DNS・証明書の設定は要りません。

ほかの PC から使う場合は、[セットアップの選び方](./setup.md)から 2〜4 を選んでください。

## 必要なもの

- Node.js **26 以降**（`node -v` で確認）
- Docker（Docker Desktop など。起動しておく）
- Git

## 手順

コマンドは、macOS・Linux のターミナルか、Windows の PowerShell で実行します。

1. 取得し、パッケージを入れます。

   ```bash
   git clone https://github.com/Nagatani/wasm-exam-app.git
   cd wasm-exam-app
   npm ci
   npm --prefix server ci
   ```

2. 設定ファイルを作ります。開発用の既定値のままで動きます。

   ```bash
   cp .env.example .env
   cp server/.env.example server/.env
   ```

3. DB と judge（採点用のコンテナ）を起動し、DB の表を作ります。

   ```bash
   docker compose up -d db judge
   npm --prefix server run db:migrate
   ```

4. アプリを起動します。

   ```bash
   npm run dev:all
   ```

5. `http://localhost:5173/signup` を開き、アカウントを登録します。**最初に登録した人が、教員（管理者）になります**。2人目以降は生徒です。

## 確認

- メニューの「自由に試す」で、コードを実行できる。
- 「管理者メニュー」→「自己診断を実行」が成功する（judge の確認）。

## 日常の操作

| したいこと | コマンド |
|---|---|
| 起動する | `npm run dev:all` |
| アプリを止める | `npm run dev:all` の画面で Ctrl+C |
| DB と judge も止める | `docker compose stop db judge` |
| 更新を取り込んだ後 | `npm ci`、`npm --prefix server ci`、`npm --prefix server run db:migrate`、`docker compose up -d --build judge` |

## 使うポート

| ポート | 用途 |
|---|---|
| 5173 | 画面（Vite の開発サーバー） |
| 4000 | API（`server`） |
| 4001 | judge |
| 5433 | PostgreSQL（PC に入っている PostgreSQL の 5432 と重ならないようにしています） |

## 困ったとき

| 症状 | 対処 |
|---|---|
| `role "wasm_exam" does not exist` | 別の PostgreSQL につながっている。`server/.env` の `DATABASE_URL` のポートが `5433` か確認する |
| `Unsupported engine` の警告や、ビルドの失敗 | Node.js が古い。26 以降にする |
| Docker につながらない | Docker Desktop を起動してから、もう一度実行する |

コマンドの一覧、テスト、ディレクトリ構成は[開発ガイド](./development.md)にあります。
