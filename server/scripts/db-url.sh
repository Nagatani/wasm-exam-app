# Sourced by backup-db.sh / restore-db.sh (not run directly).
#
# Sets DATABASE_URL from the environment, or else from server/.env — read as
# data, not `source`d: a password with & ; $ or spaces, or any other line of
# the file, must not be run as shell. Then derives:
#   PG_URL          the URL to hand to pg_dump / pg_restore (= DATABASE_URL).
#   MASKED_DB_URL   for messages: the password replaced with ***.

load_database_url() {
  local env_file="$1"
  if [ -z "${DATABASE_URL:-}" ] && [ -f "$env_file" ]; then
    local line
    line="$(grep -E '^[[:space:]]*(export[[:space:]]+)?DATABASE_URL[[:space:]]*=' "$env_file" | tail -n 1 || true)"
    if [ -n "$line" ]; then
      line="${line#*=}"
      # Trim surrounding whitespace, then one pair of matching quotes.
      line="$(printf '%s' "$line" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//')"
      case "$line" in
        \"*\") line="${line#\"}"; line="${line%\"}" ;;
        \'*\') line="${line#\'}"; line="${line%\'}" ;;
      esac
      DATABASE_URL="$line"
    fi
  fi
  if [ -z "${DATABASE_URL:-}" ]; then
    echo "DATABASE_URL is not set (checked the environment and server/.env)." >&2
    return 1
  fi

  PG_URL="$DATABASE_URL"
  MASKED_DB_URL="$(printf '%s' "$PG_URL" | sed -E 's#(://[^:/@]+):[^@]*@#\1:***@#')"
}
