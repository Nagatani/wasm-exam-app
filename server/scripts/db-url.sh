# Sourced by backup-db.sh / restore-db.sh (not run directly).
#
# Sets DATABASE_URL from the environment, or else from server/.env — read as
# data, not `source`d: a password with & ; $ or spaces, or any other line of
# the file, must not be run as shell. Then derives:
#   PG_URL          DATABASE_URL without the Prisma-era query parameters libpq rejects
#                   (schema, connection_limit, …), which libpq refuses.
#   PG_SCHEMA_ARGS  --schema=<name> when the URL names a non-public schema.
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

  local base="${DATABASE_URL%%\?*}" query="" kept="" schema="" param key
  if [ "$base" != "$DATABASE_URL" ]; then query="${DATABASE_URL#*\?}"; fi
  local IFS='&'
  for param in $query; do
    key="${param%%=*}"
    case "$key" in
      schema) schema="${param#*=}" ;;
      connection_limit | pool_timeout | pgbouncer | socket_timeout | statement_cache_size | sslaccept | sslidentity | sslpassword) ;;
      "") ;;
      *) kept="${kept:+$kept&}$param" ;;
    esac
  done
  PG_URL="$base${kept:+?$kept}"
  PG_SCHEMA_ARGS=()
  if [ -n "$schema" ] && [ "$schema" != "public" ]; then PG_SCHEMA_ARGS=("--schema=$schema"); fi
  MASKED_DB_URL="$(printf '%s' "$PG_URL" | sed -E 's#(://[^:/@]+):[^@]*@#\1:***@#')"
}
