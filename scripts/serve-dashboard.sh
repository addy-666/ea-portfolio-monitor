#!/usr/bin/env bash
# Opens the dashboard locally on macOS / Linux - no install needed (uses the built-in python3).
# Usage:  ./scripts/serve-dashboard.sh        then the browser opens http://localhost:8080
set -euo pipefail
cd "$(dirname "$0")/../dashboard"
PORT="${PORT:-8080}"
( sleep 1; (open "http://localhost:$PORT" 2>/dev/null || xdg-open "http://localhost:$PORT" 2>/dev/null || true) ) &
echo "Dashboard on http://localhost:$PORT  (Ctrl+C to stop)"
python3 -m http.server "$PORT" --bind 127.0.0.1
