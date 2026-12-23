#!/usr/bin/env bash
# Checks backup → restore on a throwaway database (wasm_exam_restore_test,
# recreated every run): going back to a dump older than the schema, the
# images, and a broken dump leaving the database untouched.
#
# Usage: server/scripts/test-restore.sh            host pg_dump / psql (CI)
#        server/scripts/test-restore.sh --docker   the dev `db` container's

set -euo pipefail

SERVER_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DB=wasm_exam_restore_test
BASE_URL=postgresql://wasm_exam:wasm_exam@localhost:5433
export DATABASE_URL="$BASE_URL/$DB" POSTGRES_USER=wasm_exam POSTGRES_DB="$DB"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
export UPLOADS_DIR="$WORK/uploads" BACKUP_DIR="$WORK/backups"
mkdir -p "$UPLOADS_DIR"

if [ "${1:-}" = "--docker" ]; then
  VARIANT=-docker
  query() { (cd "$SERVER_DIR/.." && docker compose exec -T db psql -At -v ON_ERROR_STOP=1 -U wasm_exam -d "$1" -c "$2" </dev/null); }
else
  VARIANT=
  query() { psql -At -v ON_ERROR_STOP=1 "$BASE_URL/$1" -c "$2"; }
fi
backup() { "$SERVER_DIR/scripts/backup-db$VARIANT.sh" "$BACKUP_DIR"; }
restore() { echo yes | "$SERVER_DIR/scripts/restore-db$VARIANT.sh" "$1"; }
migrate() { (cd "$SERVER_DIR" && node src/cli/migrate.ts); }
expect() { [ "$2" = "$3" ] || { echo "FAILED: $1: expected '$2', got '$3'" >&2; exit 1; }; echo "ok: $1"; }
add_user() {
  query "$DB" "INSERT INTO users (\"studentNumber\", \"passwordHash\", \"displayName\") VALUES ('$1', 'x', '復元テスト')" >/dev/null
}
users() { query "$DB" 'SELECT string_agg("studentNumber", $$,$$ ORDER BY "studentNumber") FROM users'; }

query postgres "DROP DATABASE IF EXISTS $DB" >/dev/null
query postgres "CREATE DATABASE $DB" >/dev/null
migrate
add_user before
echo image >"$UPLOADS_DIR/a.png"
backup
DUMP="$(ls "$BACKUP_DIR"/*.dump)"
expect 'only the owner can read a backup' -rw------- "$(ls -l "$DUMP" | cut -c1-10)"

# An upgrade since: a new table pointing at an old one, and new data.
query "$DB" 'CREATE TABLE later (id text REFERENCES users(id)); INSERT INTO later SELECT id FROM users' >/dev/null
add_user after
rm "$UPLOADS_DIR/a.png"

head -c "$(($(wc -c <"$DUMP") * 9 / 10))" "$DUMP" >"$WORK/broken.dump"
if restore "$WORK/broken.dump" >"$WORK/broken.log" 2>&1; then echo "FAILED: a broken dump was accepted" >&2; exit 1; fi
expect 'a broken dump fails while restoring' 1 "$(grep -c '^Restore failed' "$WORK/broken.log")"
expect 'a broken dump changes nothing' after,before "$(users)"

restore "$DUMP"
expect 'the data is the backup’s' before "$(users)"
expect 'a table newer than the dump is gone' '' "$(query "$DB" "SELECT to_regclass('later')")"
expect 'the images are back' image "$(cat "$UPLOADS_DIR/a.png")"
migrate

# The state before the restore was kept, and is itself restorable.
restore "$(ls "$BACKUP_DIR"/*-before-restore.dump | tail -n 1)"
expect 'the backup taken before the restore works' after,before "$(users)"

query postgres "DROP DATABASE $DB" >/dev/null
echo "Backup / restore: all checks passed."
