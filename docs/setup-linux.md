# 4. Linux への詳細セットアップ（DNS・証明書を含む）

学内 LAN の Linux サーバー1台に、アプリ・DB に加えて、**DNS と証明書も自分で用意する**手順です。

```
[生徒の PC] ─DNS──► [dnsmasq]：exam.internal は 192.168.1.10
     └─────https─► [Caddy（自分で作った証明書）] ─► [server] ─► [PostgreSQL]
                                                       └─► [judge]
                   └────────────── サーバー（192.168.1.10）─────────────┘
```

- 同じ LAN で早く動かしたいだけなら、[2. Docker での簡単セットアップ](./setup-docker.md)の方が簡単です。
- 組織に DNS の登録と証明書の発行を頼めるなら、[3. 組織の DNS と証明書を使う](./setup-lan.md)を選んでください。
- **使うすべての PC に、DNS の設定と証明書が必要です**。

## 決めておく値

| もの | この資料の例 | 使う場所 |
|---|---|---|
| サーバー | Ubuntu Server 24.04 LTS。`sudo` を使えるユーザーで SSH 接続できること |
| サーバーの IP アドレス（固定） | `192.168.1.10` | 手順1、DNS の設定、SSH 接続 |
| ホスト名 | `exam.internal` | DNS、証明書、`CORS_ORIGIN`、Caddy |
| 生徒が開く URL | `https://exam.internal` | 全員への案内 |
| いまの DNS サーバー | `192.168.1.1` | ほかの名前の問い合わせ先（`resolvectl status` で確認） |

- ホスト名は、内部用に予約された `.internal` で終わる名前にします。`.local` は別の仕組みが使うので避けます。
- **学内のネットワークに DNS サーバーを置くときは、必ずネットワークの管理者の許可を得てください**。

## 手順

### 1. サーバーの IP アドレスを固定する

ルーターや DHCP サーバーで予約できるなら、そちらを使います。サーバーに設定する場合は、`ip -br addr` と `ip route` で、インターフェース名（例：`eth0`）とルーターのアドレスを調べ、`/etc/netplan/90-exam.yaml` を作ります。

```yaml
network:
  version: 2
  ethernets:
    eth0:
      dhcp4: false
      addresses: [192.168.1.10/24]
      routes:
        - to: default
          via: 192.168.1.1
      nameservers:
        addresses: [192.168.1.1]
```

```bash
sudo chmod 600 /etc/netplan/90-exam.yaml
sudo netplan try      # 120秒以内に Enter で確定。押さなければ元に戻る
```

SSH でつないでいる場合は、アドレスが変わると切れます。サーバーの前で実行してください。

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

### 3. DNS を用意する

`exam.internal` にはこのサーバーの IP アドレスを返し、ほかの名前はいまの DNS サーバーに問い合わせる、dnsmasq を入れます。

1. **先に**設定ファイル `/etc/dnsmasq.d/exam.conf` を作ります（後にすると、Ubuntu の標準の DNS 機能とポートがぶつかり、起動に失敗します）。

   ```bash
   sudo mkdir -p /etc/dnsmasq.d
   sudo tee /etc/dnsmasq.d/exam.conf <<'CONF'
   # このサーバーの IP アドレスでだけ受け付ける
   listen-address=192.168.1.10
   bind-dynamic
   # ホスト名とサーバーの IP アドレス
   host-record=exam.internal,192.168.1.10
   local=/exam.internal/
   # ほかの名前の問い合わせ先（いまの DNS サーバー）
   no-resolv
   server=192.168.1.1
   domain-needed
   CONF
   ```

2. 入れて、応答を確かめます。

   ```bash
   sudo apt-get install -y dnsmasq bind9-dnsutils
   dig +short exam.internal @192.168.1.10     # 192.168.1.10
   dig +short example.com @192.168.1.10       # 何かアドレスが返る
   ```

PC にこの DNS を使わせる設定は、手順9で行います。

### 4. PostgreSQL を用意する

DB は、同じサーバーの PostgreSQL に置きます。別のサーバーの DB を使う場合は、この手順を飛ばし、[`DATABASE_URL` の書き方](./setup-reference.md#database_url)を見て接続先を書いてください。

1. 入れます（Ubuntu 24.04 では 16 が入ります。16 以降が必要です）。

   ```bash
   sudo apt-get install -y postgresql
   ```

2. DB のユーザーとデータベースを作ります。パスワードは `openssl rand -hex 24` で作った値にすると、記号の扱いで困りません。手順6で使うので控えます。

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

学内のネットワークが `172.16.0.0/12` の範囲を使っている場合は、手順6の起動後に `docker network inspect wasm-exam-app_public` で実際のサブネットを調べ、ここと手順5の範囲をそれに絞ります。

### 5. ファイアウォールを設定する

`192.168.0.0/16` は学内のネットワーク、`192.168.1.5` は管理に使う PC の例です。**SSH の行を間違えると、サーバーに入れなくなります**。サーバーの前で操作できるときに実行してください。

```bash
sudo ufw allow from 192.168.1.5 to any port 22 proto tcp          # SSH：管理者の PC だけ
sudo ufw allow from 192.168.0.0/16 to any port 80,443 proto tcp   # サイト：学内
sudo ufw allow from 192.168.0.0/16 to any port 53               # DNS：学内
sudo ufw allow from 172.16.0.0/12 to any port 5432 proto tcp      # DB：アプリのコンテナだけ
sudo ufw enable
```

4000・4001 番は開けません。アプリの 4000 番は、このサーバー自身からしか接続できない設定（`SERVER_BIND_ADDRESS=127.0.0.1`）になっています。Docker が公開するポートに ufw は効かないので、`0.0.0.0` に変えないでください。

### 6. アプリを起動する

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
   DATABASE_URL=postgresql://wasm_exam:手順4のパスワード@172.17.0.1:5432/wasm_exam
   CORS_ORIGIN=https://exam.internal
   ```

   - `172.17.0.1` は、コンテナから見た**このサーバー自身**です（`ip addr show docker0` で確認）。サーバーの IP アドレスや `localhost` ではありません。
   - `CORS_ORIGIN` は、生徒が開く URL です。末尾に `/` を付けません。サーバーの IP アドレスは、アプリの設定には出てきません。

3. 起動します。DB の表は自動で作られます。

   ```bash
   docker compose -f docker-compose.prod.yml up -d --build
   curl http://127.0.0.1:4000/api/health
   ```

   `"ok":true` と返れば、DB と採点環境まで動いています。返らないときは `docker compose -f docker-compose.prod.yml logs server` を見ます。

### 7. 最初の管理者を登録する

**最初に登録した人が管理者になります**。ほかの人が先に登録できないよう、サイトを公開する前に済ませます。

1. 管理者の PC から、SSH でサーバーの 4000 番を手元につなぎます。

   ```bash
   ssh -L 4000:127.0.0.1:4000 ユーザー名@192.168.1.10
   ```

2. つないだまま、同じ PC の Chrome か Edge で `http://localhost:4000/signup` を開き、登録します。

### 8. 証明書を作り、HTTPS で公開する

1. リバースプロキシの Caddy を入れます。

   ```bash
   sudo apt-get install -y gnupg
   curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
   curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt | sudo tee /etc/apt/sources.list.d/caddy-stable.list
   sudo chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
   sudo apt-get update
   sudo apt-get install -y caddy
   ```

2. PC に信用してもらう CA（証明書の発行元）を作ります。**`exam.internal` 以外は証明できない**ように制限するので、秘密鍵が漏れても、ほかのサイトの偽装には使えません。

   ```bash
   sudo install -d -o root -g caddy -m 750 /etc/caddy/ca
   sudo openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -sha256 -days 3650 \
     -keyout /etc/caddy/ca/root.key -out /etc/caddy/ca/root.crt \
     -subj "/CN=wasm-exam-app exam.internal" \
     -addext "basicConstraints=critical,CA:TRUE" \
     -addext "keyUsage=critical,keyCertSign,cRLSign" \
     -addext "nameConstraints=critical,permitted;DNS:exam.internal,excluded;IP:0.0.0.0/0.0.0.0,excluded;IP:0:0:0:0:0:0:0:0/0:0:0:0:0:0:0:0"
   sudo chown root:caddy /etc/caddy/ca/root.key
   sudo chmod 640 /etc/caddy/ca/root.key
   ```

3. PC に配る証明書だけを、公開用の場所に写します。`root.key` は**絶対に配らないでください**。

   ```bash
   sudo install -d /srv/exam-ca
   sudo install -m 644 /etc/caddy/ca/root.crt /srv/exam-ca/exam-root.crt
   ```

4. `/etc/caddy/Caddyfile` の内容を、次のものに置き換えます。サイトの証明書は、この CA で Caddy が自動で発行・更新します。

   ```
   {
   	skip_install_trust
   	pki {
   		ca local {
   			root {
   				cert /etc/caddy/ca/root.crt
   				key /etc/caddy/ca/root.key
   			}
   		}
   	}
   }

   http://exam.internal {
   	handle /exam-root.crt {
   		root * /srv/exam-ca
   		header Content-Type application/x-x509-ca-cert
   		file_server
   	}
   	handle {
   		redir https://exam.internal{uri}
   	}
   }

   https://exam.internal {
   	tls internal
   	encode zstd gzip
   	reverse_proxy 127.0.0.1:4000 {
   		transport http {
   			keepalive 60s
   		}
   	}
   }
   ```

5. 反映し、証明書の確認用の値を控えます（手順9で使います）。

   ```bash
   sudo -u caddy caddy validate --config /etc/caddy/Caddyfile
   sudo systemctl reload caddy
   for h in sha1 sha256; do openssl x509 -in /srv/exam-ca/exam-root.crt -noout -fingerprint -$h; done
   ```

### 9. 各 PC に DNS と証明書を設定する

**DNS**：次のどちらかで設定します。

- **まとめて**：ルーターか DHCP サーバーで、配布する DNS サーバーを `192.168.1.10` に変えます。PC をつなぎ直すと反映されます。このサーバーが止まると、LAN 全体で名前が引けなくなります。予備にほかの DNS を並べると、そちらに問い合わせた PC で `exam.internal` が開けないことがあります。
- **DNS を変えられない場合**：各 PC の hosts ファイル（Windows は `C:\Windows\System32\drivers\etc\hosts`、macOS・Linux は `/etc/hosts`）に `192.168.1.10 exam.internal` を書きます。手順3の DNS は要りません。

PC で `nslookup exam.internal` を実行し、`192.168.1.10` が返ることを確認します（hosts ファイルの場合は `ping exam.internal`）。返るのにブラウザで開けないときは、ブラウザの「セキュア DNS」の設定で別の DNS を選んでいないか確認してください。

**証明書**：PC で `http://exam.internal/exam-root.crt` をダウンロードし、[OS ごとの方法](./setup-reference.md#各-pc-に証明書を入れる)で入れます。HTTP で配るので、手順8の**確認用の値を紙や口頭で伝え**、見比べてもらってください。

### 10. 確認する

[公開後の確認](./setup-reference.md#公開後の確認)に沿って、ログイン、使う言語の実行、採点を確かめます。

### 11. バックアップを設定する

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

サーバーを再起動しても、アプリ・DB・Caddy・DNS は自動で起動します。

困ったときは、[共通資料の「困ったとき」](./setup-reference.md#困ったとき)を参照してください。

## 証明書とサーバーの管理

- CA の証明書の期限は10年です。サイトの証明書は短い期限で自動更新されるので、Caddy は動かしたままにします。
- `/etc/caddy/ca` を、ほかの人が読めない場所にも保存します。なくすと、作り直して全 PC に入れ直すことになります。
- **サーバーの IP アドレスを変えるとき**は、手順1、手順3の2か所（`listen-address` と `host-record`）、PC に配る DNS サーバーを直します。URL と証明書はそのまま使えます。
- **ホスト名を変えるとき**は、DNS・`CORS_ORIGIN`・CA・Caddyfile をすべて直し、全 PC に証明書を入れ直します。
