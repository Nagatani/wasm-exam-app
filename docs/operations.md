# 運用ガイド

本番環境の設定・運用のリファレンスです。**初めて構築するときは、[セットアップの選び方](./setup.md)から手順書を選んでください**。ここには、構築した後の運用と、設定の詳細をまとめています。

コマンドは、手順書3・4 の構成B（`docker-compose.prod.yml`）と、構成A のものです。[手順書2（Docker での簡単セットアップ）](./setup-docker.md)で構築した場合は、起動・停止・バックアップ・更新に `scripts/lan.sh` を使い、ここの `docker compose -f docker-compose.prod.yml …` は `scripts/lan.sh compose …` に、`server/.env.prod.docker` は `.env.lan` に読み替えます（`.env.lan` に書けるのは、[手順書2 の「設定を変える」](./setup-docker.md#設定を変える)と、下の「Docker Compose」の表の judge の設定だけです）。

## 構成

本番では**フロントエンドの本番ビルドを `server` が配信**します。画面と API が1プロセス・1ポートになるので、リバースプロキシ（TLS 終端）の後ろに `server` を1つ置くだけで済みます。構成は2通りで、違いは「`server` をコンテナで動かすか、ホストで動かすか」です。**通常は構成B を使ってください。**

### 構成B（推奨）：Docker Compose でまとめて実行

```
[ブラウザ] ──► [リバースプロキシ (TLS)] ──► [server コンテナ (:4000)] ──► [外部の PostgreSQL]
                                                    │
                                                    └─ Docker の内部ネットワークのみ ──► [judge コンテナ]（外向き通信不可・ポート非公開）
```

`server` もコンテナ化し、judge と同じ Docker 内部ネットワーク（`internal: true`）に置いて `http://judge:8080` で到達させます。judge はホストにポートを公開しないので、**生徒のコードを実行する judge の外向き通信を遮断できます**。ビルドもマイグレーションもコンテナ内で行うので、ホストに Node は要りません。

### 構成A：ホストで `npm start`

```
[ブラウザ] ──► [リバースプロキシ (TLS)] ──► [server (Node, :4000, ホストプロセス)]
                                              ├─ 静的配信: フロントエンドの本番ビルド (dist/)
                                              ├─ API: /api/*
                                              ├─► [PostgreSQL]
                                              └─► [judge コンテナ (127.0.0.1:4001)]
```

`server` をホストの Node で動かし、pm2 や systemd で管理したい場合の構成です。`server` がホストの公開ポート経由で judge に到達するため、**judge の外向き通信は遮断できません**（後述「judge のネットワーク遮断」）。

後から構成を切り替えても構いません。ただし、`docker-compose.yml` と `docker-compose.prod.yml` を同じディレクトリで**同時に起動しないでください**。同じプロジェクト名になり、judge がどちらかの定義で上書きされます。切り替えるときは先に `down` してください（`npm run deploy` と `npm run dev:all` は、構成B のコンテナがあると中止します）。

## 必要なもの

- Docker（judge 用。構成B では `server` もコンテナで動かします）
- PostgreSQL **16 以降**（16 と 19 で動作を確認しています。本番は管理された PostgreSQL を推奨。`docker-compose.yml` の `db` は開発用）
- Node.js **26 以降**（LTS。構成A のみ。構成B ではホストに不要）

## デプロイ手順（構成B・推奨）

手順は、証明書と DNS の用意のしかたに応じて、[3. 組織の DNS と証明書を使う](./setup-lan.md)か [4. Linux への詳細セットアップ](./setup-linux.md)にあります。`docker-compose.prod.yml` が judge と `server`（フロントエンド同梱、イメージは `server/Dockerfile`）をまとめて起動します。PostgreSQL は別に用意するので、このファイルに `db` サービスはありません。

起動のコマンドは `docker compose -f docker-compose.prod.yml up -d --build` です（ホストに Node.js があれば、`npm run docker:prod` でも同じです）。

- **DB マイグレーションは `server` コンテナの起動時に自動で適用されます**（`node server/dist/cli/migrate.js`。未適用のものがなければ何もしません）。適用に失敗した場合はサーバーを起動せずにコンテナが終了するので、`logs server` で原因を確認してください。手動で適用したい場合は `server/.env.prod.docker` に `MIGRATE_ON_START=false` を設定します。
- リバースプロキシは `127.0.0.1:4000` に向けます。`server` のポート 4000 は**このホスト自身からの接続だけ**を受け付けます（外から直接 4000 番に接続しても届きません）。生徒・先生は、これまでどおりリバースプロキシの URL（`https://…`）からアクセスします。直接公開すると TLS を通らないうえ、`TRUST_PROXY=1` のもとで `X-Forwarded-For` を偽ってログイン試行の上限をすり抜けられるためです。Docker が公開するポートは ufw / firewalld の設定を通らないので、ファイアウォールでは防げません。
- リバースプロキシが別のホストや別のコンテナにある場合は、そこから届くアドレスを `SERVER_BIND_ADDRESS`（`docker-compose.prod.yml` と同じ場所の `.env` か、実行時の環境変数）に指定します（例：`SERVER_BIND_ADDRESS=10.0.0.5`）。`0.0.0.0` にするとすべての通信先に公開されるので、その場合はファイアウォールなどで 4000 番への直接アクセスを必ず塞いでください。

### リバースプロキシの設定例

既定値のままだと、画像の追加（nginx の本文の上限は 1MB）や、時間のかかる Java の提出・検証（nginx の待ち時間は60秒）が途中で切れます。`npm run smoke -- https://…` は、大きな本文が届くかも確かめます。

nginx：

```nginx
server {
  listen 443 ssl;
  server_name exam.example.ac.jp;
  # ssl_certificate / ssl_certificate_key

  client_max_body_size 50m;      # 試験の取り込みが最大 50MB
  gzip on;
  gzip_proxied any;
  gzip_types text/plain text/css application/javascript application/json image/svg+xml application/wasm;

  location / {
    proxy_pass http://127.0.0.1:4000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 300s;     # Java の検証・再採点の待ち時間
  }
}
```

Caddy（証明書は自動。`X-Forwarded-For` も既定で付きます。本文の大きさに上限はありません）：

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

- 使い回す接続を待機させる時間は、サーバー側の75秒より短くします（長いと、切れる瞬間の要求が 502 になることがあります）。nginx の `upstream` で `keepalive` を使う場合の既定は60秒なので、そのままで構いません。
- サーバーが付ける COOP / COEP / CSP のヘッダー（[HTTP ヘッダー](#http-ヘッダー)）は、消したり上書きしたりしないでください。
- プロキシが2段以上あるときは、`TRUST_PROXY` を段数に合わせます。

## デプロイ手順（構成A）

DB・DNS・証明書・Caddy・ファイアウォールの用意は、[手順書3](./setup-lan.md)か[4](./setup-linux.md)と同じです。構成A の `server` は**すべてのアドレスで 4000 番を待ち受ける**ので、必ずファイアウォールで塞いでください（ufw が効きます）。DB の接続先は `localhost` と書けます。

```bash
# 1. 取得
git clone <リポジトリ> && cd wasm-exam-app

# 2. サーバーの環境変数（server/.env、server/.env.example をもとに作成）
cp server/.env.example server/.env
#    DATABASE_URL=postgresql://USER:PASS@HOST:5432/DBNAME
#    PORT=4000
#    CORS_ORIGIN=https://exam.example.ac.jp      # 画面を配信するオリジン
#    NODE_ENV=production                         # セッション Cookie に Secure が付く（HTTPS 必須）
#    JUDGE_URL=http://localhost:4001             # 本採点・Java の提出用
#    JUDGE_CONCURRENCY=2                         # judge の JUDGE_MAX_CONCURRENT と同じ値に
#    ALLOW_SIGNUP=false                          # 名簿から一括作成で運用する場合
#    TRUST_PROXY=1                               # リバースプロキシ経由の場合

# 3. インストール・ビルド・マイグレーション・judge の起動をまとめて実行
npm run deploy

# 4. サーバーを起動（常駐させる設定は「常駐と監視」）
npm start
```

- `npm run deploy` は次を順に実行し、どこかで失敗したらそこで止まります：`npm ci`（ルートと `server/`）→ `npm run build:full`（エディタや C・Python の実行環境の取得を含む。初回は約135MB）→ マイグレーションの適用（`npm --prefix server run db:migrate`）→ `docker compose up -d --build judge`（応答を待つ）。ビルドが失敗した場合は DB に触れません。
- judge を別の場所で動かしている場合は `npm run deploy -- --no-judge` で judge の手順を省きます。CPU を増やす場合は「採点の処理能力」を参照してください。
- フロントエンドのビルド設定はリポジトリの `.env.production` にあります（`VITE_API_BASE_URL` が空なので、API 呼び出しが同一オリジンの相対パス `/api/...` になり、どのホスト名で配信しても同じビルドが動きます）。このファイルは編集せず、サーバーごとの設定（`VITE_WEBLLM_MODEL_BASE_URL` など）は `.env.production.local`（Git 管理外）に書いてください。

### 時刻合わせ

試験の開始・終了と持ち時間は、サーバーの時計で決まります。サーバーと DB のホストの両方で NTP（`timedatectl` の `System clock synchronized: yes` など）が有効か確認してください。ずれがあると、管理者メニューの「サービス状態」と `npm run smoke` が知らせます。

## アップグレード

授業や試験の直前は避け、次の順で行います。

1. **バックアップを取る**（[バックアップ・リストア](#バックアップリストア)。DB と画像の両方）。マイグレーションは前に進めるだけで、元に戻す手段はバックアップだけです。
2. **いまの版を控える**：`git rev-parse HEAD`（構成A は、前回の `npm run deploy` の版が `server/.deployed-commit` にも残っています）。
3. **更新する**（下記）。
4. **確認する**：`npm run smoke -- https://exam.example.ac.jp`。管理者メニューの「自己診断を実行」も行います。

**構成B**

```bash
git pull
touch .env && sed -i '/^APP_VERSION=/d' .env
echo "APP_VERSION=$(git rev-parse --short HEAD)" >> .env
docker compose -f docker-compose.prod.yml up -d --build   # judge・server を作り直して再起動（マイグレーションは起動時に適用）
```

`APP_VERSION` は、イメージ（`wasm-exam-app-server`・`wasm-exam-app-judge`）に付ける版の名前です。版ごとにイメージが残るので、前の版へすぐ戻せます。`docker-compose.prod.yml` と同じ場所の `.env` に書くので、以後の `docker compose` も同じ版を使います（書かなければ `latest`）。

**構成A**

```bash
git pull
npm run deploy
# server を再起動（pm2 restart / systemctl restart など）
```

適用していないマイグレーションがある場合、`npm run deploy` は DB を変える前にバックアップを取ったかを確認します（新しい DB では確認しません）。スクリプトから実行する場合は、バックアップを取ったうえで `npm run deploy -- --backed-up` とします。

### PostgreSQL のメジャー版を上げる

アプリの更新とは別の日に、授業のない時期に行います。

1. server を止め、[バックアップ](#バックアップリストア)を取ります。
2. 管理された PostgreSQL では、そのサービスのアップグレード機能を使います。自前で動かしている場合は、新しい版のデータベースを別に用意し、バックアップをリストアします（メジャー版が違うと、データのディレクトリはそのままでは使えません）。公式の Docker イメージは 18 から、ボリュームの場所が `/var/lib/postgresql/data` ではなく `/var/lib/postgresql` になっています。
3. `pg_dump` / `pg_restore` も、サーバーと同じかそれより新しい版にします。
4. server を起動し、`npm run smoke` と、主なテーブルの件数で確認します。

### 切り戻し

更新で問題が起きたら、まず**更新でマイグレーションが適用されたか**を確認します：`git diff --name-only <前の版> HEAD -- server/db/migrations` に何か出れば、適用されています。

| 場合 | 戻し方 |
|---|---|
| マイグレーションなし | コードだけを戻します（下記） |
| マイグレーションあり | server を止め、更新前のバックアップをリストアしてから、コードを戻します。**更新後に行われた受験・提出は失われます**。提出が始まっている場合は、戻さずに修正版を出すことを先に検討してください |

- **構成A**：`git checkout <前の版>` → `npm run deploy` → server を再起動。
- **構成B**：`git checkout <前の版>` のうえで、イメージが残っていれば `.env` の `APP_VERSION` を前の版の短い名前に書き換えて `docker compose -f docker-compose.prod.yml up -d --no-build`、なければ `docker compose -f docker-compose.prod.yml up -d --build`。
- 戻した後も `npm run smoke` で確認します。元の更新に戻るときは `git checkout main` です。

マイグレーションの適用状況は、構成A では `npm --prefix server run db:status`、構成B では `docker compose -f docker-compose.prod.yml logs server` の起動時の出力で確認できます。

データベースがコードより新しいまま（切り戻しでバックアップのリストアを忘れたときなど）では、`db:migrate` とコンテナの起動は、足りないマイグレーションの名前を表示して止まります。追加された列を使わないだけで互換だと分かっている場合に限り、`MIGRATE_ALLOW_NEWER=true` を付けて続けられます。

## 環境変数の一覧

### サーバー（実行時）

構成A は `server/.env`、構成B は `server/.env.prod.docker` に書きます。変更したらサーバーを再起動してください（構成B は `docker compose -f docker-compose.prod.yml up -d` でコンテナを作り直します）。

| 変数 | 既定 | 内容 |
|---|---|---|
| `DATABASE_URL` | なし（必須） | PostgreSQL の接続先（[書き方](./setup-reference.md#database_url)） |
| `DATABASE_POOL_SIZE` | 10 | DB への最大接続数（1〜100） |
| `DATABASE_TIMEOUT_SECONDS` | 30 | DB の1つの処理にかけてよい秒数。超えたら中止して 503 を返す（0 で無制限。マイグレーションは対象外） |
| `PORT` | 4000 | 待ち受けるポート（構成B では変えないでください） |
| `NODE_ENV` | なし（構成B のイメージは `production`） | `production` でセッション Cookie に `Secure` が付く（HTTPS 必須） |
| `CORS_ORIGIN` | `http://localhost:5173` | 画面を配信するオリジン。生徒が開く URL のホスト名まで（[書き方](./setup-reference.md#cors_origin)） |
| `TRUST_PROXY` | `false` | 信頼するリバースプロキシの段数（[ログイン・アカウントの保護](#ログインアカウントの保護)） |
| `RECORD_CLIENT_IP` | `true` | `false` で、「受験した端末」に IP アドレスを記録しない（[Docker Desktop で動かす場合](./setup-docker.md#docker-desktop-では-ip-アドレスを記録しない)） |
| `ALLOW_SIGNUP` | `true` | `false` で新規登録を閉じる（同上） |
| `LOGIN_MAX_FAILURES` / `LOGIN_MAX_FAILURES_PER_IP` / `LOGIN_LOCKOUT_MINUTES` | 10 / 300 / 15 | ログイン失敗の上限（学籍番号と IP の組 / IP 全体）とロックの分数（同上） |
| `DISPLAY_TIME_ZONE` | `Asia/Tokyo` | 成績 CSV の提出日時のタイムゾーン |
| `SESSION_CLEANUP_INTERVAL_HOURS` | 6 | 期限切れセッションを削除する間隔（0 で無効） |
| `JUDGE_URL` | なし | judge の URL（構成B は compose が設定） |
| `JUDGE_CONCURRENCY` ほか `JUDGE_*`・`GRADING_*` | — | [負荷制御の設定](#負荷制御の設定) |
| `CSP_MODE` / `CSP_EXTRA_SOURCES` | `report` / なし | [Content-Security-Policy](#content-security-policycsp) |
| `UPLOADS_DIR` | `server/uploads` | 問題文の画像の保存先（構成B では変えないでください） |
| `RUNTIMES_DIR` | `server/runtimes` | `/runtimes` で配信する実行環境の置き場所（構成B では変えないでください） |
| `RUNTIMES_CHECK_INTERVAL_HOURS` | 24 | 配信する実行環境を照合し、足りないものを取り直す間隔（0 で無効。[学内サーバーからの配信](#学内サーバーからの配信runtimes)） |
| `CLIENT_DIST_PATH` | `dist` | 配信するフロントエンドのビルド（通常は変更不要） |
| `UV_THREADPOOL_SIZE` | Node.js の既定 4（構成B は 16） | [ログインの集中への対策](#uv_threadpool_sizeログインパスワード変更ラッシュ対策)。Node.js の起動前に必要なので、構成A では `.env` ではなくシェルや systemd / pm2 の設定に書く |
| `MIGRATE_ALLOW_NEWER` | なし | `true` で、データベースがこのコードより新しくても `db:migrate`・起動を続ける（[切り戻し](#切り戻し)） |
| `MIGRATE_ON_START` | `true` | 構成B のみ。`false` で起動時のマイグレーションを省く |

### Docker Compose

シェルの環境変数か、compose ファイルと同じ場所の `.env` に書きます。

| 変数 | 既定 | 内容 |
|---|---|---|
| `JUDGE_CPUS` / `JUDGE_MEM_LIMIT` / `JUDGE_MAX_CONCURRENT` | 2.0 / 1g / 2 | judge の CPU・メモリ・同時実行数（[採点の処理能力](#採点の処理能力一斉提出への備え)） |
| `SERVER_BIND_ADDRESS` | `127.0.0.1` | 構成B のみ。4000 番を公開するアドレス |
| `SELF_HOST_RUNTIMES` | 1 | 構成B のみ。実行環境をイメージに含めて配信する。`0` で公開 CDN を使う（[学内サーバーからの配信](#学内サーバーからの配信runtimes)） |
| `JUDGE_CONCURRENCY` / `UV_THREADPOOL_SIZE` | `JUDGE_MAX_CONCURRENT` と同じ / 16 | 構成B のみ。`server` コンテナに渡す値（`server/.env.prod.docker` の値より優先） |

### フロントエンド（ビルド時）

`.env.production.local` に書き、変更したら再ビルドします。構成B のイメージは `VITE_RUNTIMES_BASE_URL` を `SELF_HOST_RUNTIMES` から設定します。

| 変数 | 既定 | 内容 |
|---|---|---|
| `VITE_API_BASE_URL` | 空（同一オリジン） | 本番では空のままにする |
| `VITE_RUNTIMES_BASE_URL` | `/runtimes` | Pyodide・Monaco・clang の配信元。空にすると公開 CDN |
| `VITE_PYODIDE_BASE_URL` | なし | Pyodide だけの配信元（指定すると上より優先） |
| `VITE_WEBLLM_MODEL_BASE_URL` / `VITE_WEBLLM_WASM_BASE_URL` | なし（Hugging Face / GitHub raw） | AI 機能のモデルと wasm の配信元（[学内ミラーの必須ヘッダー](#pyodide--webllm-学内ミラーの必須ヘッダー)） |

## HTTP ヘッダー

### 必須：COOP / COEP

画面（HTML）を配信する層は、次の2つを**必ず**返す必要があります。

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

これがないと **C**（`SharedArrayBuffer` を使用）と **Python**（Pyodide）がブラウザで動きません。

- `server` が全レスポンスに付けているので、`server` から配信するなら追加設定は不要です。
- リバースプロキシがこれらを**削除・上書きしない**よう注意してください（`proxy_hide_header` や `more_clear_headers` など）。
- 確認方法：ブラウザの DevTools コンソールで `self.crossOriginIsolated` が `true` であること。

あわせて `X-Content-Type-Options: nosniff` と `Referrer-Policy: strict-origin-when-cross-origin` も付けています（アップロード画像の誤解釈防止と、試験 ID を含む URL の外部送信防止）。これらもプロキシで消さないでください。

### Content-Security-Policy（CSP）

外部から読み込んでよい取得先を許可リストで限定します。許可しているのは jsDelivr（Monaco エディタ・Pyodide）、Wasmer のレジストリ `registry.wasmer.io`（C の clang。学内サーバーから配信する場合は使いません）、Hugging Face / GitHub raw（AI 機能のモデル）です。環境変数 `CSP_MODE` で動作を選びます。

| `CSP_MODE` | 動作 |
|---|---|
| `report`（既定） | `Content-Security-Policy-Report-Only` を送る。**何もブロックしない**。違反はブラウザが `/api/csp-report` に報告し、サーバーログに `CSP violation: ...` と出る（1分あたり最大30行） |
| `enforce` | 適用する（許可リスト外の読み込みをブロック） |
| `off` | 送らない |

- まず `report` のまま授業で一通り使い（C・Python・AI 機能を使うならそれも）、ログに `CSP violation` が出ないことを確認してから `enforce` にしてください。
- Monaco・JS/TS・Python・C・Java（Demitasse）は `enforce` で動作することを自動テストで確認しています。AI 機能（WebLLM）も、実際のモデル（Qwen3.5 4B）のダウンロードと AI作問サポートの下書き生成（Java の解答例を judge で実行して期待値を求める流れを含む）で、`enforce` のまま違反が出ないことを確認しています（自動テストではありません）。学内ミラーなど既定以外の配信元を使う場合は、まず `report` で確かめてください。
- Pyodide を別ホストに置いた場合は、`CSP_EXTRA_SOURCES` にその origin を空白区切りで追加してください（同一オリジンなら不要）。

## judge（採点・Java 実行）

judge は生徒のコードをコンパイル・実行するサンドボックスのコンテナです。

- **本採点はすべて judge で行います**。試験の最終提出・時間切れの自動提出・再採点では、全言語（C / Java / JS / TS / Python）の下書きを judge が実行して採点します。生徒の「実行」（お試し）はすべてブラウザ内です（Java は Demitasse による簡易実行）。
- **judge はブラウザと同じ実行環境で採点**するので、「実行」と本採点で結果がずれません（Java を除く。Java は「実行」が Demitasse、採点が JDK 25 です）。C は clang 16 で WebAssembly（wasm32-wasi）にして Node の WASI で実行、Python はブラウザと同じ版の Pyodide、JS/TS はブラウザと共通の入出力コード（`judge/runner/shared/`）を使います。時間制限もブラウザと同じ（C/JS/TS 10秒・Python 15秒。テストケースごとの設定は Java のみ有効）。
- 最終提出は押した時点で確定し（提出時刻もその時点）、採点は裏で行います（生徒の画面は待ち順付きの「採点中」→数秒で結果）。**judge が止まっていても提出は失われません**。「採点中」のまま `GRADING_RETRY_MS`（既定5秒）を基底とした指数バックオフ（ジッター付き・上限60秒）で再試行し、それでも駄目なら次項の見回りが judge の復旧後に採点し直します。サーバーを再起動しても、採点中の受験は起動時に再開されます。
- **採点の見回り**：1分ごと（`GRADING_SWEEP_INTERVAL_SECONDS`）に、①制限時間を過ぎたのに誰も画面を開いていない受験を締切時刻で自動提出し、②再試行を使い切った「採点中」の受験を、judge が応答するようになっていれば採点し直します。サーバーの再起動や誰かのアクセスを待たずに結果がそろいます。
- **試験には judge が必須です**。`JUDGE_URL` が空だと、試験の最終提出は受け付けますが「採点中」のまま採点されず（judge を設定して再起動すると採点されます）。公開前チェックでもエラーになります。演習の C / JS / TS / Python は生徒のブラウザの実行結果で判定するので、judge がなくても使えます（Java は「実行」だけでき、提出には judge が必要です）。
- **サンドボックスはコンテナ自体**です。`cap_drop: ALL`・`read_only`・tmpfs の作業領域（`noexec`）・`pids_limit`・`mem_limit`・`cpus`・`no-new-privileges`・非 root ユーザーで動かし、生徒のコードはホストでは一切実行しません。
- **プログラムの隔離**：コンテナの中では、judge 本体も生徒のプログラムも同じユーザーで動きます（ユーザーを分けるには、上で外した権限が必要なため）。その代わり、プログラムとコンパイラは `judge/sandbox.c` を通して起動し、ほかのプロセスの停止・読み書き、自分の作業フォルダ以外への書き込み、ほかの採点のファイルの読み取り、IP 通信をカーネルの機能（seccomp と Landlock）で禁止します。メモリが足りないときは、judge 本体より先にプログラムが止められます。起動時のログに `sandbox: seccomp, landlock=N` と出ます。**Landlock には Linux 5.13 以降が必要**です。`landlock=0` と警告が出る環境では、ファイルとメモリの読み取りの禁止が効かないので、カーネルを更新してください。seccomp が使えない環境では judge は起動しません。
- **残ったプロセスの停止**：プログラムが終わるたびに、実行中の採点に属さないプロセス（Java から起動して残したプロセスなど）をすべて止めます。止めたときは judge のログに `killed N leftover process(es)` と出ます。
- **イメージの中身**：JDK 25（Java）、clang 16 + wasi-libc（C）、Node 26 + `judge/runner/`（JS/TS/Python。Pyodide と sucrase はブラウザと同じ版に固定）。Python はビルド時に作る Pyodide のメモリスナップショットから提出ごとに新しいインタープリタを復元します（生徒のコードを動かす前の状態なので、提出どうしが影響し合うことはありません）。
- `judge/`（`judge/runner/shared/` を含む）を変更したら、judge イメージの再ビルドが必要です。

### 接続・確認

| | 構成A（`docker-compose.yml`） | 構成B（`docker-compose.prod.yml`） |
|---|---|---|
| 到達方法 | ホストの `127.0.0.1:4001`（外部には非公開）。`JUDGE_URL=http://localhost:4001` | 内部ネットワークの `http://judge:8080`（`JUDGE_URL` は compose が設定） |
| ログ | `docker compose logs -f judge` | `docker compose -f docker-compose.prod.yml logs -f judge` |
| ヘルスチェック | `curl http://localhost:4001/health` | `docker compose -f docker-compose.prod.yml ps`（judge・server とも Docker の healthcheck 付き。server は judge の起動後に始まりますが、judge が壊れていても起動します） |

教員画面の右上のアイコン（メニュー）→「管理者メニュー」の「サービス状態」でも DB と judge の状態を確認できます。

### 動作確認（授業・試験の前に）

- **`npm run smoke -- <URL>`**（例：`npm run smoke -- https://exam.example.ac.jp`）：稼働中のサーバーを外から確認します。プロセスの応答、DB と judge への接続、`index.html` の配信と必須ヘッダー（COOP / COEP / CSP / nosniff）、`/assets` のキャッシュ、学内配信している場合は `/runtimes` の Pyodide・Monaco・clang。問題があれば終了コード 1 で終わるので、デプロイ後の確認や cron に使えます。
- 教員アカウントを `SMOKE_USER` / `SMOKE_PASSWORD` で渡すと、下の自己診断も実行します。
- **採点環境の自己診断**（メニュー →「管理者メニュー」→「自己診断を実行」、または `POST /api/admin/self-test`）：5言語の模範解答を judge で実行し、本番の採点と同じ判定処理で AC になるかを確かめます（数秒〜十数秒）。
- **`GET /api/health`**（認証不要）：`{ ok, db, judge, grading }` を返し、DB か judge が使えないと 503。`grading` は、10分以上採点を待っている受験があると `delayed` になります（このときも、DB と judge が使えれば 200）。外部の監視サービスから定期的に叩く用途を想定しています（結果は5秒キャッシュ。個人情報は含みません）。`/health` はプロセスが動いているかだけを返します（Docker の healthcheck はこちらを使うので、judge が止まっても server は再起動されません）。

### 停止・再起動

- `docker stop` や Ctrl+C（SIGTERM / SIGINT）を受けると、新しい接続を止め、処理中のリクエストを最大8秒待ってから終了します。
- 採点の途中で止めても失われません。「採点中」の受験は次の起動時に再開されます。

### 負荷制御の設定

| 変数 | 設定する側 | 既定 | 内容 |
|---|---|---|---|
| `JUDGE_CONCURRENCY` | server | 2 | server が同時に judge へ送る最大数。**judge の `JUDGE_MAX_CONCURRENT` と同じ値に**（構成B は compose が揃えます） |
| `GRADING_CONCURRENCY` | server | `JUDGE_CONCURRENCY` の2倍 | 同時に採点処理を進める受験の数 |
| `JUDGE_REQUEST_TIMEOUT_MS` | server | 60000 | judge への1リクエストのタイムアウトの下限（テストケース数・言語の制限時間から長めに自動計算） |
| `JUDGE_INTERACTIVE_MAX_QUEUE` | server | 30 | Java の演習の提出・教員の解答例検証の待ち行列の上限（超過は 429） |
| `JUDGE_INTERACTIVE_WAIT_TIMEOUT_MS` | server | 25000 | Java の演習の提出・教員の解答例検証の待ち時間の上限 |
| `GRADING_RETRY_MS` / `GRADING_MAX_RETRIES` | server | 5000 / 8 | 採点失敗時の再試行の間隔（指数バックオフの基底）と回数 |
| `GRADING_SWEEP_INTERVAL_SECONDS` | server | 60 | 採点の見回りの間隔（0 で無効） |
| `SETTLE_HOLD_SECONDS` | server | 300 | 起動してから、締切を過ぎた受験の自動提出を待つ秒数。止まっていた間に締切が来た生徒の時間を、教員が延長できるようにするため（0 で待たない、最大 3600） |
| `JUDGE_MAX_CONCURRENT` | judge（compose） | 2 | コンテナ内の同時コンパイル・実行数 |
| `JUDGE_CPUS` | judge（compose） | 2.0 | judge に割り当てる CPU |
| `JUDGE_MEM_LIMIT` | judge（compose） | 1g | judge のメモリ上限 |

- Java の演習の提出と教員の解答例検証は、裏の採点より**優先して**処理されます（最終提出が殺到しても採点待ちの後ろに並びません）。教員の再採点（`regrade`）はバックグラウンド優先度で実行されるため、これらを妨げません。生徒の「実行」は Java もブラウザ内なので judge を使いません。
- judge を使う操作（Java の演習の提出・教員の解答例検証）は、ユーザーあたり同時1件までです（超過は即 429）。裏の採点は順番待ちになるだけです。
- `server` は**単一インスタンスで運用してください**。同時実行の制御・ログイン試行の記録はプロセスのメモリ上にあるため、複数インスタンスにすると制限が正しく効きません。
- judge も1台です。処理能力は judge に割り当てる CPU（`JUDGE_CPUS` と `JUDGE_MAX_CONCURRENT`）で調整します（下記）。
- 数値の設定などは `server/src/config.ts` が起動時に検証します（全項目は「[環境変数の一覧](#環境変数の一覧)」）。値が不正（例：`JUDGE_CONCURRENCY=four`）だとエラーを出して起動しません。起動ログの `config:` 行に、実際に使われる主な値が出ます。

### 採点の処理能力（一斉提出への備え）

最終提出は押した時点で確定するため、同時に何人提出しても提出そのものは遅れません（100人同時でも応答は最大約0.2秒）。「採点中」から結果が出るまでの時間は、judge に割り当てた **CPU 数にほぼ比例して短くなります**。

実測値（8コアの開発機。生徒100人が 5問〈C・JS・TS・Python・Java 各1問、テストケース各5件〉の試験を同時に最終提出）：

| judge の設定 | 全員の採点完了 | 半数の採点完了 |
|---|---|---|
| 2コア・同時2（既定） | 約57秒 | 約33秒 |
| 4コア・同時4 | 約35秒 | 約21秒 |
| 6コア・同時6 | 約27秒 | 約17秒 |

- 問題1問（テストケース5件）あたりの judge の CPU 消費の目安：C 約0.1秒、JS/TS 約0.12秒、Java 約0.2秒、Python 約0.45秒。
- **数十人〜100人規模なら既定（2コア）でも1分前後で全員の採点が終わります**。早く結果を返したい場合は、サーバーのコア数に余裕があれば judge に多く割り当ててください（例：8コアのサーバーなら4〜6コア）。
- 変更方法（構成A）：`JUDGE_CPUS=4 JUDGE_MAX_CONCURRENT=4 JUDGE_MEM_LIMIT=2g docker compose up -d judge` とし、`server/.env` の `JUDGE_CONCURRENCY=4` に揃えてサーバーを再起動。構成B：同じ変数を `docker compose -f docker-compose.prod.yml` の実行時（シェルまたは `.env`）に指定すれば、server 側も自動で揃います。
- メモリの目安は同時実行1つあたり最大 300MB 程度（Python。Java はヒープ上限 128MB と JVM 自体のぶんで 250MB 程度）。judge 自身も 300MB ほど使うため、`JUDGE_MEM_LIMIT` は「同時実行数 × 0.3GB ＋ 0.4GB」以上にしてください（同時2なら 1GB＝既定、同時4なら 1.6GB。余裕があれば多めに）。足りないと、コンテナのメモリ不足で別の生徒の実行が強制終了されることがあります。judge はその実行を1回の採点につき2回までやり直し、それでも止められたときだけ RE にして、提出の詳細に「環境による強制終了の可能性」と表示します。judge のログの `a program was killed (137)` が増えていたら、`JUDGE_MEM_LIMIT` を増やすか同時実行数を減らし、該当する提出を再採点してください。
- 採点が混んでいる間も、Java の演習の提出・教員の解答例検証は優先処理されて約0.5秒で返ります（生徒の「実行」はブラウザ内なので採点の混雑に影響されません）。
- 自分の環境で測る場合は `server/scripts/loadtest-grading.ts`（使い方はファイル冒頭）を使ってください。

### judge のネットワーク遮断

`cap_drop` などはホストへの影響を制限しますが、**外向きのネットワーク通信は止めません**。judge は DB に触れず個人情報も持たないため漏洩の実害は小さいものの、クラウドのメタデータエンドポイント（`169.254.169.254` など）へのアクセスなど、踏み台にされるリスクは残ります。

**構成B ではこれを遮断しています**。judge は `internal: true` のネットワーク（judge と server だけが所属）にのみ接続し、ホストに公開ポートを持ちません。judge からは DNS 解決も IP 直接の接続もできず、server からは `http://judge:8080` で到達できます。server 自身は別の通常ネットワークにも所属しているので、外部の PostgreSQL などには普通に接続できます。

構成A のまま judge だけを `internal: true` にすることはできません（ホストで動く server から到達するために公開ポートが必要で、Docker Desktop では `internal: true` と公開ポートが両立しないため）。構成A で遮断したい場合は、ホストのファイアウォールで judge のブリッジネットワークからの外向き通信を落とす方法があります（Linux の例：`iptables -I DOCKER-USER -s <judge のサブネット> ! -d <server/db> -j DROP`）。

## ブラウザ側の実行環境の配信（一斉受験への備え）

C（clang ツールチェイン、初回 約106MB）と Python（Pyodide、初回 約10MB）はブラウザが初回に取得します。1クラスが一斉に取得すると学内回線を圧迫し、最初のコンパイルに数分かかることがあります。

- **生徒ダッシュボードの「実行環境の準備状況」**：開くと、その生徒の受験可能・開始前の試験と演習で使われている言語の分だけ自動で取得を始め、C / Python の状態（未取得 / 準備中 / 準備完了 / 取得失敗）を表示します（使わない言語は取得しません。C も Python も使わなければ表示もしません）。必要な分の準備がすべて終わると、このカードは表示されなくなります。その試験で使う言語の準備ができるまで「受験する」は押せません（受験中の回の再開は妨げません）。受験前にこのカードが消える（準備が終わる）まで待つよう生徒に案内してください。
- **演習室 PC の事前準備**：授業前に各 PC で生徒ダッシュボードを一度開いておくとブラウザにキャッシュされ、本番の一斉取得を避けられます。
- **配信元**：既定では、Pyodide（v0.28.0）・Monaco エディタ・clang の3つとも本アプリのサーバーから配信します（下記の「学内サーバーからの配信」）。
- **ブラウザへの保存**：clang（約110MB）は、取得後にブラウザの Cache Storage に保存し、次回からはダウンロードしません（ブラウザを再起動しても残ります）。サイズが大きく、通常の HTTP キャッシュでは空き容量の少ない PC で保存されないことがあるためです。使う前に毎回ハッシュで照合し、壊れていれば取り直します。Pyodide・Monaco は通常の HTTP キャッシュに任せています。消したい場合は、ブラウザの「サイトデータの削除」で消えます。
- **ログオフでプロファイルが消える演習室 PC**：ブラウザに保存したものも消えるため、毎回取得し直しになります。既定の「学内サーバーからの配信」なら、取得は学内ネットワーク内で済みます。

### 学内サーバーからの配信（`/runtimes`）

Pyodide・Monaco・clang（合計 約135MB）は、既定で本アプリのサーバー自身から配信します（セルフホスト）。一斉取得が学内ネットワーク内で済み、試験中に外部 CDN が使えなくなっても影響を受けません。同一オリジンなので、追加のヘッダーや CSP の設定は要りません。

| 時点 | すること |
|---|---|
| セットアップ・アプリの更新 | 構成A は `npm run deploy`（または `npm run build:full`）で `server/runtimes/` に、構成B はイメージのビルドでイメージの中に取得する。すでにそろっていればダウンロードしない |
| サーバーの起動時と24時間ごと | ファイルを照合値と比べ、**欠けているもの・壊れているものだけ**を取り直す。すべて正しければ、外部へは接続しない |
| 毎月 | GitHub Actions（`runtime-versions.yml`）が新しい版の有無を調べ、あれば Issue で知らせる |

- **状態の確認**：管理者メニューの「実行環境の配信」（`/teacher/admin/runtimes`）に、ライブラリごとの配信元と状態が出ます。その場で確認と取り直しもできます。
- **版は自動では上がりません**。ブラウザと採点サーバーの動きをそろえるために、`src/runner/runtimeVersions.js`（Pyodide は `judge/runner/shared/limits.js`）で固定しています。新しい版は、アプリを更新して `npm run deploy` かイメージの作り直しをしたときに取得します。古い版は自動では消えません。
- **取得元と検証**：Pyodide・Monaco は npm レジストリから（npm が完全性を検証）、clang は Wasmer のレジストリ（`registry.wasmer.io`）から取得します（固定した SHA-256 と照合）。ブラウザも clang を使う前に同じハッシュで照合します。プロキシが必要なら `HTTPS_PROXY` を設定してください。
- **間隔の変更**：サーバーの環境変数 `RUNTIMES_CHECK_INTERVAL_HOURS`（`0` で自動の確認をしない）。
- **置き場所の変更**（構成A）：`server/.env` の `RUNTIMES_DIR`。取得も配信もここを使います。手で取得するときは `npm run runtimes` です。
- **外部の CDN を使う**：構成A は `.env.production.local` に `VITE_RUNTIMES_BASE_URL=`（空）と書いて `npm run deploy`、構成B はリポジトリ直下の `.env` に `SELF_HOST_RUNTIMES=0` と書いてイメージを作り直します。
- `/runtimes/*` は版ごとのパスなので 1 年間の不変キャッシュを付けて配信しています。
- 以前からある `VITE_PYODIDE_BASE_URL` も引き続き使えます（指定すると Pyodide だけはそちらが優先されます）。

### AI 機能のモデル

AI作問サポート（教員）と AIヒント等（生徒・演習モードのみ）は、ブラウザ内 LLM（`@mlc-ai/web-llm`）をダウンロードして端末の WebGPU で推論します。設定画面でモデルを選べます。推奨は Qwen3.5 の 2B（約2.2GB）・4B（約3.9GB）・9B（約6.4GB）で、既定は教員の AI作問サポートが 4B、生徒の AIヒントが 2B です。生徒の端末が 4B を動かせそうなとき（`shader-f16` 対応・メモリ 8GB 以上・ダウンロード分の空き容量あり）は、生徒の AI 設定に 4B への切り替えを勧める案内が出ます。2B はヒントの誤りや同じ言葉の繰り返しが多いためです（ほかに Qwen3・Qwen2.5-Coder・Ministral 3・Gemma 4 E2B・Phi-4 Mini も選べます）。`shader-f16` 非対応の GPU では自動的に `q4f32_1` 版を使います。

- **オプトイン式なので、既定では誰もダウンロードしません**。右上のアイコン（メニュー）→「設定」→「AI機能」で有効にした人のブラウザにだけ入ります。使う予定がなければ有効化しないよう案内してください。
- 既定の配信元は Hugging Face / GitHub raw ですが、ビルド時に `VITE_WEBLLM_MODEL_BASE_URL` / `VITE_WEBLLM_WASM_BASE_URL` を指定することで**学内ミラーからの配信に切り替えられます**（後述「Pyodide / WebLLM 学内ミラーの必須ヘッダー」）。
- クラス全体で AI 機能を使う授業では、事前に各ブラウザでダウンロードを済ませておくことを推奨します。
- オプトインを切ってもモデルは残ります。削除するには設定の「AI機能」の「ダウンロード済みモデルをすべて削除してオフにする」（モデルごとなら一覧の「削除」）を使います（教員・生徒の両機能で同じキャッシュを共有しているため、どちらから削除しても両方に効きます）。

## 大規模運用・配信の最適化

100 人規模の同時受験・一斉提出に備える際の推奨設定です。

### 静的アセットのキャッシュとリバースプロキシ圧縮（gzip / brotli）

- Java の「実行」に使う Demitasse の wasm は、アプリと一緒に `/assets` から配信します。そのライセンスに従い、ビルドには `LICENSE` と `THIRD-PARTY-LICENSES.txt` も入れて、`/licenses/demitasse-wasm/` で配信しています（`vite.config.ts` がビルド時にパッケージからコピーします）。
- アプリにまとめて入っているライブラリ（React・KaTeX・WebLLM など）のライセンスは、ビルド時に `/licenses/third-party.txt` へ出力し、設定画面の「このアプリについて」からリンクしています。学内配信（`scripts/fetch-runtimes.mjs`）では、Monaco と Pyodide のライセンスの文書も一緒に置きます。
- C の「実行」に使う `@wasmer/sdk` は、ライセンス（`LICENSE.txt`）も含めて `/assets/wasmer-sdk-<版>/` からそのまま配信します。ライセンスは MIT に条件を加えたもので、月間100万ユーザーまたは月商100万米ドルを超える商用サービスで使う場合は、画面に「Wasmer」と表示する必要があります。
- `server` は Vite のハッシュ付きビルド成果物（`/assets/*`）に `Cache-Control: public, max-age=31536000, immutable`、`index.html`（SPA フォールバックを含む）に `Cache-Control: no-cache` を付与します。
- リバースプロキシ（Nginx / Caddy 等）で **gzip / brotli 圧縮**を有効にすると、JS/CSS バンドルや JSON 応答の転送量を削減できます（Nginx 例：`gzip on; gzip_types text/plain text/css application/javascript application/json image/svg+xml;`）。

### `UV_THREADPOOL_SIZE`（ログイン・パスワード変更ラッシュ対策）

- パスワードハッシュ（`scrypt`）は Node.js の libuv スレッドプール（既定 4）を使用します。
- コンテナ版（`server/Dockerfile`・`docker-compose.prod.yml`）では既定で `UV_THREADPOOL_SIZE=16` を設定しています（環境変数で上書き可能）。ホスト運用（構成A）で 100 人が一斉にログイン・初回パスワード変更を行う場合は、ホストの CPU コア数に応じて `UV_THREADPOOL_SIZE=8`〜`16` を指定してください。

### Pyodide / WebLLM 学内ミラーの必須ヘッダー

- 本アプリは `Cross-Origin-Embedder-Policy: require-corp` を有効化しています。Pyodide（`VITE_PYODIDE_BASE_URL`）や WebLLM のモデル／WASM を**別オリジン**の学内ミラーから配信する場合は、ミラー側の HTTP レスポンスに以下を必ず設定してください（同一オリジン配下からの配信では不要です）：
  ```
  Cross-Origin-Resource-Policy: cross-origin
  Access-Control-Allow-Origin: https://exam.example.ac.jp
  ```
- 別オリジンのミラーを使う場合は、`CSP_EXTRA_SOURCES` にもそのオリジンを追加してください。

## アカウント

### 最初の教員（管理者）アカウント

ユーザーが1人もいない状態で**最初にサインアップしたアカウントが教員になり、管理者**になります（2人目以降は生徒）。以降の教員は メニュー →「管理者メニュー」→「権限」の「教員への昇格」で、管理者は同じ画面の「管理者」で追加します。管理者はすべての試験を編集できます。

最初のアカウントを取り違えた場合などは、DB を直接更新して教員（管理者）にできます（列名はキャメルケースなので `"` で囲みます。開発環境のコンテナ名は `docker compose ps` で確認）。

```bash
docker exec wasm-exam-app-db-1 psql -U wasm_exam -d wasm_exam \
  -c "update users set role='TEACHER', \"isAdmin\"=true where \"studentNumber\"='<学籍番号>';"
```

### 生徒アカウントの一括作成と初期パスワード

教員は メニュー →「クラス管理」から、`学籍番号,氏名` の名簿で生徒アカウントを一括作成できます。

- 各アカウントにランダムな約12文字の**初期パスワード**が発行されます。初回ログインの直後（5分以内）は、初期パスワードを再入力せずに新しいパスワードへ変更できます。教員が配布用の用紙を（紛失時も）再印刷できるよう、初期パスワードは `users.initialPassword` に**平文で保存**されます。生徒が初回ログインでパスワードを変更すると消去され、以後は表示されません。教員用の画面・API からしか返しません。
- この平文保存が許容できない場合は、一括作成時の応答でのみ初期パスワードを返し、列を持たない方式に変更してください。
- 配布用の用紙は印刷後に適切に管理・破棄してください。
- **パスワードを忘れた場合**：
  - **セルフサービス（リカバリーコード）**：設定画面（`/settings`）で事前に発行した使い捨てリカバリーコード（5個、SHA-256 ハッシュ保存）を使い、ログイン画面の「パスワードを忘れた場合」（`/forgot-password`）から自分で再設定できます（生徒・教員とも利用可）。この画面は、最初にリカバリーコードを控えているかどうかを尋ね、答えに応じて再設定か申請に進みます。
  - **生徒からの申請 → 教員承認**：リカバリーコードがない生徒は `/forgot-password` から再発行申請を送信でき、教員が メニュー →「管理者メニュー」→「アカウント対応」の「パスワード再発行申請」からワンクリック承認できます（または受講者一覧／管理者メニューの「アカウントを探す」から直接再発行）。いずれも新しい初期パスワードが発行され、既存セッションはすべて失効し、ログイン制限も解除されます。
  - **教員アカウントの管理者救済（CLI）**：リカバリーコードも紛失した教員アカウントは、サーバー側で `npm --prefix server run reset-password -- <学籍番号> [新パスワード]` を実行して復旧できます（パスワード省略時はランダム生成。既存セッションはすべて失効）。コンテナ構成（構成B）では `docker compose -f docker-compose.prod.yml exec server node server/dist/cli/resetPassword.js <学籍番号> [新パスワード]` です。
- **自分でパスワードを変更すると**、変更した画面以外のセッション（ほかの PC・ブラウザ）はすべてログアウトされます。
- **ログアウトだけさせたい**とき（共用 PC でのログアウト忘れなど）は、受講者一覧の「ログアウトさせる」または メニュー →「管理者メニュー」→「アカウント対応」の「アカウントを探す」から行います。パスワードは変わりません。
- どちらも教員アカウントは対象外です。

### 使わなくなったアカウント

卒業・履修取消・退職などで使わなくなったアカウントは、メニュー →「管理者メニュー」→「アカウント対応」で**無効**にします（1人ずつ、または学籍番号の一覧でまとめて。[教員ガイド](./teacher-guide.md#管理者メニュー)）。無効のアカウントはログインできず、受験していない試験の対象から外れますが、受験・提出の記録と個人情報は DB に残ります。

`users` の行を SQL で削除すると、その人の受験・提出の記録も一緒に消えます。取り消せないので、先にバックアップを取ってください。作成した試験やクラスがある教員は削除できません（試験は「試験の引き継ぎ」で別の教員に移せます）。

### 個人情報の消去

消す必要が出た人の**学籍番号と氏名だけを消し**、成績・提出・統計を残せます（匿名化）。自動では行わず、実行しなければそのまま残ります。対象は、先に無効にしたアカウントだけです。

```bash
npm --prefix server run anonymize-users -- s001 s002                    # 対象を表示するだけ
npm --prefix server run anonymize-users -- --file=卒業生.csv            # 1行に1件（先頭の列が学籍番号）
npm --prefix server run anonymize-users -- --file=卒業生.csv --apply    # 消去する（元に戻せません）
```

構成Bでは `docker compose -f docker-compose.prod.yml exec server node server/dist/cli/anonymizeUsers.js s001 s002 --apply` です。一覧のファイルはコンテナの中から見えないので、標準入力で渡します（`docker compose -f docker-compose.prod.yml exec -T server node server/dist/cli/anonymizeUsers.js --file=- < 卒業生.csv`）。

- 学籍番号は `deleted-…` に、氏名は「（消去済み）」に変わり、ログイン情報、本人用の演習メモ、受験した端末の記録（IP アドレスなど）は消えます。操作履歴に写してある学籍番号と氏名も置き換えます。
- **提出・申告されたコード、申告の説明、教員のコメントの本文は変えません**。コードのコメントなどに本人が氏名を書いていると残ります。対象の表示と消去の後に、学籍番号か氏名を含む行の件数を、表と列ごとに出します。
- 消去前のバックアップには残っています。`BACKUP_RETENTION_DAYS`（既定30日）で消えるのを待つか、別に保管した分も含めて削除してください。消去前のバックアップを復元したときは、もう一度実行してください。

### 学籍番号の大文字と小文字

`S001` と `s001` は同じアカウントとして扱います（表示は登録したときのまま）。以前のデータに、大文字と小文字だけが違うアカウントの組があると、`db:migrate` が止まります。次で組を探し、使っていないほうの学籍番号を別の値に変えてから、もう一度実行してください。

```sql
SELECT "studentNumber", "displayName", "createdAt" FROM users
WHERE lower("studentNumber") IN (SELECT lower("studentNumber") FROM users GROUP BY 1 HAVING count(*) > 1)
ORDER BY lower("studentNumber");
UPDATE users SET "studentNumber" = '<別の値>' WHERE "studentNumber" = '<使っていないほう>';
```

### ログイン・アカウントの保護

- **ログイン試行回数の制限**：同じ学籍番号・同じ IP から**10回**失敗すると、その組み合わせは**15分間** `429` になります（正しいパスワードでも不可）。1つの IP から全アカウント合計で**300回**失敗した場合もその IP を15分止めます（教室が1つの NAT アドレスを共有している前提の既定値）。ログインに成功するとその学籍番号の失敗回数はリセットされます。パスワード再発行の申請（`/forgot-password`）も1回ごとに同じ回数に数えるため、申請を大量に送ることはできません。値は `LOGIN_MAX_FAILURES` / `LOGIN_MAX_FAILURES_PER_IP` / `LOGIN_LOCKOUT_MINUTES` で変更できます。
  - 記録はサーバーのメモリ上にあり、再起動で消えます。
  - ロックされた生徒や IP アドレスは、15分待つか、教員が メニュー →「管理者メニュー」→「アカウント対応」の「ログインのロック」で解除します（パスワードは変わりません）。
  - **リバースプロキシの後ろでは `TRUST_PROXY=1`**（プロキシの段数。整数か `true`＝すべて信頼。それ以外の値は起動時にエラー）を設定してください。未設定だと全員がプロキシの IP に見え、IP 単位の上限が全員共通になります。プロキシを通さず直接公開している場合は設定しないでください（`X-Forwarded-For` を偽装できてしまいます）。成績画面の「受験した端末」に出る IP アドレスも、この設定で決まります。
- **自己サインアップを閉じる**：`ALLOW_SIGNUP=false` にすると新規登録を受け付けません（ログイン画面の「新規登録」リンクも消えます）。名簿から一括作成する運用では推奨します（開いていると名簿外の人もアカウントを作れ、クラス未指定の試験が見えてしまいます）。ユーザーが1人もいない間だけは、最初の1人（自動で教員になる管理者）を登録できます。既定は `true` で、`server/.env.prod.docker.example` では `false` です。
- **期限切れ・失効したセッションの削除**：起動時と `SESSION_CLEANUP_INTERVAL_HOURS`（既定6）時間ごとに、期限切れ（ログインから12時間）または失効（ログアウト・強制ログアウト・パスワード再発行）したセッションを削除します（`0` で無効）。

## データベース

- `docker-compose.yml` の `db` は開発用です（named volume `pgdata` に保存、ホストの 5433 番に公開）。本番は管理された PostgreSQL を推奨します。
- サーバーは DB への接続を最大10本まで保持します。変えるときは `DATABASE_POOL_SIZE`（1〜100）を設定します。
- スキーマは `server/db/migrations/` の SQL で、適用済みのものは DB の `schema_migrations` 表に記録されます。

### バックアップ・リストア

学籍番号・氏名・成績・初期パスワードを保存しているため、定期的なバックアップを推奨します。バックアップは **DB と、問題文の画像の2つ**です（どちらかだけでは元に戻せません）。**管理された PostgreSQL を使う場合は、まずそのサービスのバックアップ機能を使ってください**。以下のスクリプトは自前で PostgreSQL を動かす場合向けです。

- **`backup-db.sh` / `restore-db.sh`**：`DATABASE_URL` で到達できる PostgreSQL に対して、ホストの `pg_dump` / `pg_restore` を使います。クライアントのメジャーバージョンは DB サーバーと同じかそれ以上にしてください（古いと `server version mismatch` などで失敗します）。
  ```bash
  npm --prefix server run backup                        # 既定の保存先: server/backups/
  BACKUP_RETENTION_DAYS=14 server/scripts/backup-db.sh /path/to/backup/dir
  server/scripts/restore-db.sh server/backups/wasm-exam-20260914-120000.dump
  ```
- **構成B では `--prod` を付けます**。接続先を `server/.env.prod.docker` から、画像を `uploads` ボリュームから取り、DB と画像を同じ日時の組で保存・復元します。`pg_dump` / `pg_restore` / `psql` はホストのものを使います（接続先のホスト名がコンテナの中でしか通じないときは、`DATABASE_URL=…` を付けて実行します）。
  ```bash
  server/scripts/backup-db.sh --prod
  docker compose -f docker-compose.prod.yml stop server      # down ではなく stop（画像の復元にコンテナを使うため）
  server/scripts/restore-db.sh --prod server/backups/wasm-exam-20260914-120000.dump
  docker compose -f docker-compose.prod.yml start server
  ```
- **`backup-db-docker.sh` / `restore-db-docker.sh`**：`docker-compose.yml` の `db` コンテナ内の `pg_dump` / `pg_restore` を使うので、バージョンの不一致が起きません。スクリプト自身がリポジトリのルートに移動して実行するので、どのディレクトリから実行してもかまいません（リポジトリのディレクトリ名と異なる Compose プロジェクト名で `db` を起動している場合は `COMPOSE_PROJECT_NAME` を指定）。
  ```bash
  server/scripts/backup-db-docker.sh
  server/scripts/restore-db-docker.sh server/backups/wasm-exam-20260914-120000.dump
  ```
- バックアップは `wasm-exam-<日時>.dump`（pg_dump のカスタム形式）と、同じ日時の `wasm-exam-<日時>-uploads.tar.gz`（`UPLOADS_DIR` の画像）として `server/backups/`（Git 管理外）に保存し、`BACKUP_RETENTION_DAYS`（既定30、`0` で無効）より古いものを自動で削除します。失敗したときに途中のファイルは残りません。
- リストアは対象 DB の中身をすべて置き換える**破壊的な操作**なので、確認が出ます。
  1. **server を止めます**（セッションと採点待ちをメモリに持っているため）。接続が残っているときは警告が出ます。
  2. リストアのスクリプトを実行します。いまの DB を `…-before-restore.dump` として保存してから、空にしたスキーマへ1つのトランザクションで復元します。途中で失敗したら DB は元のままです。バックアップより後のマイグレーションで増えた表も消えるので、アップグレード前のバックアップにも戻せます。DB が壊れていて事前の保存ができないときだけ `RESTORE_SKIP_BACKUP=1` を付けます。
  3. ダンプと同じ場所に `…-uploads.tar.gz` があれば、画像も戻します（後から追加された画像は消しません）。
  4. マイグレーションを適用して（構成A は `npm --prefix server run db:migrate`、構成B は次の起動時に自動）、server を起動します。
  5. 画像の不足は、各試験の「公開前チェック」で確認できます（見つからない画像がエラーになります）。
- ダンプは、実行したユーザーだけが読める権限で作ります。初期パスワード（平文）と成績が入っているので、別の場所へ写すときも、読める人を限り、暗号化した保存先を使ってください。
- 別のロールに与えた権限（GRANT）は復元されません。読み取り専用のロールなどを作っている場合は、付け直してください。
- スクリプトの動作は `server/scripts/test-restore.sh --docker` で確認できます（使い捨ての DB を使います。CI でも実行します）。
- 定期実行の例（毎日3時、Linux の cron）。成功したときは何も出さず、失敗したときだけ出力を `MAILTO` の宛先へ送ります。2つ目は、cron やサーバーが止まっていた場合に備えた、最新のバックアップが26時間以内にあるかの確認です。
  ```
  MAILTO=admin@example.ac.jp
  0 3 * * * cd /path/to/wasm-exam-app && out=$(server/scripts/backup-db.sh --prod 2>&1) || echo "$out"
  0 8 * * * cd /path/to/wasm-exam-app && [ -n "$(find server/backups -name 'wasm-exam-*.dump' -mmin -1560)" ] || echo "26時間以内のバックアップがありません"
  ```
  構成A では `--prod` を外します。開発用の `db` コンテナを使っている場合は `backup-db-docker.sh` です。cron を動かすホストでメールが送れるか、一度わざと失敗させて確かめてください。
- 同じ機器の故障に備えて、`server/backups/` を別の機器にも写してください（例：バックアップの後に `rsync -a server/backups/ backup@別の機器:wasm-exam/`。写した先でも読める人を限ります）。

## 年度の切り替えと古いデータの整理

### 年度の切り替え

1. **バックアップを取り**、別の場所にも保存します（下の整理をする前の状態を残すため）。
2. クラスごとの成績一覧（クラス管理 →「成績一覧」）や、必要な試験の成績を CSV で保存します。
3. 前年度のクラスを**アーカイブ**します（クラス管理の「…」）。試験ごと、一覧・集計・生徒の画面から外れます。成績は残ります。
4. 新年度のクラスを作り、前年度のクラスの「試験・演習を別のクラスへ複製」で試験を引き継ぎます。
5. 名簿から新しい受講者を登録します。
6. 卒業・退学した生徒のアカウントを、管理者メニューの「アカウントをまとめて無効にする」で止めます。
7. 必要なら、下のコマンドで古いデータを整理します。

### 古いデータの整理

アカウント・提出・成績・操作の記録は、**消さない限りずっと残ります**。保管期間の設定はなく、年数がたっても自動では消えません。所属機関の規程（成績・個人情報の保存年限）で消す必要があるときや、容量を減らしたいときだけ、手で実行してください。次のコマンドは、指定した日より前の、成績が確定すれば使わないデータだけを整理します。

```bash
npm --prefix server run prune-data -- --before=2026-04-01           # 件数と表の大きさを表示するだけ
npm --prefix server run prune-data -- --before=2026-04-01 --apply   # 整理する（元に戻せません）
# 構成B
docker compose -f docker-compose.prod.yml exec server node server/dist/cli/pruneData.js --before=2026-04-01
```

日付の境目は `DISPLAY_TIME_ZONE`（既定は日本時間）の 0:00 です。

| 整理するもの | 残るもの |
|---|---|
| 操作の記録の、時刻つきの一覧 | 種類ごとの回数・文字数・離席時間の合計 |
| 正解したテストの出力（試験・演習の提出） | 提出したコード、判定、得点、不正解だったテストの出力 |
| 採点済みの受験の下書き | 提出したコード（下書きと同じ内容） |
| 処理済みのパスワード再発行申請、表示期限の過ぎたお知らせ | 操作履歴、教員のコメントと講評、生徒の演習メモ、未保存コードの申告（申告されたコードと、差し替える前のコード） |

アカウント・提出したコード・成績・受験した端末の記録は、このコマンドでは消えません。試験を削除すると、その試験の提出と成績は消えます。

## アップロードされた画像

教員が問題文に挿入した画像はファイルとして保存され、`/uploads/*` で**認証なしで**配信されます（個人情報ではなく問題文の図版のため）。PNG / JPEG / GIF / WebP、1ファイル5MBまで、教員のみアップロードできます。

- **構成A**：`server/uploads/`（`UPLOADS_DIR` で変更可）に保存されます。
- **構成B**：名前付きボリューム `uploads` に保存されます。`docker compose -f docker-compose.prod.yml down -v` はボリュームごと削除するので、画像を残すなら `-v` を付けないでください。

問題文から画像を外したり試験を削除したりしても、画像ファイルは残ります（複製した問題が同じ画像を使うため）。問題文・試験の説明・お知らせのどこからも使われていない画像は、次のコマンドで調べて削除できます。まだ保存していない問題文の画像を消さないよう、30日以上前のものだけが対象です（`--days=` で変更）。

```bash
npm --prefix server run unused-uploads              # 一覧を表示するだけ
npm --prefix server run unused-uploads -- --delete  # 削除する（元に戻せません）
# 構成B
docker compose -f docker-compose.prod.yml exec server node server/dist/cli/unusedUploads.js
```

試験・問題の JSON エクスポートには画像も含まれるので、削除した後でも、書き出してあるファイルから元の画像ごと取り込めます。ファイルの取り込みは最大 50MB です。リバースプロキシの本文サイズの上限も合わせてください（[設定例](#リバースプロキシの設定例)）。

## 常駐と監視

### 構成A を systemd で常駐させる（Linux）

`/etc/systemd/system/wasm-exam.service`：

```ini
[Unit]
Description=wasm-exam-app server
After=network-online.target docker.service
Wants=network-online.target docker.service

[Service]
User=wasmexam
WorkingDirectory=/path/to/wasm-exam-app
Environment=UV_THREADPOOL_SIZE=16
ExecStart=/usr/bin/npm start
Restart=always
RestartSec=5
TimeoutStopSec=15

[Install]
WantedBy=multi-user.target
```

`sudo systemctl enable --now wasm-exam` で起動します。異常終了してもホストを再起動しても自動で戻り、ログは `journalctl -u wasm-exam` で見られます（容量の上限は `/etc/systemd/journald.conf` の `SystemMaxUse`）。`npm` の場所は `which npm` で確認してください。

### 構成B と judge

コンテナは `restart: unless-stopped` なので、異常終了やホストの再起動の後に自動で戻ります。Docker のサービス自体を自動起動にしてください（`sudo systemctl enable docker`）。ログは1コンテナあたり 10MB × 5 ファイルまでです。

Docker は、動いたまま応答しなくなった（`unhealthy`）コンテナを自動では再起動しません。次の監視で気付けるようにし、`docker compose restart judge`（構成B は `-f docker-compose.prod.yml` を付ける）で戻します。

### 定期的な確認の例（cron）

```
# 5分ごとに確認し、異常のときだけメールで知らせる（MAILTO の宛先へ、cron が出力を送る）
MAILTO=admin@example.ac.jp
*/5 * * * * cd /path/to/wasm-exam-app && out=$(npm run --silent smoke -- https://exam.example.ac.jp 2>&1) || echo "$out"
# 毎朝、ディスクの使用率が 80% を超えていたら知らせる
0 7 * * * df -P / | awk 'NR==2 && $5+0 > 80 {print "disk " $5}'
```

### 障害のときの対応（試験当日）

生徒の答案は、入力から数秒後にサーバーの DB へ、保存前のものは生徒のブラウザに残ります。あわてて生徒の画面を閉じさせないでください。

| 状況 | 生徒への影響 | 対応 |
|---|---|---|
| judge が止まった | 受験・提出はそのままできる。結果が「採点中」のまま。Java の演習の提出だけできない | judge を再起動する。復旧すると自動で採点される。急ぐときは管理者メニューの「今すぐ採点し直す」 |
| 採点が進まない（教員ダッシュボードに警告） | 結果が出ない | 管理者メニューの「サービス状態」で理由を見る。接続できない → judge を再起動。採点に失敗 → judge のログを確認。「採点できません」→ 示された問題のテストケースを小さくする（直すと自動で採点し直す） |
| DB が止まった・応答しない | 画面の移動と保存ができない（入力は続けられ、ブラウザに残る） | DB を復旧する。生徒の画面は開いたままにすれば、自動保存が再開する |
| server が止まった | 同上 | server を再起動する。受験中の回も、採点待ちも残っている |
| ディスクがいっぱい | 保存できない | `docker system df`・`server/backups/`・ログを確認して空ける |
| 学内ネットワークの不調 | 保存できない（入力は続けられ、ブラウザに残る） | 下の「通信が切れたときの監督手順」 |
| 外部 CDN に届かない | エディタが簡易入力欄になる。C / Python の「実行」ができないことがある | 簡易入力欄のまま提出まで進められる。外部の CDN を使う設定のときだけ起こる。次回に備えて、既定の「学内サーバーからの配信」に戻す |

#### 通信が切れたときの監督手順

1. **画面を閉じない・再読み込みしない・ログアウトしない**よう、生徒に伝えます。解答は続けられ、書いたコードはそのブラウザに控えが残ります。通信が戻ると自動保存が再開します。
2. **締切より前に復旧の見込みがある**：成績画面で、影響を受けた生徒に「時間延長」を入れます。全員に影響したときは「受験中の生徒への対応」の「まとめて時間を延長」を使います。開いている画面には、30秒ほどで新しい締切が伝わります。サーバーが止まっていた場合、起動してから5分間（`SETTLE_HOLD_SECONDS`）は締切を過ぎた受験の自動提出を待つので、その間に延長してください。
3. **締切までに戻らなかった**：最後に保存できた下書きで採点されます。保存できなかったコードがあれば、復旧後に生徒の結果の画面に「提出に含まれていないコード」として出るので、「**先生に申告する**」で送らせてください（受験の終了から24時間以内。ブラウザの控えは24時間後、またはログアウトで消えます）。
4. 申告は、試験の成績画面の「未保存コードの申告」に届きます（ダッシュボードにも出ます）。提出されたコードとの差分や時刻を見て、担当教員が**採用する**（judge で採点し、その問題の提出と差し替える）か**採用しない**かを決めます。コードの時刻は端末の時計によるもので、終了後に書き足していない証拠にはなりません。監督時の様子と合わせて判断してください。**もう一度受けさせる**場合は「追加受験」を使います（試験の受付終了日時を過ぎていれば「この生徒の受付終了」も入れます。元の受験は残り、成績は新しい方になります）。元の受験をなかったことにする「差し戻し」は、提出と記録が消えるので、申告も一緒に消えるので、確認が済んだ後にだけ使ってください。

## トラブルシューティング

| 症状 | 原因 / 対処 |
|---|---|
| C や Python の「実行」が動かない | COOP/COEP ヘッダーがない。DevTools で `self.crossOriginIsolated` が `true` か、リバースプロキシがヘッダーを消していないか確認 |
| Java の演習の提出が失敗する | `JUDGE_URL` が空、または judge が停止。「管理者メニュー」の「サービス状態」か judge のヘルスチェックで確認 |
| 提出が「採点中」のまま進まない | 管理者メニューの「サービス状態」に、待っている受験と失敗の理由が出る。judge が停止しているなら、復旧すれば自動で採点される（提出は失われない） |
| Java の提出・解答例検証が 502 になる | judge 側のエラー。judge のログを確認。`mem_limit` / `pids_limit` に達していないか |
| Java の演習の提出・解答例の検証が 429 になる | 同じ人の前の提出・検証がまだ処理中か、judge の待ち行列があふれている。人数に対して足りない場合は `JUDGE_CONCURRENCY` と judge の CPU・同時実行数を増やす |
| DB に繋がらない（`role "…" does not exist`・`password authentication failed` など） | 接続先のポート違い（開発環境は 5433。5432 だと別の PostgreSQL に繋がることがある）。`DATABASE_URL` を確認 |
| `npm ci` 後に `build` / `lint` / テストが失敗する | Node が古い（`engines` は 26 以降）。`node -v` を確認し、26 以降に上げる |
| マイグレーションのずれの警告 | 構成A：`npm --prefix server run db:status` で確認 → `db:migrate`。構成B：`docker compose -f docker-compose.prod.yml restart server`（起動時に適用） |
| 構成B の `server` コンテナがすぐ終了する | 起動時のマイグレーションに失敗している（DB に到達できない・権限不足など）。`docker compose -f docker-compose.prod.yml logs server` の `マイグレーション … に失敗しました` などのエラーを確認。適用後に変更されたマイグレーションがあると止まる（ファイルを元に戻し、変更は新しいマイグレーションにする） |
| 構成B で画像のアップロードが失敗する（`EACCES`） | 以前のイメージで作られた `uploads` ボリュームが root 所有のまま。`docker compose -f docker-compose.prod.yml run --rm -u root server chown node:node /app/server/uploads` で所有者を直す |
| Python / C の初回読み込みが極端に遅い・失敗する | 管理者メニューの「実行環境の配信」で状態を確認し、足りないものがあれば取り直す。外部の CDN を使う設定なら、jsDelivr・Wasmer に到達できるか確認 |
| 提出したのに成績に出ない | 試験が「公開中」か。成績は最後に提出した回のみ。採点中なら数秒待つ。生徒が別アカウントで受けていないか |
| 構成B で server が judge に繋がらない | `docker-compose.prod.yml` を `docker-compose.yml` と混ぜずに起動したか。`docker compose -f docker-compose.prod.yml ps` で両方 `Up` か確認 |
