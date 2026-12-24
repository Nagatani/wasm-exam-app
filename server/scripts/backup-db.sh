#!/usr/bin/env bash
# Snapshot the PostgreSQL database at DATABASE_URL to a timestamped
# pg_dump custom-format file, and the uploaded statement images beside it
# (…-uploads.tar.gz), then prune backups older than
# BACKUP_RETENTION_DAYS (default 30; set 0 to disable pruning).
#
# For a self-managed PostgreSQL instance (local dev, or a self-hosted
# production DB) — NOT needed when the deployment uses a managed PostgreSQL
# provider with its own backup/PITR feature (see docs/operations.md
# "バックアップ・リストア", which also covers scheduling this via cron/launchd).
#
# Usage: server/scripts/backup-db.sh [--prod] [backup-dir]
#   --prod: of docker-compose.prod.yml — DATABASE_URL from
#   server/.env.prod.docker, the images from the `uploads` volume.
#   backup-dir defaults to server/backups/ (gitignored — dumps contain
#   personal data: student IDs, names, scores, initial passwords).
#
# Requires DATABASE_URL in the environment, or in that file (server/.env).

set -euo pipefail
# Dumps hold personal data and unchanged initial passwords: only the user
# running this may read them.
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=db-url.sh
source "$SCRIPT_DIR/db-url.sh"
takes_prod "$@"
[ "${1:-}" != "--prod" ] || shift
BACKUP_DIR="${1:-$SCRIPT_DIR/../backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"

# shellcheck source=backup-lib.sh
source "$SCRIPT_DIR/backup-lib.sh"
load_database_url "$ENV_FILE" || exit 1

if ! command -v pg_dump >/dev/null 2>&1; then
  echo "pg_dump was not found on PATH. Install the PostgreSQL client tools" >&2
  echo "(matching the server's major version) and try again." >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
OUT_FILE="$(new_backup_file "$BACKUP_DIR")"

echo "Backing up to $OUT_FILE ..."
if ! pg_dump --format=custom --file="$OUT_FILE" "$PG_URL"; then
  # pg_dump creates the output file before it can fail (e.g. a client/server
  # version mismatch aborts after opening it) — don't leave a 0-byte file
  # that looks like a successful backup sitting in the backup dir.
  rm -f "$OUT_FILE"
  exit 1
fi
echo "Done ($(du -h "$OUT_FILE" | cut -f1))."

backup_uploads "$OUT_FILE"
prune_backups "$BACKUP_DIR" "$RETENTION_DAYS"
