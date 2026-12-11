#!/bin/sh
# Entrypoint of the server image (server/Dockerfile, docker-compose.prod.yml).
# Applies pending migrations, then replaces itself with the server process.
# The server runs as a single instance (see docs/operations.md), so running
# `prisma migrate deploy` on every start can't race another instance; with
# nothing pending it is a quick no-op. A failed migration stops the start —
# the container exits with the error in its log instead of serving against a
# schema it doesn't match.
# MIGRATE_ON_START=false (or 0) skips it, e.g. to apply migrations by hand.
set -e

case "${MIGRATE_ON_START:-true}" in
  false | 0)
    echo "MIGRATE_ON_START=${MIGRATE_ON_START}: skipping database migrations."
    ;;
  *)
    echo "Applying database migrations (prisma migrate deploy)..."
    cd /app/server
    ./node_modules/.bin/prisma migrate deploy
    cd /app
    ;;
esac

exec node /app/server/dist/index.js
