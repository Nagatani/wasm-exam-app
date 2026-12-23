#!/usr/bin/env bash
# Snapshot the docker-compose-managed dev/self-hosted PostgreSQL
# (docker-compose.yml's `db` service, repo root) via `docker compose exec`,
# so pg_dump always matches the server's exact version — and the uploaded
# statement images on the host beside it (…-uploads.tar.gz).
#
# This sidesteps a host-vs-container PostgreSQL client version mismatch —
# hit firsthand while adding this script: docker-compose.yml pins
# `postgres:16`, but a Homebrew-installed pg_dump 14 on the host could
# neither write a dump compatible with a 16 server nor read one back
# ("server version mismatch" / "unsupported version in file header"). Running
# pg_dump *inside* the same container as the server avoids the whole
# question. For an external/managed production PostgreSQL instead, use
# backup-db.sh with matching client tools (see docs/operations.md
# "バックアップ・リストア").
#
# Usage (from the repo root, where docker-compose.yml lives, with
# `docker compose up -d db` already running):
#   server/scripts/backup-db-docker.sh [backup-dir]

set -euo pipefail
# Dumps hold personal data and unchanged initial passwords: only the user
# running this may read them.
umask 077

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BACKUP_DIR="${1:-$REPO_ROOT/server/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
POSTGRES_USER="${POSTGRES_USER:-wasm_exam}"
POSTGRES_DB="${POSTGRES_DB:-wasm_exam}"

cd "$REPO_ROOT"
# shellcheck source=db-url.sh
source "$REPO_ROOT/server/scripts/db-url.sh"
# shellcheck source=backup-lib.sh
source "$REPO_ROOT/server/scripts/backup-lib.sh"

# `docker compose ps db` succeeds even when the service is stopped: ask for
# the running services and look for db among them.
if ! docker compose ps --status running --services 2>/dev/null | grep -qx db; then
  echo "docker compose couldn't find a running 'db' service." >&2
  echo "Start the dev DB first: docker compose up -d db" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
OUT_FILE="$BACKUP_DIR/wasm-exam-${TIMESTAMP}${BACKUP_SUFFIX:-}.dump"

echo "Backing up (via docker compose exec) to $OUT_FILE ..."
if ! docker compose exec -T db pg_dump -U "$POSTGRES_USER" -F c -d "$POSTGRES_DB" </dev/null >"$OUT_FILE"; then
  # The shell redirect creates $OUT_FILE before the command can fail — don't
  # leave a 0-byte file that looks like a successful backup.
  rm -f "$OUT_FILE"
  exit 1
fi
echo "Done ($(du -h "$OUT_FILE" | cut -f1))."

backup_uploads "$OUT_FILE"
prune_backups "$BACKUP_DIR" "$RETENTION_DAYS"
