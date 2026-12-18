#!/usr/bin/env bash
# Copies the app from this PC to the server and (re)starts it there.
# Run in Git Bash from the project folder:
#   deploy/deploy.sh ubuntu@<server-ip>          update the code (keeps the server's .env and data)
#   deploy/deploy.sh ubuntu@<server-ip> --data   first time: also copy .env, the market database and
#                                                today's Fyers token (over SSH; never through git)
set -euo pipefail

HOST="${1:?usage: deploy/deploy.sh ubuntu@<server-ip> [--data]}"
DATA=0
[ "${2:-}" = "--data" ] && DATA=1
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
KEY="${XRAY_KEY:-$HOME/.ssh/oci_xray}"
OPTS=(-i "$KEY" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=20)
cd "$ROOT"

echo "1/4 building the page"
(cd frontend && npm run build >/dev/null)

echo "2/4 packing and copying the code"
TMP="$(mktemp -d)"
{ git ls-files --cached --others --exclude-standard backend deploy .env.example; echo frontend/dist; } | tar -czf "$TMP/xray.tgz" -T -
scp -q "${OPTS[@]}" "$TMP/xray.tgz" "$HOST:/tmp/xray.tgz"
ssh "${OPTS[@]}" "$HOST" 'mkdir -p ~/xray && tar -xzf /tmp/xray.tgz -C ~/xray && rm /tmp/xray.tgz'

if [ "$DATA" = 1 ]; then
  echo "3/4 copying .env, the database and the Fyers token"
  backend/.venv/Scripts/python.exe -c "import sqlite3,sys; s=sqlite3.connect('backend/runtime/market.db'); d=sqlite3.connect(sys.argv[1]); s.backup(d); d.close()" "$TMP/market.db"
  ssh "${OPTS[@]}" "$HOST" 'mkdir -p ~/xray/backend/runtime && chmod 700 ~/xray/backend/runtime && (sudo systemctl stop xray 2>/dev/null || true)'
  scp -q "${OPTS[@]}" .env "$HOST:xray/.env"
  scp -q "${OPTS[@]}" "$TMP/market.db" "$HOST:xray/backend/runtime/market.db"
  [ -f backend/runtime/fyers_token.json ] && scp -q "${OPTS[@]}" backend/runtime/fyers_token.json "$HOST:xray/backend/runtime/fyers_token.json"
  ssh "${OPTS[@]}" "$HOST" 'chmod 600 ~/xray/.env ~/xray/backend/runtime/*'
else
  echo "3/4 keeping the server's .env and data"
fi
rm -rf "$TMP"

echo "4/4 setting up and restarting on the server"
ssh "${OPTS[@]}" "$HOST" 'bash ~/xray/deploy/server-setup.sh'
