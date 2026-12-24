# そのほかの公開方法

[セットアップの選び方](./setup.md)の 1〜4 に当てはまらない場合の手順です。サーバーの構築は[手順書3](./setup-lan.md)と共通なので、違うところだけを書きます。

## インターネットに公開する

```
[生徒の PC] ──インターネット──► [Caddy :443] ──► [server 127.0.0.1:4000]
```

個人情報を学外から届く場所に置くことになるので、先に組織の規程と担当部署に確認してください。

1. **ドメイン名を用意します**。組織のドメインに `exam.example.ac.jp` を追加してもらうか、レジストラで取得します。
2. **DNS に登録します**。A レコード（IPv6 も使うなら AAAA も）を、サーバーのグローバル IP アドレスに向けます。`dig +short exam.example.ac.jp` で確認します。
   - サーバーがルーターの内側にある場合は、ルーターで 80 番と 443 番をサーバーに転送します。
3. **サーバーにアプリを構築します**。[手順書3](./setup-lan.md)の手順2〜6 を行います。ファイアウォールの 80・443 番の行だけは、`sudo ufw allow 80,443/tcp` に変えます（証明書の取得と更新にも必要です）。
4. **Caddy を入れます**。手順書3の手順7の1 と同じです。
5. **`/etc/caddy/Caddyfile` を書きます**。証明書は自動で取得・更新されます。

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
   sudo -u caddy caddy validate --config /etc/caddy/Caddyfile
   sudo systemctl reload caddy
   ```

   nginx を使う場合は[設定例](./operations.md#リバースプロキシの設定例)を参照し、証明書は certbot などで取得します。
6. **[確認](./setup-reference.md#公開後の確認)します**。学内からだけでなく、スマートフォンの回線など学外からも開いてください。

**試験だけは学内で受けさせたい**場合、このアプリに試験ごとの接続元の制限はありません。「開始の合言葉」（[教員ガイド](./teacher-guide.md)）を教室で伝える方法はありますが、合言葉は教室の外にも伝えられるので、会場の証明にはなりません。確実に学内に限るなら、サイト全体に[接続元の制限](#学内と-vpn-からだけ使えるようにする)をかけます。

## 学内と VPN からだけ使えるようにする

学外からは組織の VPN を通して使わせる方法です。サーバーの設定は[手順書3](./setup-lan.md)と同じで、VPN の利用者から 443 番に届くよう、ファイアウォールと学内 DNS を設定してもらいます。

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

## すでにあるリバースプロキシやロードバランサーの後ろに置く

組織のプロキシが別のサーバーにあり、そこで HTTPS を終える場合です。[手順書3](./setup-lan.md)の手順2〜6 でアプリを構築し、手順7の代わりに次を行います。

1. `docker-compose.prod.yml` と同じ場所の `.env` に、プロキシから届くこのサーバーのアドレスを書きます。

   ```
   SERVER_BIND_ADDRESS=192.168.1.10
   ```

2. 4000 番に接続できる相手を、プロキシだけに絞ります。**Docker が公開するポートに ufw は効きません**。ネットワーク機器で絞るか、`DOCKER-USER` チェーンに書きます（例。`192.168.1.2` がプロキシ、`eth0` がそのネットワークの口。再起動後も残るように保存してください）。

   ```bash
   sudo iptables -I DOCKER-USER -i eth0 -p tcp -m conntrack --ctorigdstport 4000 ! -s 192.168.1.2 -j DROP
   ```

3. `TRUST_PROXY` を、`server` までに通るプロキシの段数にします。1段なら `1`、ロードバランサーと Caddy の2段なら `2` です。
4. `CORS_ORIGIN` は、生徒が開く URL のままです。設定を変えたら `docker compose -f docker-compose.prod.yml up -d` で反映します。
5. プロキシ側の本文の上限（50MB）、待ち時間（300秒）、COOP / COEP ヘッダーを消さないことを、[設定例](./operations.md#リバースプロキシの設定例)に合わせてもらいます。
6. プロキシとこのサーバーの間は暗号化されません。信頼できるネットワークの中だけで使ってください。

## トンネル型のサービス（Cloudflare Tunnel、Tailscale など）

ルーターの設定なしで外から使えるようにできますが、授業での利用は勧めません。

- **Cloudflare Tunnel** など、サービス側で HTTPS を終えるものは、学籍番号・パスワード・答案が外部の事業者を平文で通ります。「個人情報は組織が管理する環境に置く」という本アプリの方針に合いません。使う場合は、組織の承認を得てください。
- **Tailscale** など、端末どうしをつなぐ VPN は、生徒全員の端末にアプリとアカウントが必要です。管理者が保守のために入る用途には向いています。

## オフラインの LAN で、手順書3・4 の構成を使う

サーバーがインターネットに出られない場合は、CPU の種類（x86-64 / ARM）が同じ別の PC でイメージを作って運びます。Docker・PostgreSQL・Caddy などのパッケージも、別の方法で用意する必要があります。まとめて済ませたい場合は、[手順書2 のオフライン構築](./setup-docker.md#オフラインで構築する)が簡単です。

```bash
# イメージを作る PC（server/.env.prod.docker も用意しておく）
SELF_HOST_RUNTIMES=1 docker compose -f docker-compose.prod.yml build
docker save -o wasm-exam-images.tar wasm-exam-app-server:latest wasm-exam-app-judge:latest

# サーバー（同じ版のリポジトリと、server/.env.prod.docker も置いておく）
docker load -i wasm-exam-images.tar
docker compose -f docker-compose.prod.yml up -d --no-build
```

AI 機能のモデルは含まれません。使う場合は[学内ミラー](./operations.md#pyodide--webllm-学内ミラーの必須ヘッダー)を用意します。
