# 3. 組織の DNS と証明書を使うセットアップ（LAN 内）

学内 LAN の Linux サーバーに構築し、情報システム部門などが用意する**ホスト名と証明書**で公開する手順です。公的な証明書なら、利用者の PC の設定は要りません。

```
[生徒の PC] ─► 組織の DNS：exam.example.ac.jp は 192.168.1.10
     └─https─► [Caddy（組織が発行した証明書）] ─► [server] ─► [PostgreSQL]
                                                     └─► [judge]
               └────────────── サーバー（192.168.1.10）──────────────┘
```

DNS の登録や証明書の発行を頼めない場合は、[2. Docker での簡単セットアップ](./setup-docker.md)か [4. Linux への詳細セットアップ](./setup-linux.md)を選んでください。

## 決めておく値

| もの | この資料の例 | 使う場所 |
|---|---|---|
| サーバー | Ubuntu Server 24.04 LTS。`sudo` を使えるユーザーで SSH 接続できること |
| サーバーの IP アドレス（固定） | `192.168.1.10` | 組織の DNS への登録、SSH 接続（[調べ方と固定のしかた](./setup.md#調べ方と固定のしかた)） |
| ホスト名 | `exam.example.ac.jp` | DNS、証明書、`CORS_ORIGIN`、Caddy |
| 生徒が開く URL | `https://exam.example.ac.jp` | 全員への案内 |

## 手順

### 1. DNS の登録と証明書を依頼する

情報システム部門に、次の2つを頼みます。

1. **DNS の登録**：`exam.example.ac.jp` → `192.168.1.10`（A レコード。学内の DNS だけでよい）
2. **サーバー証明書の発行**：名前は `exam.example.ac.jp`

証明書の申請に CSR が必要なら、サーバーで作ります。`exam.csr` を提出し、`privkey.pem`（秘密鍵）は**サーバーの外に出しません**。

```bash
umask 077
openssl req -new -newkey rsa:2048 -nodes -keyout privkey.pem -out exam.csr \
  -subj "/CN=exam.example.ac.jp" -addext "subjectAltName=DNS:exam.example.ac.jp"
```

受け取るもの：

- **サーバー証明書と中間証明書**：PEM 形式。1つのファイル `fullchain.pem` に、サーバー証明書、中間証明書の順でつなげます（`cat server.crt intermediate.crt > fullchain.pem`）。
- **ルート証明書**：組織が独自に発行する証明書の場合だけ。利用者の PC に入っていなければ、[各 PC に入れます](./setup-reference.md#各-pc-に証明書を入れる)。

登録が済んだら、**生徒が使う PC で** `nslookup exam.example.ac.jp` を実行し、`192.168.1.10` が返ることを確認します。

組織が証明書を発行していなくても、ドメインの公開 DNS に記録を追加できるなら、[Let's Encrypt の DNS-01 認証](https://letsencrypt.org/ja/docs/challenge-types/)で公的な証明書を取得できます。サーバーをインターネットに公開する必要はありません。Caddy の標準版は対応していないので、certbot などで取得し、更新も自動にします。

### 2. Docker などを入れる

1. Docker の公式リポジトリを登録し、必要なものを入れます。

   ```bash
   sudo apt-get update
   sudo apt-get install -y ca-certificates curl git openssl ufw
   sudo install -m 0755 -d /etc/apt/keyrings
   sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
   sudo chmod a+r /etc/apt/keyrings/docker.asc
   echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | sudo tee /etc/apt/sources.list.d/docker.list
   sudo apt-get update
   sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
   ```

2. `sudo` なしで `docker` を使えるようにし、**ログインし直します**（このグループの人は、サーバーの管理者と同じ権限を持ちます）。

   ```bash
   sudo usermod -aG docker "$USER"
   ```

3. ログインし直したら、`docker compose version` が 2.24 以降で、`timedatectl` に `System clock synchronized: yes` と出ることを確認します。時計がずれると、試験の時間も証明書の検証も狂います。

### 3. PostgreSQL を用意する

DB は、同じサーバーの PostgreSQL に置きます。別のサーバーの DB を使う場合は、この手順を飛ばし、[`DATABASE_URL` の書き方](./setup-reference.md#database_url)を見て接続先を書いてください。

1. 入れます（Ubuntu 24.04 では 16 が入ります。16 以降が必要です）。

   ```bash
   sudo apt-get install -y postgresql
   ```

2. DB のユーザーとデータベースを作ります。パスワードは `openssl rand -hex 24` で作った値にすると、記号の扱いで困りません。手順5で使うので控えます。

   ```bash
   openssl rand -hex 24
   sudo -u postgres createuser --pwprompt wasm_exam
   sudo -u postgres createdb --owner=wasm_exam wasm_exam
   ```

3. アプリのコンテナからの接続を許します。`172.16.0.0/12` は、Docker がコンテナに割り当てる範囲です。

   ```bash
   echo "listen_addresses = '*'" | sudo tee /etc/postgresql/16/main/conf.d/wasm-exam.conf
   echo "host  wasm_exam  wasm_exam  172.16.0.0/12  scram-sha-256" | sudo tee -a /etc/postgresql/16/main/pg_hba.conf
   sudo systemctl restart postgresql
   ```

学内のネットワークが `172.16.0.0/12` の範囲を使っている場合は、手順5の起動後に `docker network inspect wasm-exam-app_public` で実際のサブネットを調べ、ここと手順4の範囲をそれに絞ります。

### 4. ファイアウォールを設定する

`192.168.0.0/16` は学内のネットワーク、`192.168.1.5` は管理に使う PC の例です。**SSH の行を間違えると、サーバーに入れなくなります**。サーバーの前で操作できるときに実行してください。

```bash
sudo ufw allow from 192.168.1.5 to any port 22 proto tcp          # SSH：管理者の PC だけ
sudo ufw allow from 192.168.0.0/16 to any port 80,443 proto tcp   # サイト：学内
sudo ufw allow from 172.16.0.0/12 to any port 5432 proto tcp      # DB：アプリのコンテナだけ
sudo ufw enable
```

4000・4001 番は開けません。アプリの 4000 番は、このサーバー自身からしか接続できない設定（`SERVER_BIND_ADDRESS=127.0.0.1`）になっています。Docker が公開するポートに ufw は効かないので、`0.0.0.0` に変えないでください。

### 5. アプリを起動する

1. 取得し、設定ファイルを作ります。

   ```bash
   git clone https://github.com/Nagatani/wasm-exam-app.git
   cd wasm-exam-app
   cp server/.env.prod.docker.example server/.env.prod.docker
   chmod 600 server/.env.prod.docker
   echo "SELF_HOST_RUNTIMES=1" >> .env
   ```

2. `server/.env.prod.docker` の次の2行を書き換えます。ほかの行は、そのままにします。

   ```
   DATABASE_URL=postgresql://wasm_exam:手順3のパスワード@172.17.0.1:5432/wasm_exam
   CORS_ORIGIN=https://exam.example.ac.jp
   ```

   - `172.17.0.1` は、コンテナから見た**このサーバー自身**です（`ip addr show docker0` で確認）。サーバーの IP アドレスや `localhost` ではありません。
   - `CORS_ORIGIN` は、生徒が開く URL です。末尾に `/` を付けません。サーバーの IP アドレスは、アプリの設定には出てきません。

3. 起動します。DB の表は自動で作られます。

   ```bash
   docker compose -f docker-compose.prod.yml up -d --build
   curl http://127.0.0.1:4000/api/health
   ```

   `"ok":true` と返れば、DB と採点環境まで動いています。返らないときは `docker compose -f docker-compose.prod.yml logs server` を見ます。

### 6. 最初の管理者を登録する

**最初に登録した人が管理者になります**。ほかの人が先に登録できないよう、サイトを公開する前に済ませます。

1. 管理者の PC から、SSH でサーバーの 4000 番を手元につなぎます。

   ```bash
   ssh -L 4000:127.0.0.1:4000 ユーザー名@192.168.1.10
   ```

2. つないだまま、同じ PC の Chrome か Edge で `http://localhost:4000/signup` を開き、登録します。

### 7. 証明書を置き、HTTPS で公開する

1. リバースプロキシの Caddy を入れます。

   ```bash
   sudo apt-get install -y gnupg
   curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
   curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt | sudo tee /etc/apt/sources.list.d/caddy-stable.list
   sudo chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
   sudo apt-get update
   sudo apt-get install -y caddy
   ```

2. 証明書と秘密鍵を置きます。

   ```bash
   sudo install -d -o root -g caddy -m 750 /etc/caddy/certs
   sudo install -o root -g caddy -m 640 fullchain.pem privkey.pem /etc/caddy/certs/
   openssl x509 -in fullchain.pem -noout -ext subjectAltName -enddate    # 名前と期限を確認
   ```

3. `/etc/caddy/Caddyfile` の内容を、次のものに置き換えます。`http://` で開いた人は、自動で `https://` に移ります。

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

4. 反映します。

   ```bash
   sudo -u caddy caddy validate --config /etc/caddy/Caddyfile
   sudo systemctl reload caddy
   ```

nginx を使う場合は、[設定例](./operations.md#リバースプロキシの設定例)を参照してください。

### 8. 確認する

[公開後の確認](./setup-reference.md#公開後の確認)に沿って、ログイン、使う言語の実行、採点を確かめます。

### 9. バックアップを設定する

DB と画像を毎日保存します。`crontab -e` に書く例です（パスは自分の環境に合わせます）。

```
0 3 * * * cd /home/ユーザー名/wasm-exam-app && server/scripts/backup-db.sh --prod
```

`server/backups/` に保存されるので、別の機器にも写してください。失敗の通知や復元は、[バックアップ・リストア](./operations.md#バックアップリストア)にあります。

## 日常の操作

リポジトリのフォルダーで実行します。

| したいこと | コマンド |
|---|---|
| 状態を見る | `docker compose -f docker-compose.prod.yml ps` |
| ログを見る | `docker compose -f docker-compose.prod.yml logs -f server` |
| 止める・再開する | `docker compose -f docker-compose.prod.yml stop`、`docker compose -f docker-compose.prod.yml start` |
| 設定の変更を反映する | `docker compose -f docker-compose.prod.yml up -d` |
| 更新する | [アップグレード](./operations.md#アップグレード)の「構成B」 |

`docker compose -f docker-compose.prod.yml down -v` は、アップロードした画像を消します。実行しないでください。

サーバーを再起動しても、アプリ・DB・Caddy は自動で起動します。

困ったときは、[共通資料の「困ったとき」](./setup-reference.md#困ったとき)を参照してください。

## 証明書を更新する

期限が切れると、サイトが開けなくなります。**期限を予定表に入れ**、試験期間と重ならないように更新してください。新しい `fullchain.pem`（と、変わった場合は `privkey.pem`）を手順7の2と同じ場所に置き、`sudo systemctl reload caddy` を実行します。
