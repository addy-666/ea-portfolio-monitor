#!/usr/bin/env bash
# Generates a fresh ingest token (for the EA) and dashboard key (for the browser),
# and prints the SQL that stores ONLY their SHA-256 hashes in Supabase.
# Run the printed SQL in Supabase > SQL editor. Re-run any time to rotate the keys.
set -euo pipefail
gen() { head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c "$1"; }
sha() { printf '%s' "$1" | (sha256sum 2>/dev/null || shasum -a 256) | cut -d' ' -f1; }
ING="pm_ing_$(gen 32)"
DASH="pm_dash_$(gen 24)"
cat <<OUT
Ingest token  (paste into the EA input "Ingest token"):   $ING
Dashboard key (type into the dashboard login screen):     $DASH

-- Run this in Supabase SQL editor:
insert into public.config(key,value) values
 ('ingest_token_sha256','$(sha "$ING")'),
 ('dash_token_sha256','$(sha "$DASH")')
on conflict (key) do update set value = excluded.value;
OUT
