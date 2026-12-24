#!/bin/sh
# Creates the CA on the first start, prepares the certificate page, runs Caddy.
set -eu
: "${LAN_HOST:?LAN_HOST is not set}"
CA=/data/lan-ca

if [ -f "$CA/host" ] && [ "$(cat "$CA/host")" != "$LAN_HOST" ]; then
  echo "この CA は $(cat "$CA/host") 用です。$LAN_HOST では使えません（docs/setup-docker.md の「IP アドレスやホスト名を変える」）。" >&2
  exit 1
fi

if [ ! -f "$CA/host" ]; then
  # The PCs will trust this CA, so it is limited to this one host: a stolen
  # key can't vouch for any other site. A kind of name that isn't listed would
  # be unlimited, hence the exclusions.
  case "$LAN_HOST" in
    *[!0-9.]*) names="permitted;DNS:$LAN_HOST,excluded;IP:0.0.0.0/0.0.0.0,excluded;IP:0:0:0:0:0:0:0:0/0:0:0:0:0:0:0:0" ;;
    *) names="permitted;IP:$LAN_HOST/255.255.255.255,permitted;DNS:invalid" ;;
  esac
  umask 077
  rm -rf "$CA.new"
  mkdir -p "$CA.new"
  openssl req -x509 -new -nodes -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 \
    -days 3650 -subj "/CN=wasm-exam-app LAN CA ($LAN_HOST)" \
    -addext 'basicConstraints=critical,CA:TRUE' \
    -addext 'keyUsage=critical,keyCertSign,cRLSign' \
    -addext "nameConstraints=critical,$names" \
    -keyout "$CA.new/root.key" -out "$CA.new/root.crt"
  printf '%s' "$LAN_HOST" >"$CA.new/host"
  # An intermediate signed by an earlier root would not match.
  rm -rf /data/caddy/pki /data/caddy/certificates "$CA"
  mv "$CA.new" "$CA"
fi

fingerprint() {
  openssl x509 -in "$CA/root.crt" -noout -fingerprint "-$1" | cut -d= -f2
}
umask 022
mkdir -p /srv/setup
cat "$CA/root.crt" >/srv/setup/exam-root.crt
sed -e "s/@HOST@/$LAN_HOST/g" -e "s/@SHA1@/$(fingerprint sha1)/g" -e "s/@SHA256@/$(fingerprint sha256)/g" \
  /etc/caddy/index.html >/srv/setup/index.html

exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
