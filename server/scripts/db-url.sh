# Sourced by backup-db.sh / restore-db.sh (not run directly).
#
# takes_prod "$@" reads a leading --prod (topology B, docker-compose.prod.yml):
# BACKUP_PROD=1, and ENV_FILE is the file DATABASE_URL is read from.
#
# Sets DATABASE_URL from the environment, or else from ENV_FILE — read as
# data, not `source`d: a password with & ; $ or spaces, or any other line of
# the file, must not be run as shell. Then derives:
#   PG_URL          the URL to hand to pg_dump / pg_restore (= DATABASE_URL).
#   MASKED_DB_URL   for messages: the password replaced with ***.

# The value of a variable in an env file, or nothing.
env_file_value() {
  local env_file="$1" name="$2" line
  [ -f "$env_file" ] || return 0
  line="$(grep -E "^[[:space:]]*(export[[:space:]]+)?${name}[[:space:]]*=" "$env_file" | tail -n 1 || true)"
  [ -n "$line" ] || return 0
  line="${line#*=}"
  # Trim surrounding whitespace, then one pair of matching quotes.
  line="$(printf '%s' "$line" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//')"
  case "$line" in
    \"*\") line="${line#\"}"; line="${line%\"}" ;;
    \'*\') line="${line#\'}"; line="${line%\'}" ;;
  esac
  printf '%s' "$line"
}

takes_prod() {
  if [ "${1:-}" = "--prod" ]; then BACKUP_PROD=1; fi
  export BACKUP_PROD="${BACKUP_PROD:-}"
  ENV_FILE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/.env"
  if [ "$BACKUP_PROD" = "1" ]; then ENV_FILE="$ENV_FILE.prod.docker"; fi
}

load_database_url() {
  local env_file="$1"
  if [ -z "${DATABASE_URL:-}" ]; then
    DATABASE_URL="$(env_file_value "$env_file" DATABASE_URL)"
  fi
  if [ -z "${DATABASE_URL:-}" ]; then
    echo "DATABASE_URL is not set (checked the environment and $env_file)." >&2
    return 1
  fi

  PG_URL="$DATABASE_URL"
  MASKED_DB_URL="$(printf '%s' "$PG_URL" | sed -E 's#(://[^:/@]+):[^@]*@#\1:***@#')"
}
