# 公開方法ごとの設定

本番サーバーを「どこから・どの URL で使うか」によって変わる設定（`DATABASE_URL`、`CORS_ORIGIN`、証明書、ファイアウォールなど）の手順です。コンテナの起動やアップグレードなど、公開方法によらない手順は[運用ガイド](./operations.md)にあります。

例は、Linux のサーバーで[構成B](./operations.md#構成b推奨docker-compose-でまとめて実行)（Docker Compose）を使い、同じサーバーにリバースプロキシの Caddy を入れる場合です。`exam.example.ac.jp` や `192.168.1.10` は、実際の値に読み替えてください。

## 公開方法を選ぶ

| 方法 | URL の例 | 証明書 | 向いている場合 |
|---|---|---|---|
| [1. インターネットに公開](#1-ドメインを取ってインターネットに公開する) | `https://exam.example.ac.jp` | 公的な証明書（自動取得） | 自宅からも演習に使う |
| [2. LAN 内・正式なドメイン名](#2-lan-内で公開する正式なドメイン名と証明書) | `https://exam.example.ac.jp` | 公的な証明書（組織の発行など） | 学内だけで使う。**LAN ではこれを推奨** |
| [3. LAN 内・独自の証明書](#3-lan-内で公開する独自の証明書) | `https://exam.internal`、`https://192.168.1.10` | Caddy が作る独自 CA | ドメイン名を用意できず、使う PC をすべて管理している |
| [4. その他](#4-その他の方法) | — | — | 学内と VPN からだけ使う、1台で試すなど |

迷ったら、次の順に決めます。

1. 学外からも使うなら 1。
2. 学内だけなら、情報システム部門に「学内 DNS への登録」と「サーバー証明書の発行」を頼めるか確認し、頼めれば 2。生徒の持ち込み PC でも、端末側の設定は要りません。
3. 頼めず、演習室の PC に証明書を配れるなら 3。コマンド1つで構築できます（[まとめて構築する](#まとめて構築する)）。

### LAN 内でも HTTPS が必要

LAN 内だけで使う場合も、**HTTP（`http://192.168.1.10:4000` など）では運用できません**。

- 本番の設定（`NODE_ENV=production`）では、ログインの Cookie に `Secure` が付きます。HTTP ではブラウザが保存しないので、**ログインできません**。
- HTTP のページでは、ブラウザが `SharedArrayBuffer` などの機能を使わせません。`NODE_ENV` を変えてログインできるようにしても、**C の「実行」は動かず**、C の試験は「受験する」を押せないままです。コードのコピー、画面のスリープ防止、AI 機能も使えません。
- パスワードと答案が、暗号化されずにネットワークを流れます。

例外は `http://localhost:4000` です。ブラウザが安全な接続とみなすので、サーバー自身での確認や、SSH トンネル経由の確認に使えます（Chromium で確認しています）。

## 共通の準備

### 設定する値の一覧

構成B は `server/.env.prod.docker`、構成A は `server/.env` に書きます。1〜3 の違いは `CORS_ORIGIN` と、プロキシの証明書だけです。

| 変数 | 1. インターネット | 2. LAN・正式なドメイン名 | 3. LAN・独自の証明書 |
|---|---|---|---|
| `CORS_ORIGIN` | `https://exam.example.ac.jp` | `https://exam.example.ac.jp` | `https://exam.internal` か `https://192.168.1.10` |
| `DATABASE_URL` | DB の場所で決まる（[下記](#database_url)） | 同左 | 同左 |
| `NODE_ENV` | `production` | `production` | `production` |
| `ALLOW_SIGNUP` | `false` | `false` | `false` |
| `TRUST_PROXY` | `1` | `1` | `1` |
| `SELF_HOST_RUNTIMES`（`docker-compose.prod.yml` と同じ場所の `.env`） | 任意 | `1` を推奨 | `1` を推奨 |

### `CORS_ORIGIN`

**生徒がブラウザのアドレス欄で見る URL の、先頭からホスト名（とポート）まで**を書きます。

- 正しい例：`https://exam.example.ac.jp`、`https://192.168.1.10`、`https://exam.internal:8443`（443 以外のポートのとき）
- 誤った例：`https://exam.example.ac.jp/`（末尾の `/`）、`exam.example.ac.jp`（`https://` がない）、`http://127.0.0.1:4000`（プロキシの転送先）、`*`、カンマ区切りの複数指定
- 本番では画面と API が同じオリジンなので、この値が違っていても画面は動きます。別のサイトに応答の読み取りを許さないための値なので、正しく設定してください。
- 1つしか書けません。URL は1つに決めて、全員に同じものを案内します。

アプリはホスト名の直下（`/`）で動かします。`https://www.example.ac.jp/exam/` のような下の階層には置けません。

**学期の途中で URL を変えないでください**。保存前のコードの控えや、取得済みの実行環境・AI モデルは、ブラウザが URL ごとに保存するためです。配布済みの初期パスワードのカードにも URL が載っています。

### `DATABASE_URL`

```
postgresql://ユーザー名:パスワード@ホスト:ポート/データベース名?sslmode=…
```

「ホスト」は、**`server` から見た** DB の場所です。生徒からの URL とは関係なく、公開方法が変わっても同じです。

| DB の場所 | 構成B（コンテナ） | 構成A（ホストで実行） |
|---|---|---|
| 同じサーバー | `@172.17.0.1:5432`（[準備が必要](#同じサーバーに-postgresql-を置く場合構成b)） | `@localhost:5432` |
| LAN 内の別のサーバー | `@192.168.1.20:5432/wasm_exam?sslmode=require` | 同左 |
| 管理された PostgreSQL | 提供元が示すホスト名に `?sslmode=verify-full&sslrootcert=system` | 同左 |

- **構成B では `localhost` と書けません**。コンテナの中の `localhost` は、サーバーではなくコンテナ自身を指します。
- `sslmode` を付けないと、**通信は暗号化されません**。別のサーバーの DB には必ず付けます。`require` は暗号化だけ、`verify-full` は接続先が本物かどうかも確かめます。`sslrootcert=system` は公的な CA の証明書を使う指定で、バックアップに使う `pg_dump` は 16 以降が必要です。提供元が独自の CA を使っていると `verify-full` では接続できないので、提供元の案内に従ってください。
- パスワードは `openssl rand -hex 24` で作ると、記号の扱いで困りません。記号を含む場合は URL エンコードします（`@` → `%40`、`#` → `%23`、`/` → `%2F`、`%` → `%25`、`$` → `%24`）。
- DB のポート（5432）は、**どの公開方法でもインターネットや生徒の PC に開けません**。`server` のホストからだけ接続できるようにします。

#### 同じサーバーに PostgreSQL を置く場合（構成B）

コンテナからは、Docker がサーバーに割り当てるアドレス（通常 `172.17.0.1`。`ip addr show docker0` で確認）で接続します。

1. ユーザーとデータベースを作ります。

   ```bash
   sudo -u postgres createuser --pwprompt wasm_exam
   sudo -u postgres createdb --owner=wasm_exam wasm_exam
   ```

2. `postgresql.conf` で、コンテナからの接続を受け付けます。変更後は PostgreSQL を再起動します。

   ```
   listen_addresses = '*'
   ```

3. `pg_hba.conf` に、Docker のネットワークからの接続だけを許す行を足します。

   ```
   host  wasm_exam  wasm_exam  172.16.0.0/12  scram-sha-256
   ```

4. ファイアウォールで、5432 番を Docker のネットワークにだけ開けます（ufw の例）。

   ```bash
   sudo ufw allow from 172.16.0.0/12 to any port 5432 proto tcp
   ```

5. `server/.env.prod.docker` に書きます。

   ```
   DATABASE_URL=postgresql://wasm_exam:パスワード@172.17.0.1:5432/wasm_exam
   ```

学内のネットワークが `172.16.0.0/12` の範囲を使っている場合は、`docker network inspect wasm-exam-app_public`（`wasm-exam-app` は取得したディレクトリ名）で実際のサブネットを調べ、その範囲だけを許します。

### 起動と、最初の管理者の登録

**最初に登録した人が管理者になります**。ほかの人が先に登録できないよう、プロキシを公開する前に済ませます。

1. 設定ファイルを作り、上の値を書きます。

   ```bash
   cp server/.env.prod.docker.example server/.env.prod.docker
   chmod 600 server/.env.prod.docker
   ```

2. 起動します（[デプロイ手順](./operations.md#デプロイ手順構成b推奨)）。実行環境を学内から配信する場合は、先に `.env` に `SELF_HOST_RUNTIMES=1` を書きます。

   ```bash
   npm run docker:prod      # Node がなければ docker compose -f docker-compose.prod.yml up -d --build
   ```

3. 自分の PC から SSH トンネルを張り、Chrome か Edge で `http://localhost:4000/signup` を開いて登録します。

   ```bash
   ssh -L 4000:127.0.0.1:4000 ユーザー名@サーバー
   ```

### ファイアウォール

| ポート | 開ける相手 |
|---|---|
| 443（HTTPS） | 生徒・教員（1 は全体、2・3 は学内のネットワーク） |
| 80 | 443 と同じ（HTTPS への転送。1 では証明書の取得にも使います） |
| 22（SSH） | 管理者の PC だけ |
| 4000・4001・5432 | 開けない |

ufw の例（学内が `192.168.0.0/16` の場合。先に SSH を許可してから有効にします）：

```bash
sudo ufw allow from 192.168.1.5 to any port 22 proto tcp        # 管理者の PC
sudo ufw allow from 192.168.0.0/16 to any port 80,443 proto tcp # 1 の場合は sudo ufw allow 80,443/tcp
sudo ufw enable
```

- 構成B の 4000 番は、既定（`SERVER_BIND_ADDRESS=127.0.0.1`）のままなら外から届きません。Docker が公開するポートには ufw が効かないので、`0.0.0.0` にしないでください。
- **構成A の `server` は、すべてのアドレスで 4000 番を待ち受けます**。必ずファイアウォールで塞いでください。

## 1. ドメインを取ってインターネットに公開する

```
[生徒の PC] ──インターネット──► [Caddy :443] ──► [server 127.0.0.1:4000]
```

個人情報を学外から届く場所に置くことになるので、先に組織の規程と担当部署に確認してください。

1. **ドメイン名を用意します**。組織のドメインに `exam.example.ac.jp` を追加してもらうか、レジストラで取得します。
2. **DNS に登録します**。A レコード（IPv6 も使うなら AAAA も）を、サーバーのグローバル IP アドレスに向けます。`dig +short exam.example.ac.jp` で確認します。
   - サーバーがルーターの内側にある場合は、ルーターで 80 番と 443 番をサーバーに転送します。
3. **共通の準備を済ませます**。`CORS_ORIGIN=https://exam.example.ac.jp` とします。
4. **80 番と 443 番を開けます**。証明書の取得と更新に必要です。
5. **[Caddy を入れ](https://caddyserver.com/docs/install)、`/etc/caddy/Caddyfile` を書きます**。証明書は自動で取得・更新されます。

   ```
   exam.example.ac.jp {
   	encode zstd gzip
   	reverse_proxy 127.0.0.1:4000 {
   		transport http {
   			keepalive 60s
   		}
   	}
   }
   ```

   ```bash
   sudo caddy validate --config /etc/caddy/Caddyfile
   sudo systemctl reload caddy
   ```

   nginx を使う場合は[設定例](./operations.md#リバースプロキシの設定例)を参照し、証明書は certbot などで取得します。
6. **[確認](#公開後の確認)します**。学内からだけでなく、スマートフォンの回線など学外からも開いてください。

**試験だけは学内で受けさせたい**場合、このアプリに試験ごとの接続元の制限はありません。「開始の合言葉」（[教員ガイド](./teacher-guide.md)）を教室で伝える方法はありますが、合言葉は教室の外にも伝えられるので、会場の証明にはなりません。確実に学内に限るなら、サイト全体に[4](#学内と-vpn-からだけ使えるようにする) の接続元の制限をかけます。

## 2. LAN 内で公開する（正式なドメイン名と証明書）

```
[演習室の PC・持ち込み PC] ──学内 LAN──► [Caddy :443] ──► [server 127.0.0.1:4000]
```

公的な CA の証明書を使うので、端末側の設定は要りません。サーバーはインターネットに公開しません。

1. **サーバーの IP アドレスを固定します**（例：`192.168.1.10`）。DHCP の場合は予約にします。
2. **名前を登録します**。学内 DNS に `exam.example.ac.jp` → `192.168.1.10` を追加してもらいます。生徒の PC で `nslookup exam.example.ac.jp` が `192.168.1.10` を返すことを確認します。
   - 公開 DNS に LAN の IP アドレスを登録する方法もありますが、その応答を捨てるルーターや DNS があります。使う教室で確認してください。
3. **証明書を用意します**。次のどちらかです。
   - **組織に発行してもらう**（大学なら、証明書の発行サービスを契約していることがあります）。サーバー証明書に中間証明書をつなげた PEM ファイルと、秘密鍵を用意します。
   - **Let's Encrypt の DNS-01 認証**。サーバーを公開しなくても、DNS に記録を追加できれば取得できます。Caddy の標準版は対応していないので、DNS 事業者のプラグインを入れた版を使うか、certbot などで取得します。更新も自動にしてください。
4. **共通の準備を済ませます**。`CORS_ORIGIN=https://exam.example.ac.jp` とします。
5. **`/etc/caddy/Caddyfile` を書きます**。

   ```
   exam.example.ac.jp {
   	tls /etc/caddy/certs/fullchain.pem /etc/caddy/certs/privkey.pem
   	encode zstd gzip
   	reverse_proxy 127.0.0.1:4000 {
   		transport http {
   			keepalive 60s
   		}
   	}
   }
   ```

   ```bash
   sudo chown -R root:caddy /etc/caddy/certs && sudo chmod 750 /etc/caddy/certs && sudo chmod 640 /etc/caddy/certs/*
   sudo caddy validate --config /etc/caddy/Caddyfile
   sudo systemctl reload caddy
   ```

6. **443 番と 80 番を学内にだけ開け、[確認](#公開後の確認)します**。
7. **証明書の期限を予定に入れます**。手動で差し替える場合は、試験期間と重ならないように更新します。

## 3. LAN 内で公開する（独自の証明書）

証明書の発行と配布まで Docker で済ませる[まとめて構築する](#まとめて構築する)方法と、「共通の準備」をしたサーバーに Caddy を自分で入れる[手動で構築する](#手動で構築する)方法があります。**新しく作るなら、前者を使ってください**。

どちらの方法でも、**使うすべての PC に CA の証明書を入れる必要があります**。サーバーから自動で入れることはできません（できると、どのサイトも利用者の PC に信用を植え付けられてしまうためです）。

### まとめて構築する

```
                       ┌────────────── 1台のサーバー（Docker）──────────────┐
[PC] ──https──► :443 ──┤ proxy (Caddy) ──► server ──► db (PostgreSQL)       │
[PC] ──http───► :80  ──┤ 証明書の配布ページ      └──► judge（外向き通信不可）│
                       └────────────────────────────────────────────────────┘
```

必要なのは、固定した IP アドレスと、Docker（Compose 2.24 以降）だけです。DB の用意も「共通の準備」も要りません。イメージを作るときだけ、インターネット接続が必要です。

1. **取得して、起動します**。IP アドレスの代わりに `exam.internal` のようなホスト名も使えます。その場合は、学内 DNS か各 PC の hosts ファイルに登録しておきます。

   ```bash
   git clone <リポジトリ> && cd wasm-exam-app
   scripts/lan.sh up 192.168.1.10
   ```

   途中で、最初の管理者の番号とパスワードを尋ねます。登録が済むまで、ほかの PC からは開けません。終わると、サイトの URL と、証明書の確認用の値が表示されます。
   Windows では、コマンドプロンプトか PowerShell で `scripts\lan.cmd up 192.168.1.10` を実行します（[Windows で動かす場合](#windows-で動かす場合)）。
2. **ファイアウォールを確認します**。80 番と 443 番だけを公開します。Docker が公開するポートに ufw は効かないので、学内のほかのネットワークから隠したい場合は、ネットワーク機器で絞ります。
3. **各 PC に証明書を入れます**。PC で `http://192.168.1.10/` を開くと、OS ごとの手順とダウンロードのリンクが出ます。PC が多い場合は、[グループポリシーなど](#各-pc-に証明書を入れる)でまとめて入れます。
   - 配布ページは HTTP なので、途中ですり替えられる可能性があります。1 で表示された**確認用の値を、紙や口頭など別の手段で伝え**、入れる人に見比べてもらってください。
4. **[確認](#公開後の確認)します**。

この CA が証明できるのは、**指定した IP アドレスかホスト名だけ**です。万一秘密鍵が漏れても、ほかのサイトの偽装には使えません。配布ページが公開するのも証明書だけで、秘密鍵は含みません。

日常の操作：

| したいこと | コマンド |
|---|---|
| 状態・ログを見る | `scripts/lan.sh status`、`scripts/lan.sh logs server` |
| 止める・再開する | `scripts/lan.sh stop`、`scripts/lan.sh up` |
| バックアップする | `scripts/lan.sh backup`（`server/backups/` に DB と画像を保存） |
| 元に戻す | `scripts/lan.sh restore server/backups/wasm-exam-….dump` |
| 更新する | `scripts/lan.sh backup && git pull && scripts/lan.sh up` |
| そのほかの操作 | `scripts/lan.sh compose …`（`docker compose` の引数をそのまま書く） |

- **DB もこのサーバーの中にあります**。`scripts/lan.sh backup` を cron で毎日実行し、別の機器にも写してください（[例](./operations.md#バックアップリストア)）。
- `.env.lan` に、URL と DB のパスワードを自動で書き込みます。消さないでください。judge の CPU を増やすとき（`JUDGE_CPUS=4` など）も、このファイルに書いて `up` を実行します。
- 80 番と 443 番は、サーバーのすべてのアドレスで受け付けます。1つに絞りたいとき（複数のネットワークにつながっている、別のプログラムが一部のアドレスで使っている、など）は、`.env.lan` に `LAN_BIND_ADDRESS=192.168.1.10` と書いて `up` を実行します。
- `scripts/lan.sh compose down -v` は、**DB・画像・CA をすべて消します**。実行しないでください。
- 実行環境（Pyodide・Monaco・clang）もサーバーから配信するので、生徒の PC はインターネットに出られなくても使えます。サーバーも出られない場合は、[別の PC でイメージを作って運びます](#インターネットにつながらない-lan-で使う)。
- 構成A・構成B のデータは引き継ぎません。移すときは、元の環境でバックアップを取り、`scripts/lan.sh restore` で戻します。
- 動作は、Linux（自動テスト）と、Windows の Docker Desktop（実機で、構築から HTTPS での接続まで）で確認しています。Docker Desktop（macOS・Windows）で動かす場合は、[IP アドレスが記録されません](#docker-desktop-で動かす場合)。

#### Windows で動かす場合

Windows の Docker Desktop で動作を確認しています。`scripts/lan.sh` の代わりに `scripts\lan.cmd` を使います。同じ処理を小さなコンテナの中で実行するので、bash や WSL の操作、Node.js は要りません。

1. [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/) を入れて起動します（Linux コンテナのまま使います）。組織の規模や種類によっては有償の契約が必要なので、利用条件を確認してください。
2. [Git for Windows](https://git-scm.com/downloads/win) などで取得し、起動します。

   ```bat
   git clone <リポジトリ>
   cd wasm-exam-app
   scripts\lan.cmd up 192.168.1.10
   ```

3. Windows のファイアウォールで、80 番と 443 番の受信を学内からだけ許します（管理者の PowerShell）。

   ```powershell
   New-NetFirewallRule -DisplayName "wasm-exam-app" -Direction Inbound -Protocol TCP -LocalPort 80,443 -RemoteAddress LocalSubnet -Action Allow
   ```

   `LocalSubnet` は同じサブネットだけです。教室が別のサブネットなら、`192.168.0.0/16` のように範囲を書きます。

- **ほかの操作も同じ名前です**。`scripts\lan.cmd backup`、`scripts\lan.cmd status` のように、下の表の `scripts/lan.sh` を読み替えてください。`backup` の保存先は、このフォルダーの中（既定は `server\backups`）に限ります。毎日のバックアップは、タスク スケジューラに登録します。
- **Docker Desktop は、Windows にサインインしてから動きます**。Docker Desktop の設定で、サインイン時の自動起動を有効にし、Windows の更新で再起動した後はサインインしてください。スリープも無効にします。
- **「ポートを使えない」というエラーが出る場合**は、IIS などが 80 番か 443 番を使っています。`netstat -ano | findstr ":80 :443"` で確認し、止めてください。
- 生徒の IP アドレスは記録されません（下記）。

長く安定して使うなら、常に起動していて IP アドレスも記録できる Linux のサーバーを勧めます。

#### Docker Desktop で動かす場合

**生徒の IP アドレスは記録されません**。Docker Desktop が通信を中継するため、サーバーからは全員が同じ接続元に見えるからです。`scripts/lan.sh` は、最初の `up` で Docker Desktop を見分け、`.env.lan` に `RECORD_CLIENT_IP=false` と書き込みます。

| 機能 | Docker Desktop での動作 |
|---|---|
| 「受験した端末」の端末の区別、ブラウザの種類、時刻 | 記録する |
| 「受験した端末」と成績 CSV の IP アドレス | **記録しない**（画面は「IP アドレスは記録なし」、CSV は空欄） |
| 「複数の端末で受験」「ほかの生徒と同じ端末」の印 | 付く |
| 「ほかの生徒と違う場所からの接続」の印 | 付かない |
| ログイン失敗の制限 | IP アドレスごとの上限（15分に300回）を全員で共有する。学籍番号ごとの上限（10回）は、別の PC からの失敗も合わせて数える |

IP アドレスも記録したい場合は、サーバーを Linux で動かしてください。構成B を Docker Desktop で動かすときは、`server/.env.prod.docker` に `RECORD_CLIENT_IP=false` と書きます。

#### URL を変える

CA が元の URL 専用なので、作り直して、**全 PC に入れ直します**。DB と画像は残ります。

```bash
scripts/lan.sh backup
scripts/lan.sh compose down              # -v は付けない
docker volume rm wasm-exam-lan_ca        # CA だけを消す
# .env.lan の LAN_HOST を書き換える
scripts/lan.sh up
```

### 手動で構築する

すでに構成A・構成B で動かしている場合や、DB を別に用意している場合の方法です。Caddy が独自の CA を作り、証明書を発行します。

持ち込み PC には向きません。入れた端末は、この CA が発行したどのサイトの証明書も信用するようになるためです。証明書の警告を無視して使わせる運用も、偽のサイトを見分けられなくなるので避けてください。

1. **サーバーの IP アドレスを固定します**。
2. **URL を決めます**。
   - **名前を使う**（推奨）：`exam.internal` など。学内 DNS に登録するか、各 PC の hosts ファイル（Windows は `C:\Windows\System32\drivers\etc\hosts`）に `192.168.1.10 exam.internal` を書きます。`.local` は別の仕組みが使うので避けます。
   - **IP アドレスを使う**：`https://192.168.1.10`。名前の登録は要りませんが、IP アドレスを変えると URL も変わります。
3. **共通の準備を済ませます**。`CORS_ORIGIN` は、決めた URL（`https://exam.internal` か `https://192.168.1.10`）にします。
4. **`/etc/caddy/Caddyfile` を書きます**。

   名前を使う場合：

   ```
   exam.internal {
   	tls internal
   	encode zstd gzip
   	reverse_proxy 127.0.0.1:4000 {
   		transport http {
   			keepalive 60s
   		}
   	}
   }
   ```

   IP アドレスを使う場合（IP アドレスで開いたブラウザは接続先の名前を送らないので、`default_sni` で補います）：

   ```
   {
   	default_sni 192.168.1.10
   }

   192.168.1.10 {
   	tls internal
   	encode zstd gzip
   	reverse_proxy 127.0.0.1:4000 {
   		transport http {
   			keepalive 60s
   		}
   	}
   }
   ```

   ```bash
   sudo caddy validate --config /etc/caddy/Caddyfile
   sudo systemctl reload caddy
   ```

5. **CA の証明書を取り出します**。配るのは `root.crt` だけです。同じ場所の `root.key` は、**絶対にサーバーの外へ出さないでください**。

   ```bash
   sudo cp /var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt ~/exam-root.crt
   sudo chown "$USER" ~/exam-root.crt
   ```

6. **[各 PC に入れます](#各-pc-に証明書を入れる)**。
7. **443 番と 80 番を学内にだけ開け、[確認](#公開後の確認)します**。

- CA の証明書の期限は10年です。サイトの証明書は期限が短く、Caddy が自動で更新するので、Caddy は動かしたままにします。
- サーバーを入れ替えるときは `/var/lib/caddy` も移します。なくすと CA が作り直され、全 PC への配布からやり直しになります。このディレクトリのバックアップには秘密鍵が入るので、読める人を限ってください。

### 各 PC に証明書を入れる

まとめて構築した場合は、`http://サーバー/exam-root.crt` からダウンロードできます。

| OS | 方法 |
|---|---|
| Windows（まとめて） | グループポリシーの「コンピューターの構成」→「Windows の設定」→「セキュリティの設定」→「公開キーのポリシー」→「信頼されたルート証明機関」に取り込む |
| Windows（1台ずつ） | 管理者のコマンドプロンプトで `certutil -addstore -f Root exam-root.crt` |
| macOS | `sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain exam-root.crt` |

入れた後はブラウザを再起動します。Firefox で警告が残る場合は、Firefox の設定の「証明書を表示」→「認証局証明書」から取り込みます。電源を切ると元に戻る演習室の PC では、元のイメージに入れてください。

### インターネットにつながらない LAN で使う

生徒の PC かサーバーがインターネットに出られない場合は、次も必要です。

- **実行環境をサーバーから配信します**。`.env` に `SELF_HOST_RUNTIMES=1` を書いてビルドします。書かないと、エディタと C・Python の「実行」が公開 CDN を使おうとして失敗します（[学内サーバーからの配信](./operations.md#学内サーバーからの配信runtimes)）。
- **ビルドはインターネットに出られる場所で行います**。サーバーが出られない場合は、CPU の種類（x86-64 / ARM）が同じ別の PC でビルドし、イメージを運びます。

  ```bash
  # ビルドする PC（docker-compose.prod.yml が読むので、server/.env.prod.docker も用意しておく）
  SELF_HOST_RUNTIMES=1 docker compose -f docker-compose.prod.yml build
  docker save wasm-exam-app-server:latest wasm-exam-app-judge:latest | gzip > wasm-exam-images.tar.gz

  # サーバー（同じ版のリポジトリと、server/.env.prod.docker も置いておく）
  gunzip -c wasm-exam-images.tar.gz | docker load
  docker compose -f docker-compose.prod.yml up -d --no-build
  ```

- **時計を合わせます**。学内の NTP サーバーを使います。時計がずれると、試験の時間も証明書の検証も狂います。
- **[まとめて構築する](#まとめて構築する)方法の場合**は、次のようにします。

  ```bash
  # ビルドする PC
  LAN_HOST=x LAN_DB_PASSWORD=x docker compose -f docker-compose.lan.yml build
  docker pull postgres:16
  # サーバーが Windows なら、次も実行して docker save に wasm-exam-lan-cli:2 を加える
  # docker build -t wasm-exam-lan-cli:2 scripts/lan-cli
  docker save wasm-exam-lan-server wasm-exam-lan-judge wasm-exam-lan-proxy postgres:16 | gzip > wasm-exam-images.tar.gz

  # サーバー（同じ版のリポジトリも置いておく）
  gunzip -c wasm-exam-images.tar.gz | docker load
  LAN_NO_BUILD=1 scripts/lan.sh up 192.168.1.10
  ```

- AI 機能のモデルは含まれません。使う場合は[学内ミラー](./operations.md#pyodide--webllm-学内ミラーの必須ヘッダー)を用意します。

## 4. その他の方法

### 学内と VPN からだけ使えるようにする

学外からは組織の VPN を通して使わせる方法です。サーバーの設定は 2 と同じで、VPN の利用者から 443 番に届くよう、ファイアウォールと学内 DNS を設定してもらいます。

サーバーがインターネット側にある場合は、Caddy で接続元を絞れます。

```
exam.example.ac.jp {
	@outside not remote_ip 192.168.0.0/16 203.0.113.0/24
	respond @outside 403
	encode zstd gzip
	reverse_proxy 127.0.0.1:4000 {
		transport http {
			keepalive 60s
		}
	}
}
```

`203.0.113.0/24` は、学内からインターネットに出るときのグローバル IP アドレスに置き換えます。

### すでにあるリバースプロキシやロードバランサーの後ろに置く

組織のプロキシが別のサーバーにあり、そこで HTTPS を終える場合です。

1. `docker-compose.prod.yml` と同じ場所の `.env` に、プロキシから届くこのサーバーのアドレスを書きます。

   ```
   SERVER_BIND_ADDRESS=192.168.1.10
   ```

2. 4000 番に接続できる相手を、プロキシだけに絞ります。**Docker が公開するポートに ufw は効きません**。ネットワーク機器で絞るか、`DOCKER-USER` チェーンに書きます（例。`192.168.1.2` がプロキシ、`eth0` がそのネットワークの口。再起動後も残るように保存してください）。

   ```bash
   sudo iptables -I DOCKER-USER -i eth0 -p tcp -m conntrack --ctorigdstport 4000 ! -s 192.168.1.2 -j DROP
   ```

3. `TRUST_PROXY` を、`server` までに通るプロキシの段数にします。1段なら `1`、ロードバランサーと Caddy の2段なら `2` です。
4. `CORS_ORIGIN` は、生徒が開く URL のままです。
5. プロキシ側の本文の上限（50MB）、待ち時間（300秒）、COOP / COEP ヘッダーを消さないことを、[設定例](./operations.md#リバースプロキシの設定例)に合わせてもらいます。
6. プロキシとこのサーバーの間は暗号化されません。信頼できるネットワークの中だけで使ってください。

### 1台の PC で試す

構成A か B を起動し、同じ PC で `http://localhost:4000` を開きます。プロキシも証明書も要りません。`CORS_ORIGIN=http://localhost:4000` とし、`TRUST_PROXY` の行は消します。ほかの PC からは使えません。

### トンネル型のサービス（Cloudflare Tunnel、Tailscale など）

ルーターの設定なしで外から使えるようにできますが、授業での利用は勧めません。

- **Cloudflare Tunnel** など、サービス側で HTTPS を終えるものは、学籍番号・パスワード・答案が外部の事業者を平文で通ります。「個人情報は組織が管理する環境に置く」という本アプリの方針に合いません。使う場合は、組織の承認を得てください。
- **Tailscale** など、端末どうしをつなぐ VPN は、生徒全員の端末にアプリとアカウントが必要です。管理者が保守のために入る用途には向いています。

## 公開後の確認

1. **サーバーの外の PC から**、動作確認を実行します（リポジトリと Node.js 26 以降が必要）。

   ```bash
   npm run smoke -- https://exam.example.ac.jp
   # 3 の独自の証明書の場合
   NODE_EXTRA_CA_CERTS=exam-root.crt npm run smoke -- https://exam.internal
   ```

2. **生徒が使う PC のブラウザで**開き、次を確かめます。
   - 証明書の警告が出ず、ログインできる。
   - 開発者ツールのコンソールで `self.crossOriginIsolated` が `true` になる。
   - メニューの「自由に試す」で、授業で使う言語（C を使うなら必ず C も）を実行できる。
3. 教員のメニュー →「管理者メニュー」で「自己診断を実行」が成功する。
4. 外の PC から `http://サーバーのアドレス:4000` に**つながらない**。
5. 成績画面の「受験した端末」に、プロキシではなく生徒の PC の IP アドレスが出る（同じ NAT の内側の PC は、同じアドレスになります）。

### うまくいかないとき

| 症状 | 原因 / 対処 |
|---|---|
| ログインしてもログイン画面に戻る | HTTP で開いている。`https://` で開く |
| C だけ「読み込みに失敗しました」になる | HTTP で開いている、プロキシが COOP / COEP を消している、または CDN に届かない。`self.crossOriginIsolated` を確認 |
| 証明書の警告が出る | 3 では CA の証明書が入っていない。1・2 では、URL が証明書の名前と違う、中間証明書が抜けている、期限切れ、端末の時計のずれ |
| IP アドレスで開くと TLS のエラーになる | Caddyfile に `default_sni` がない |
| Caddy が証明書を取得できない（1） | DNS がサーバーを指しているか、80 番と 443 番が外から届くか。`journalctl -u caddy` を確認 |
| 502 になる | `server` が起動していない。`docker compose -f docker-compose.prod.yml ps` と `logs server` を確認 |
| Windows で、コンテナのログに `set: illegal option -` や `not found` が出て起動を繰り返す | `.sh` ファイルの改行が Windows の形式になっている。`git pull` で最新にして `scripts\lan.cmd up` を実行し直す |
| `server` が DB につながらず終了する | 構成B で `localhost` を指定している、`pg_hba.conf` かファイアウォールで拒否されている、パスワードの記号を変換していない |
| 全員が一度にログインできなくなる（429） | `TRUST_PROXY` の段数が違い、全員が同じ IP アドレスに見えている |
