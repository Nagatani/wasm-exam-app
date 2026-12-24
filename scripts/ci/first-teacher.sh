#!/usr/bin/env bash
# CI only: waits for a freshly deployed server and creates its first account
# (the bootstrap teacher), which the smoke test signs in with.
set -euo pipefail
bash "$(dirname "$0")/wait-healthy.sh" "$1"
curl -fsS -H 'content-type: application/json' \
  -d '{"studentNumber":"ci-teacher","password":"ci-password-1"}' "$1/api/auth/signup"
echo
