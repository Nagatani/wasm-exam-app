# セットアップの共通資料

[2](./setup-docker.md)・[3](./setup-lan.md)・[4](./setup-linux.md)・[そのほかの公開方法](./setup-other.md)で共通の、設定の意味と確認の方法です。構築の順番は、[それぞれの手順書](./setup.md)にあります。

## 設定する値

| 変数 | 2. Docker | 3・4 と、そのほか（`server/.env.prod.docker`） |
|---|---|---|
| `CORS_ORIGIN` | 自動（`https://` + 初回に指定した値） | 生徒が開く URL |
| `DATABASE_URL` | 自動 | PostgreSQL の接続先 |
| `NODE_ENV` | 自動（`production`） | `production`（例のファイルのまま） |
| `ALLOW_SIGNUP` | 自動（`false`） | `false`（同上） |
| `TRUST_PROXY` | 自動（`1`） | `1`（同上。プロキシが2段なら `2`） |
| `SELF_HOST_RUNTIMES` | 自動（`1`） | LAN では `1`（リポジトリ直下の `.env` に書く） |

ほかの設定は、[環境変数の一覧](./operations.md#環境変数の一覧)にあります。

### `CORS_ORIGIN`

**生徒がブラウザのアドレス欄で見る URL の、先頭からホスト名（とポート）まで**を、1つだけ書きます。

| | 例 |
|---|---|
| 正しい | `https://exam.example.ac.jp`、`https://exam.internal:8443`（443 以外のポートのとき） |
| 誤り | `https://exam.example.ac.jp/`（末尾の `/`）、`exam.example.ac.jp`（`https://` がない）、`http://127.0.0.1:4000`（プロキシの転送先）、`*`、カンマ区切り |

値が違っていても画面は動きます。別のサイトに応答の読み取りを許さないための値なので、正しく設定してください。

アプリはホスト名の直下（`/`）で動かします。`https://www.example.ac.jp/exam/` のような下の階層には置けません。

### `DATABASE_URL`

```
postgresql://ユーザー名:パスワード@ホスト:ポート/データベース名?sslmode=…
```

「ホスト」は、**`server` から見た** DB の場所です。生徒からの URL とは関係なく、公開方法が変わっても同じです。

| DB の場所 | 構成B（`server` もコンテナ。3・4 の構成） | 構成A（`server` をホストで実行） |
|---|---|---|
| 同じサーバー | `@172.17.0.1:5432`（準備は[手順4](./setup-linux.md#4-postgresql-を用意する)） | `@localhost:5432` |
| LAN 内の別のサーバー | `@192.168.1.20:5432/wasm_exam?sslmode=require` | 同左 |
| 管理された PostgreSQL | 提供元が示すホスト名に `?sslmode=verify-full&sslrootcert=system` | 同左 |

- **構成B では `localhost` と書けません**。コンテナの中の `localhost` は、サーバーではなくコンテナ自身を指します。
- `sslmode` を付けないと、**通信は暗号化されません**。別のサーバーの DB には必ず付けます。`require` は暗号化だけ、`verify-full` は接続先が本物かどうかも確かめます。`sslrootcert=system` は公的な CA の証明書を使う指定で、バックアップに使う `pg_dump` は 16 以降が必要です。提供元が独自の CA を使っていると `verify-full` では接続できないので、提供元の案内に従ってください。
- パスワードは `openssl rand -hex 24` で作ると、記号の扱いで困りません。記号を含む場合は URL エンコードします（`@` → `%40`、`#` → `%23`、`/` → `%2F`、`%` → `%25`、`$` → `%24`）。
- DB のポート（5432）は、**どの公開方法でもインターネットや生徒の PC に開けません**。`server` のホストからだけ接続できるようにします。

[構成A と構成B の違い](./operations.md#構成)は、運用ガイドにあります。

### `SELF_HOST_RUNTIMES`

`1` にすると、エディタと、C・Python の実行環境をこのサーバーから配信します。`0` では、生徒の PC が公開 CDN から取得します。LAN では、授業の始めに回線が混まず、生徒の PC がインターネットに出られなくても動く `1` にします。変えたら、イメージの作り直し（`up -d --build`）が必要です。

## 各 PC に証明書を入れる

2・4 と、組織独自の証明書を使う 3 で必要です。`exam-root.crt` は、2 では `http://IPアドレス/exam-root.crt`、4 では `http://ホスト名/exam-root.crt` からダウンロードできます。3 では、組織から受け取ったルート証明書を使います。

| OS | 方法 |
|---|---|
| Windows（まとめて） | グループポリシーの「コンピューターの構成」→「Windows の設定」→「セキュリティの設定」→「公開キーのポリシー」→「信頼されたルート証明機関」に取り込む |
| Windows（1台ずつ） | 管理者のコマンドプロンプトで `certutil -addstore -f Root exam-root.crt` |
| macOS | `sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain exam-root.crt` |

入れた後はブラウザを再起動します。Firefox で警告が残る場合は、Firefox の設定の「証明書を表示」→「認証局証明書」から取り込みます。電源を切ると元に戻る演習室の PC では、元のイメージに入れてください。

サーバーから自動で入れることはできません。できると、どのサイトも利用者の PC に信用を植え付けられてしまうためです。証明書の警告を無視して使わせる運用も、偽のサイトを見分けられなくなるので避けてください。

## 公開後の確認

`https://サイトのURL` は、決めた URL に読み替えてください。

1. **生徒が使う PC のブラウザ**で `https://サイトのURL/` を開き、次を確かめます。
   - 証明書の警告が出ず、ログインできる。
   - 「自由に試す」で、授業で使う言語（C を使うなら必ず C も）を実行できる。
   - 開発者ツールのコンソールで `self.crossOriginIsolated` が `true` になる。
2. 教員のメニュー →「管理者メニュー」で「自己診断を実行」が成功する。
3. 生徒の PC から `http://サーバーのIPアドレス:4000` に**つながらない**。
4. 生徒のアカウントでお試し試験を受け、成績の「受験した端末」に、その PC の IP アドレスが出る（Docker Desktop では「IP アドレスは記録なし」）。

サーバーの外の PC にリポジトリと Node.js 26 以降があれば、まとめて確かめることもできます。

```bash
npm run smoke -- https://exam.example.ac.jp
# 2・4 のように、自分で作った証明書を使う場合
NODE_EXTRA_CA_CERTS=exam-root.crt npm run smoke -- https://exam.internal
```

## 困ったとき

| 症状 | 原因 / 対処 |
|---|---|
| ログインしてもログイン画面に戻る | `http://` で開いている。`https://` で開く |
| C だけ「読み込みに失敗しました」になる | `http://` で開いている、プロキシが COOP / COEP を消している、または CDN に届かない（`SELF_HOST_RUNTIMES=1` にする）。`self.crossOriginIsolated` を確認 |
| 証明書の警告が出る | 2・4：その PC に証明書が入っていない、入れた後にブラウザを再起動していない。3：中間証明書が抜けている。共通：URL が証明書の名前と違う、期限切れ、端末の時計のずれ |
| 名前でサイトが開けない | その PC で `nslookup ホスト名` を実行する。サーバーの IP アドレスが返らなければ、DNS の設定（3・4） |
| 502 になる | `server` が起動していない。状態とログを確認（2 は `scripts/lan.sh status`、3・4 は `docker compose -f docker-compose.prod.yml ps` と `logs server`） |
| `server` が DB につながらず終了する（3・4） | `DATABASE_URL` に `localhost` を書いている、`pg_hba.conf` かファイアウォールで拒否されている、パスワードの記号を変換していない |
| 全員が一度にログインできなくなる（429） | `TRUST_PROXY` がプロキシの段数と違い、全員が同じ IP アドレスに見えている |

ここにないものは、[運用ガイドのトラブルシューティング](./operations.md#トラブルシューティング)を参照してください。
