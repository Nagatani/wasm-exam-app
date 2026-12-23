#!/usr/bin/env bash
# Restore a pg_dump custom-format backup into the docker-compose-managed
# dev/self-hosted PostgreSQL (docker-compose.yml's `db` service, repo root)
# via `docker compose exec`, so pg_restore always matches the server's exact
# version (see backup-db-docker.sh for why that matters).
#
# DESTRUCTIVE: everything in the target database is replaced by the backup, in
# one transaction (a failure leaves the database as it was). The current
# database is backed up first (…-before-restore.dump in server/backups, or
# BACKUP_DIR); RESTORE_SKIP_BACKUP=1 skips that when it can't be dumped.
# Uploaded images are added back from the …-uploads.tar.gz beside the dump.
# Stop the server while restoring.
#
# Usage (from the repo root, with `docker compose up -d db` already running):
#   server/scripts/restore-db-docker.sh <backup-file.dump>

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
POSTGRES_USER="${POSTGRES_USER:-wasm_exam}"
POSTGRES_DB="${POSTGRES_DB:-wasm_exam}"

# shellcheck source=db-url.sh
source "$REPO_ROOT/server/scripts/db-url.sh"
# shellcheck source=backup-lib.sh
source "$REPO_ROOT/server/scripts/backup-lib.sh"

BACKUP_FILE="${1:-}"
if [ -z "$BACKUP_FILE" ] || [ ! -f "$BACKUP_FILE" ]; then
  echo "Usage: $0 <backup-file.dump>" >&2
  exit 1
fi
BACKUP_FILE="$(cd "$(dirname "$BACKUP_FILE")" && pwd)/$(basename "$BACKUP_FILE")"
cd "$REPO_ROOT"

# `docker compose ps db` succeeds even when the service is stopped: ask for
# the running services and look for db among them.
if ! docker compose ps --status running --services 2>/dev/null | grep -qx db; then
  echo "docker compose couldn't find a running 'db' service." >&2
  echo "Start the dev DB first: docker compose up -d db" >&2
  exit 1
fi

# (</dev/null: exec would swallow the answer to the prompt below.)
warn_if_connected "$(docker compose exec -T db psql --no-psqlrc -At -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$CONNECTIONS_SQL" </dev/null)"
echo "This will DROP and recreate every object in the '$POSTGRES_DB' database"
echo "inside the docker-compose 'db' service, from: $BACKUP_FILE"
read -r -p "Type 'yes' to continue: " CONFIRM
if [ "$CONFIRM" != "yes" ]; then
  echo "Aborted."
  exit 1
fi

if [ "${RESTORE_SKIP_BACKUP:-}" != "1" ]; then
  echo "Backing up the current database first ..."
  # No pruning here: it could delete the very file being restored.
  if ! BACKUP_RETENTION_DAYS=0 BACKUP_SUFFIX=-before-restore "$REPO_ROOT/server/scripts/backup-db-docker.sh" "${BACKUP_DIR:-$SERVER_DIR/backups}"; then
    echo "The current database could not be backed up; nothing was changed." >&2
    echo "Set RESTORE_SKIP_BACKUP=1 to restore without that." >&2
    exit 1
  fi
fi

dump_as_sql() {
  docker compose exec -T db pg_restore --no-owner --no-privileges --file=- <"$BACKUP_FILE"
}
if ! restore_sql dump_as_sql |
  docker compose exec -T db psql --no-psqlrc --quiet --set=ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" >/dev/null; then
  echo "Restore failed: the database was left as it was." >&2
  exit 1
fi
restore_uploads "$BACKUP_FILE"
echo "Restore complete."
echo "Run 'npm --prefix server run db:migrate' next to apply any migrations newer than the dump."
