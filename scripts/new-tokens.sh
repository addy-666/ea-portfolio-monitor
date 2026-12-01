#!/usr/bin/env bash
# Generates a fresh Master Admin dashboard key (and optionally a per-account MT5 ingest token),
# and prints the SQL that stores ONLY their SHA-256 hashes in Supabase.
# Per-account ingest tokens and read-only share links can also be created directly in the
# dashboard's Master Admin Panel ("Admin" button) once you log in with the Master Admin key.
#
# Usage:
#   ./scripts/new-tokens.sh                       # Master Admin dashboard key only
#   ./scripts/new-tokens.sh 12345678 "Vantage"    # Also generate an ingest token for MT5 login 12345678
set -euo pipefail

gen() {
  local len="$1" out=""
  while [ "${#out}" -lt "$len" ]; do
    out="${out}$(head -c 64 /dev/urandom | base64 | tr -dc 'A-Za-z0-9')"
  done
  printf '%s' "${out:0:$len}"
}
sha() { printf '%s' "$1" | (sha256sum 2>/dev/null || shasum -a 256) | cut -d' ' -f1; }

DASH="pm_dash_$(gen 32)"
DASH_HASH="$(sha "$DASH")"

cat <<OUT
Master Admin key (type into the dashboard login screen):
  $DASH

-- Run this in Supabase -> SQL Editor:
insert into public.config(key, value) values
  ('dash_token_sha256', '$DASH_HASH')
on conflict (key) do update set value = excluded.value;
OUT

if [ "${1:-}" != "" ]; then
  LOGIN="$1"
  if ! [[ "$LOGIN" =~ ^[1-9][0-9]*$ ]]; then
    echo "Error: login must be a positive integer (got '$LOGIN')" >&2
    exit 1
  fi
  LABEL="${2:-}"
  SQ="'"
  LABEL_SQL="${LABEL//$SQ/$SQ$SQ}"
  ING="pm_ing_$(gen 32)"
  ING_PRE="${ING:0:14}..."
  ING_HASH="$(sha "$ING")"
  cat <<OUT

Per-account ingest token for MT5 #$LOGIN (paste into PortfolioMonitor.mq5 "Ingest token"):
  $ING

-- Also run in Supabase -> SQL Editor (or create tokens via the dashboard Admin panel instead):
insert into public.account_tokens(login, label, token_prefix, token_hash, enabled) values
  ($LOGIN, '$LABEL_SQL', '$ING_PRE', '$ING_HASH', true);
OUT
else
  echo ""
  echo "Tip: log into the dashboard with the Master Admin key above and click 'Admin'"
  echo "     to create per-account MT5 ingest tokens and read-only share links."
fi
