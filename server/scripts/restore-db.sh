#!/usr/bin/env bash
# Restore a pg_dump custom-format backup (from backup-db.sh) into the
# database at DATABASE_URL.
#
# DESTRUCTIVE: everything in the target database is replaced by the backup, in
# one transaction (a failure leaves the database as it was). The current
# database is backed up first (…-before-restore.dump in server/backups, or
# BACKUP_DIR); RESTORE_SKIP_BACKUP=1 skips that when it can't be dumped.
# Uploaded images are added back from the …-uploads.tar.gz beside the dump.
# Stop the server while restoring.
#
# Usage: server/scripts/restore-db.sh [--prod] <backup-file.dump>
#   --prod: of docker-compose.prod.yml, as in backup-db.sh.
#
# Requires DATABASE_URL in the environment, or in that file (server/.env).

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# shellcheck source=db-url.sh
source "$SCRIPT_DIR/db-url.sh"
takes_prod "$@"
[ "${1:-}" != "--prod" ] || shift
# shellcheck source=backup-lib.sh
source "$SCRIPT_DIR/backup-lib.sh"
load_database_url "$ENV_FILE" || exit 1

BACKUP_FILE="${1:-}"
if [ -z "$BACKUP_FILE" ] || [ ! -f "$BACKUP_FILE" ]; then
  echo "Usage: $0 [--prod] <backup-file.dump>" >&2
  exit 1
fi

for tool in pg_restore psql; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "$tool was not found on PATH. Install the PostgreSQL client tools" >&2
    echo "(matching the server's major version) and try again." >&2
    exit 1
  fi
done

warn_if_connected "$(psql --no-psqlrc -At --dbname="$PG_URL" -c "$CONNECTIONS_SQL" </dev/null)"
echo "This will DROP and recreate every object in the database at:"
echo "  $MASKED_DB_URL"
echo "from: $BACKUP_FILE"
read -r -p "Type 'yes' to continue: " CONFIRM
if [ "$CONFIRM" != "yes" ]; then
  echo "Aborted."
  exit 1
fi

if [ "${RESTORE_SKIP_BACKUP:-}" != "1" ]; then
  echo "Backing up the current database first ..."
  # No pruning here: it could delete the very file being restored.
  if ! BACKUP_RETENTION_DAYS=0 BACKUP_SUFFIX=-before-restore "$SCRIPT_DIR/backup-db.sh" "${BACKUP_DIR:-$SERVER_DIR/backups}"; then
    echo "The current database could not be backed up; nothing was changed." >&2
    echo "Set RESTORE_SKIP_BACKUP=1 to restore without that." >&2
    exit 1
  fi
fi

if ! restore_sql pg_restore --no-owner --no-privileges --file=- "$BACKUP_FILE" |
  psql --no-psqlrc --quiet --set=ON_ERROR_STOP=1 --dbname="$PG_URL" >/dev/null; then
  echo "Restore failed: the database was left as it was." >&2
  exit 1
fi
restore_uploads "$BACKUP_FILE"
echo "Restore complete."
echo "Migrations newer than the dump: 'npm --prefix server run db:migrate' (docker-compose.prod.yml applies them when the server starts)."
