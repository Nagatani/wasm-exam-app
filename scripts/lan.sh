#!/usr/bin/env bash
# The whole system for a LAN on this host (docker-compose.lan.yml): needs only
# Docker (Compose 2.24+). See docs/network-setup.md「まとめて構築する」.
#
#   scripts/lan.sh up <IP address or host name>   build and start / upgrade
#   scripts/lan.sh up                             the same host again
#   scripts/lan.sh stop | status | logs [service]
#   scripts/lan.sh backup [dir] | restore <file.dump>
#   scripts/lan.sh compose …                      any docker compose command
#
# On Windows: scripts\lan.cmd, which runs this in a container.
#
# Unattended first start: LAN_ADMIN=<number> LAN_ADMIN_PASSWORD=<password>.
# LAN_NO_BUILD=1 uses images loaded with `docker load`.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
ENV_FILE=.env.lan
# What the messages tell the user to run (scripts/lan-cli sets it for Windows).
SELF="${LAN_COMMAND:-scripts/lan.sh}"

fail() {
  echo "$*" >&2
  exit 1
}
compose() {
  docker compose --env-file "$ENV_FILE" -f docker-compose.lan.yml "$@"
}
env_value() {
  sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1
}
need_setup() {
  [ -f "$ENV_FILE" ] || fail "まだ構築されていません。$SELF up <IPアドレスかホスト名> を実行してください。"
}

valid_host() {
  if [[ "$1" =~ ^[0-9.]+$ ]]; then
    [[ "$1" =~ ^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$ ]] || return 1
    local n
    for n in "${BASH_REMATCH[@]:1}"; do
      # No leading zeros (octal to some programs).
      [[ "$n" =~ ^(0|[1-9][0-9]*)$ ]] && [ "$n" -le 255 ] || return 1
    done
    [[ "$1" != 127.* && "$1" != 0.* ]]
  else
    # ≤ 40: it goes into the certificate's name (64 at most).
    [ "${#1}" -le 40 ] && [ "$1" != localhost ] &&
      [[ "$1" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$ ]]
  fi
}

create_env() {
  valid_host "$1" || fail "「$1」は使えません。このサーバーの IP アドレス（例：192.168.1.10）か、小文字のホスト名（例：exam.internal）を、https:// を付けずに指定してください。"
  # The database keeps the password it was created with.
  if docker volume inspect wasm-exam-lan_pgdata >/dev/null 2>&1; then
    fail "$ENV_FILE がありませんが、以前のデータベースが残っています。元の $ENV_FILE を戻してください。"
  fi
  local password
  password="$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')"
  (
    umask 077
    printf '# Written by scripts/lan.sh. Keep it: the database needs this password.\nLAN_HOST=%s\nLAN_DB_PASSWORD=%s\n' \
      "$1" "$password" >"$ENV_FILE"
  )
}

# Docker Desktop hands every connection over from one address of its own, which
# would be recorded as each student's (docs/network-setup.md).
set_record_ip() {
  local record=true
  grep -q '^RECORD_CLIENT_IP=' "$ENV_FILE" && return 0
  if [ "$(docker info --format '{{.OperatingSystem}}')" = 'Docker Desktop' ]; then
    record=false
    echo "Docker Desktop で動いているため、受験した端末の IP アドレスは記録しません。"
  fi
  printf 'RECORD_CLIENT_IP=%s\n' "$record" >>"$ENV_FILE"
}

wait_for_server() {
  local _
  for _ in $(seq 1 60); do
    if compose exec -T server node -e \
      "fetch('http://127.0.0.1:4000/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))" \
      </dev/null >/dev/null 2>&1; then return 0; fi
    sleep 2
  done
  compose logs --tail 30 db server >&2
  fail "サーバーが起動しませんでした。上のログを確認してください。"
}

# The first account becomes the administrator, so it is made before the
# proxy lets anyone in.
create_admin() {
  local users number="${LAN_ADMIN:-}" password="${LAN_ADMIN_PASSWORD:-}" again
  users="$(compose exec -T db psql -U wasm_exam -d wasm_exam -At -c 'SELECT count(*) FROM users' </dev/null)"
  [ "$users" = 0 ] || return 0
  if [ -z "$number" ] || [ -z "$password" ]; then
    [ -t 0 ] || fail "最初の管理者を登録できません。LAN_ADMIN と LAN_ADMIN_PASSWORD を指定してください。"
    echo
    echo "最初の管理者（教員）のアカウントを作ります。"
    read -r -p "学籍番号・教職員番号: " number
    read -r -s -p "パスワード: " password
    echo
    read -r -s -p "パスワード（もう一度）: " again
    echo
    [ "$password" = "$again" ] || fail "パスワードが一致しません。$SELF up をもう一度実行してください。"
  fi
  # Through stdin: arguments would show in the process list.
  printf '%s\n%s\n' "$number" "$password" | compose exec -T server node -e "
    const [studentNumber, password] = require('node:fs').readFileSync(0, 'utf8').split('\n');
    fetch('http://127.0.0.1:4000/api/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ studentNumber, password }),
    }).then(async (r) => {
      if (r.ok) return;
      console.error((await r.json()).error);
      process.exit(1);
    });" || fail "管理者を登録できませんでした。$SELF up をもう一度実行してください。"
  echo "管理者を登録しました：$number"
}

up() {
  local host="${1:-}"
  docker compose version >/dev/null 2>&1 || fail "Docker（Compose を含む）が必要です。"
  if [ ! -f "$ENV_FILE" ]; then
    [ -n "$host" ] || fail "使い方: $SELF up <このサーバーの IP アドレスかホスト名>"
    create_env "$host"
  elif [ -n "$host" ] && [ "$host" != "$(env_value LAN_HOST)" ]; then
    fail "この環境は $(env_value LAN_HOST) 用です。変える手順は docs/network-setup.md の「URL を変える」にあります。"
  fi
  set_record_ip
  host="$(env_value LAN_HOST)"
  # Once: a second build could recreate the server that was just started.
  if [ "${LAN_NO_BUILD:-}" != 1 ]; then compose build; fi

  compose up -d --no-build db judge server
  wait_for_server
  create_admin
  compose up -d --no-build --wait proxy

  echo
  echo "起動しました。"
  echo "  サイト                 https://$host/"
  echo "  証明書の入れ方（各 PC） http://$host/"
  echo "証明書の確認用の値（各 PC に入れる人へ、別の手段で伝えてください）："
  compose exec -T proxy sh -c 'for h in sha1 sha256; do openssl x509 -in /data/lan-ca/root.crt -noout -fingerprint -$h; done' </dev/null | sed 's/^/  /'
}

# The backup scripts of the development database, pointed at this project.
backup_env() {
  COMPOSE_FILE=docker-compose.lan.yml COMPOSE_ENV_FILES="$ENV_FILE" \
    BACKUP_PROD=1 PROD_COMPOSE_FILE=docker-compose.lan.yml "$@"
}

command="${1:-}"
[ $# -eq 0 ] || shift
case "$command" in
  up) up "$@" ;;
  stop) need_setup && compose stop ;;
  status) need_setup && compose ps ;;
  logs) need_setup && compose logs --tail 200 -f "$@" ;;
  compose) need_setup && compose "$@" ;;
  backup) need_setup && backup_env server/scripts/backup-db-docker.sh "$@" ;;
  restore)
    need_setup
    [ -f "${1:-}" ] || fail "使い方: $SELF restore <バックアップ.dump>"
    # `stop`, not `down`: the images are restored through the container.
    compose stop server
    backup_env server/scripts/restore-db-docker.sh "$1" || {
      compose start server
      fail "リストアを中止しました。"
    }
    compose start server
    wait_for_server
    ;;
  *) sed -n '2,16s/^# \{0,1\}//p' "${BASH_SOURCE[0]}"; exit 1 ;;
esac
