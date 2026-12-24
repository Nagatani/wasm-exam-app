#!/usr/bin/env bash
set -euo pipefail
cr="$(printf '\r')"
for f in scripts/lan.sh server/scripts/*.sh; do
  if grep -q "$cr" "$f"; then sed -i 's/\r$//' "$f"; fi
done
exec bash scripts/lan.sh "$@"
