#!/usr/bin/env bash
# Waits (≤ 2 minutes) until a server answers /api/health as ok: DB and judge up.
set -euo pipefail
for _ in $(seq 1 60); do
  if curl -fsS "$1/api/health" 2>/dev/null; then echo; exit 0; fi
  sleep 2
done
echo "not healthy: $(curl -sS "$1/api/health" 2>&1 || true)" >&2
exit 1
