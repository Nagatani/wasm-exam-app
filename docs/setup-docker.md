# 2. Docker での簡単セットアップ（LAN 内 HTTPS）

1台のサーバーに、アプリ・DB・採点環境・HTTPS・証明書の配布ページをまとめて構築します。DNS も、証明書の発行の依頼も要りません。

```
                 ┌─────────── サーバー（192.168.1.10）の Docker ───────────┐
[生徒の PC] ─https─►  proxy (Caddy) ──► server ──► db (PostgreSQL)         │
[生徒の PC] ─http──►  証明書の配布ページ   └──► judge（採点。外向き通信不可）│
                 └─────────────────────────────────────────────────────────┘
```

**使うすべての PC に、証明書を1回入れる必要があります**。持ち込み PC が多い場合は、[3. 組織の DNS と証明書を使う](./setup-lan.md)を検討してください。

動作は、Linux（自動テスト）と、Windows の Docker Desktop（実機で、構築から HTTPS での接続まで）で確認しています。

## 必要なもの

| もの | 内容 |
|---|---|
| サーバーにする PC | Linux、Windows、macOS。授業中は起動したままにする |
| 固定の IP アドレス | [調べ方と固定のしかた](./setup.md#調べ方と固定のしかた)。この資料の例は `192.168.1.10` |
| Docker | Linux は [Docker Engine](https://docs.docker.com/engine/install/)、Windows・macOS は [Docker Desktop](https://docs.docker.com/desktop/)。Compose は 2.24 以降（`docker compose version`） |
| Git | Windows は [Git for Windows](https://git-scm.com/downloads/win) |
| 空いているポート | 80 と 443 |
| インターネット接続 | 構築と更新のときだけ。つながらない場合は[オフラインで構築する](#オフラインで構築する) |

- Docker Desktop は、組織の規模や種類によって有償の契約が必要です。利用条件を確認してください。
- Linux で `docker` に `sudo` が必要な場合は、`sudo usermod -aG docker "$USER"` を実行し、ログインし直します（このグループの人は、サーバーの管理者と同じ権限を持ちます）。

## 使うコマンド

同じ操作を、OS ごとに次のコマンドで行います。どちらもリポジトリのフォルダーで実行します。

| OS | コマンド | 実行する場所 |
|---|---|---|
| Linux・macOS | `scripts/lan.sh` | ターミナル |
| Windows | `scripts\lan.cmd` | コマンドプロンプトか PowerShell（WSL は不要） |

**IP アドレスを書くのは、初回の `up` だけです**。`.env.lan` に保存され、2回目からは `up` だけで同じ設定が使われます。

## 手順

### 1. 取得する

```bash
git clone https://github.com/Nagatani/wasm-exam-app.git
cd wasm-exam-app
```

### 2. サーバーの IP アドレスを指定して構築する

Linux・macOS：

```bash
scripts/lan.sh up 192.168.1.10
```

Windows：

```bat
scripts\lan.cmd up 192.168.1.10
```

`https://` やポート番号は付けません。初回は、イメージを作るので時間がかかります。

途中で、最初の管理者（教員）の番号とパスワードを尋ねます。登録が済むまで、ほかの PC からは開けません。

終わると、次の3つが表示されます。**確認用の値は手順4で使うので控えてください。**

- サイトの URL（`https://192.168.1.10/`）
- 証明書の入れ方のページ（`http://192.168.1.10/`）
- 証明書の確認用の値

### 3. ファイアウォールを設定する

学内から 80 番（証明書の配布）と 443 番（サイト）に届くようにします。

**Windows**：管理者の PowerShell で実行します。

```powershell
New-NetFirewallRule -DisplayName "wasm-exam-app" -Direction Inbound -Protocol TCP -LocalPort 80,443 -RemoteAddress LocalSubnet -Action Allow
```

`LocalSubnet` は同じサブネットだけです。教室が別のサブネットなら、`192.168.0.0/16` のように範囲を書きます。

**Linux**：Docker が公開するポートには ufw が効かないので、許可の設定は要りません。接続元を絞りたい場合は、ルーターなどのネットワーク機器で行います。

### 4. 各 PC に証明書を入れる

1. 生徒が使う PC で `http://192.168.1.10/` を開きます（**ここだけ `http`**）。
2. 画面の手順に従って証明書を入れ、ブラウザを再起動します。
3. `https://192.168.1.10/` を開き、警告が出ないことを確かめます。

- 配布ページは HTTP なので、途中ですり替えられる可能性があります。手順2の**確認用の値を紙や口頭で伝え**、入れる人に見比べてもらってください。
- PC が多い場合は、グループポリシーなどで[まとめて入れられます](./setup-reference.md#各-pc-に証明書を入れる)。
- この証明書が証明できるのは、指定した IP アドレスだけです。ほかのサイトの偽装には使えません。

### 5. 確認する

[公開後の確認](./setup-reference.md#公開後の確認)に沿って、ログイン、使う言語の実行、採点を確かめます。

### 6. 再起動とバックアップに備える

- **Windows・macOS**：Docker Desktop の設定で、サインイン時の自動起動を有効にします。PC の再起動後は、サインインするまでサイトは開きません。スリープも無効にします。
- **Linux**：`sudo systemctl enable docker` で、起動時に自動で始まります。
- **DB もこのサーバーの中にあります**。`backup` を毎日実行し、別の機器にも写してください。Linux は cron（例：`0 3 * * * cd /path/to/wasm-exam-app && scripts/lan.sh backup`）、Windows はタスク スケジューラに登録します。

## 日常の操作

| したいこと | Linux・macOS | Windows |
|---|---|---|
| 状態を見る | `scripts/lan.sh status` | `scripts\lan.cmd status` |
| ログを見る（Ctrl+C で終わる） | `scripts/lan.sh logs server` | `scripts\lan.cmd logs server` |
| 止める | `scripts/lan.sh stop` | `scripts\lan.cmd stop` |
| 再開する | `scripts/lan.sh up` | `scripts\lan.cmd up` |
| バックアップする | `scripts/lan.sh backup` | `scripts\lan.cmd backup` |
| 元に戻す | `scripts/lan.sh restore server/backups/….dump` | `scripts\lan.cmd restore server\backups\….dump` |

バックアップは `server/backups/` に、DB（`.dump`）と画像（`-uploads.tar.gz`）の2つができます。

更新するときは、次の順に実行します（Windows は `scripts\lan.cmd`）。

```bash
scripts/lan.sh backup
git pull
scripts/lan.sh up
```

**消さないでください**

- `.env.lan`：URL と DB のパスワードが入っています。なくすと DB を開けません。控えを、ほかの人が読めない場所に置きます。
- `scripts/lan.sh compose down -v` は、**DB・画像・証明書をすべて消します**。実行しないでください。

## 設定を変える

`.env.lan` に1行ずつ書き、`up` を実行します。

| 設定 | 使う場面 |
|---|---|
| `JUDGE_CPUS=4` など | 採点を速くする（[採点の処理能力](./operations.md#採点の処理能力一斉提出への備え)） |
| `LAN_BIND_ADDRESS=192.168.1.10` | サーバーが複数の IP アドレスを持ち、1つだけで公開したい |

`docker compose` を直接使う操作は、`scripts/lan.sh compose …` に引数を続けて書きます。

### IP アドレスの代わりにホスト名を使う

`exam.internal` のような名前を、学内の DNS か全 PC の hosts ファイルに**先に登録できる場合だけ**、初回の `up` で IP アドレスの代わりに指定できます。

```bash
scripts/lan.sh up exam.internal
```

URL は `https://exam.internal/`、証明書のページは `http://exam.internal/` になります。この資料の `192.168.1.10` を読み替えてください。IP アドレスで開くことはできなくなります。

### IP アドレスやホスト名を変える

証明書が元の URL 専用なので、作り直して**全 PC に入れ直します**。DB と画像は残ります。

1. バックアップを取り、コンテナと古い証明書を消します（Windows は `scripts\lan.cmd`）。

   ```bash
   scripts/lan.sh backup
   scripts/lan.sh compose down          # -v は付けない
   docker volume rm wasm-exam-lan_ca    # 証明書だけを消す
   ```

2. `.env.lan` の `LAN_HOST=` を新しい IP アドレスかホスト名に書き換えます。`LAN_BIND_ADDRESS=` を書いている場合は、それも直します。
3. `scripts/lan.sh up` を実行し、手順4からやり直します。

## Docker Desktop では IP アドレスを記録しない

Windows・macOS の Docker Desktop では、**生徒の IP アドレスは記録されません**。Docker Desktop が通信を中継し、全員が同じ接続元に見えるためです。初回の `up` が自動で見分け、`.env.lan` に `RECORD_CLIENT_IP=false` と書きます。

| 機能 | Docker Desktop での動作 |
|---|---|
| 「受験した端末」の端末の区別、ブラウザの種類、時刻 | 記録する |
| 「受験した端末」と成績 CSV の IP アドレス | **記録しない**（画面は「IP アドレスは記録なし」、CSV は空欄） |
| 「複数の端末で受験」「ほかの生徒と同じ端末」の印 | 付く |
| 「ほかの生徒と違う場所からの接続」の印 | 付かない |
| ログイン失敗の制限 | IP アドレスごとの上限（15分に300回）を全員で共有する。学籍番号ごとの上限（10回）は、別の PC からの失敗も合わせて数える |

IP アドレスも記録したい場合は、サーバーを Linux で動かしてください。

## オフラインで構築する

サーバーがインターネットに出られない場合は、CPU の種類（x86-64 / ARM）が同じ別の PC でイメージを作って運びます。生徒の PC は、どの場合もインターネットにつながっていなくて構いません。

1. インターネットに出られる PC で、リポジトリを取得し、イメージを作ります（Linux・macOS、または Windows の Git Bash で実行）。`LAN_HOST=x` などは、作るときだけの仮の値です。

   ```bash
   LAN_HOST=x LAN_DB_PASSWORD=x docker compose -f docker-compose.lan.yml build
   docker pull postgres:16
   docker build -t wasm-exam-lan-cli:2 scripts/lan-cli    # サーバーが Windows の場合に使う
   docker save -o wasm-exam-images.tar wasm-exam-lan-server wasm-exam-lan-judge wasm-exam-lan-proxy postgres:16 wasm-exam-lan-cli:2
   ```

2. `wasm-exam-images.tar` と、**同じ版のリポジトリ**をサーバーに写し、読み込みます。

   ```bash
   docker load -i wasm-exam-images.tar
   ```

3. イメージを作らずに起動します。`LAN_NO_BUILD=1` は、`up` のたびに指定します。

   ```bash
   LAN_NO_BUILD=1 scripts/lan.sh up 192.168.1.10
   ```

   Windows のコマンドプロンプト：

   ```bat
   set LAN_NO_BUILD=1
   scripts\lan.cmd up 192.168.1.10
   ```

サーバーの時計は、学内の NTP サーバーに合わせます。

## 困ったとき

| 症状 | 対処 |
|---|---|
| `up` がポートを使えずに止まる | ほかのプログラムが 80 か 443 を使っている。Linux は `sudo ss -ltnp`、Windows は `netstat -ano` で調べて止める |
| `この環境は … 用です` と出る | 初回と違う IP アドレスを指定している。そのまま使うなら `up` だけを実行する。変えるなら[手順](#ip-アドレスやホスト名を変える) |
| `.env.lan がありませんが、以前のデータベースが残っています` と出る | 控えておいた `.env.lan` をリポジトリのフォルダーに戻す |
| ほかの PC から開けない | サーバー自身では開けるか、IP アドレスが変わっていないか、ファイアウォールを確認する |
| Windows で、ログに `set: illegal option -` や `not found` が出る | `git pull` で最新にし、`scripts\lan.cmd up` を実行し直す |

ログインや証明書の問題は、[共通資料の「困ったとき」](./setup-reference.md#困ったとき)にあります。
