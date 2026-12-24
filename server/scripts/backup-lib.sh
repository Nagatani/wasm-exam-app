# Sourced by the backup / restore scripts (not run directly): what the host and
# the docker variants share. Needs db-url.sh (env_file_value).

SERVER_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Where the server keeps the statement images (UPLOADS_DIR, a relative path
# being relative to server/ as for `npm start`).
uploads_dir() {
  local dir="${UPLOADS_DIR:-$(env_file_value "$SERVER_DIR/.env" UPLOADS_DIR)}"
  dir="${dir:-uploads}"
  case "$dir" in
    /*) printf '%s' "$dir" ;;
    *) printf '%s' "$SERVER_DIR/$dir" ;;
  esac
}

# wasm-exam-X.dump → wasm-exam-X-uploads.tar.gz: one backup is the pair.
uploads_archive_for() {
  printf '%s' "${1%.dump}-uploads.tar.gz"
}

# A new dump's path in $1: never an existing one. Two backups in the same
# second would otherwise overwrite each other — for a restore, possibly the
# very dump being restored.
new_backup_file() {
  local file
  while
    file="$1/wasm-exam-$(date +%Y%m%d-%H%M%S)${BACKUP_SUFFIX:-}.dump"
    [ -e "$file" ]
  do sleep 1; done
  printf '%s' "$file"
}

# Topology B: tar on the `uploads` volume, through the image and volumes of the
# server's container — running or stopped, so also during a restore.
# (PROD_COMPOSE_FILE: scripts/lan.sh points it at docker-compose.lan.yml.)
prod_tar() {
  local id file="${PROD_COMPOSE_FILE:-docker-compose.prod.yml}"
  id="$(cd "$SERVER_DIR/.." && docker compose -f "$file" ps -aq server | head -n 1)"
  if [ -z "$id" ]; then
    echo "No 'server' container of $file here: the images can't be reached." >&2
    echo "(Stop it with 'stop', not 'down', before a restore.)" >&2
    return 1
  fi
  docker run --rm -i --network none --volumes-from "$id" --entrypoint tar \
    "$(docker inspect -f '{{.Image}}' "$id")" "$@"
}

backup_uploads() {
  local archive dir
  archive="$(uploads_archive_for "$1")"
  if [ "${BACKUP_PROD:-}" = "1" ]; then
    if ! prod_tar -czf - -C /app/server/uploads . </dev/null >"$archive"; then
      rm -f "$archive"
      echo "The images were NOT backed up." >&2
      return 1
    fi
    echo "Images: $archive ($(du -h "$archive" | cut -f1))."
    return 0
  fi
  dir="$(uploads_dir)"
  if [ ! -d "$dir" ] || [ -z "$(ls -A "$dir")" ]; then
    echo "No uploaded images in $dir — only the database was backed up."
    echo "(In docker-compose.prod.yml they are in the 'uploads' volume: use --prod.)"
    return 0
  fi
  if ! tar -czf "$archive" -C "$dir" .; then
    rm -f "$archive"
    return 1
  fi
  echo "Images: $archive ($(du -h "$archive" | cut -f1))."
}

# Adds the images back; ones uploaded since are kept (names are random UUIDs).
restore_uploads() {
  local archive dir
  archive="$(uploads_archive_for "$1")"
  dir="$(uploads_dir)"
  if [ ! -f "$archive" ]; then
    echo "No $(basename "$archive") beside the dump — uploaded images were not restored."
    return 0
  fi
  if [ "${BACKUP_PROD:-}" = "1" ]; then
    prod_tar -xzf - -C /app/server/uploads <"$archive" || return 1
    echo "Images restored into the 'uploads' volume."
    return 0
  fi
  mkdir -p "$dir"
  tar -xzf "$archive" -C "$dir"
  echo "Images restored into $dir."
}

prune_backups() {
  local dir="$1" days="$2" old
  [ "$days" -gt 0 ] || return 0
  old="$(find "$dir" \( -name 'wasm-exam-*.dump' -o -name 'wasm-exam-*-uploads.tar.gz' \) -mtime "+$days" -print)"
  [ -n "$old" ] || return 0
  echo "Pruning backups older than ${days}d:"
  echo "$old"
  find "$dir" \( -name 'wasm-exam-*.dump' -o -name 'wasm-exam-*-uploads.tar.gz' \) -mtime "+$days" -delete
}

CONNECTIONS_SQL='SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()'

warn_if_connected() {
  [ "${1:-0}" -gt 0 ] || return 0
  echo "WARNING: $1 other connection(s) to this database are open. Stop the server first:"
  echo "it keeps sessions and the grading queue in memory, and would go on writing."
}

# The SQL of a whole restore, for psql with ON_ERROR_STOP: an empty schema
# (tables added by migrations newer than the dump must go too, or they block
# the restore and the next db:migrate), then the dump. "$@" prints the dump as
# SQL. COMMIT is only sent once that succeeded — psql rolls back at the end of
# its input otherwise, so a bad dump leaves the database as it was.
restore_sql() {
  echo 'SET client_min_messages = warning;'
  echo 'BEGIN;'
  echo "SET LOCAL lock_timeout = '15s';"
  echo 'DROP SCHEMA public CASCADE;'
  echo 'CREATE SCHEMA public;'
  # pg_restore 17+ sets a parameter in its preamble that older servers reject.
  # (The callers' pipefail makes a failed pg_restore fail this pipe.)
  "$@" | sed '1,40{/^SET transaction_timeout = 0;$/d;}' || return 1
  echo 'COMMIT;'
}
