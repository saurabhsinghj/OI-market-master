#!/usr/bin/env bash
# Sets up (or updates) the X-Ray app on an Ubuntu server: Python 3.14 via uv, the packages,
# a systemd service that restarts the app after a crash or a reboot, and Tailscale.
# Run on the server from anywhere:  bash ~/xray/deploy/server-setup.sh
# Options: --no-service (skip the systemd service)  --no-tailscale (skip installing Tailscale)
set -euo pipefail

APP="$(cd "$(dirname "$0")/.." && pwd)"
SERVICE=1
TAILSCALE=1
for a in "$@"; do
  case "$a" in
    --no-service) SERVICE=0 ;;
    --no-tailscale) TAILSCALE=0 ;;
  esac
done

# Python 3.14 (the version the app is tested with) and its packages, through uv
export PATH="${UV_INSTALL_DIR:-$HOME/.local/bin}:$PATH"
if ! command -v uv >/dev/null 2>&1; then
  curl -LsSf https://astral.sh/uv/install.sh | sh
fi
cd "$APP/backend"
uv python install 3.14
[ -x .venv/bin/python ] || uv venv --python 3.14 .venv
uv pip install --quiet --python .venv/bin/python -r requirements.txt
.venv/bin/python -c "import fastapi, numpy, scipy, sklearn, anthropic, uvicorn; print('python packages ok')"
mkdir -p runtime && chmod 700 runtime
[ -f "$APP/.env" ] && chmod 600 "$APP/.env"

# A service: starts at boot, restarts 5 s after a crash
if [ "$SERVICE" = 1 ]; then
  sudo tee /etc/systemd/system/xray.service >/dev/null <<EOF
[Unit]
Description=F&O X-Ray terminal
After=network-online.target
Wants=network-online.target

[Service]
User=$USER
WorkingDirectory=$APP/backend
ExecStart=$APP/backend/.venv/bin/python run.py
Restart=always
RestartSec=5
Environment=PYTHONUNBUFFERED=1

[Install]
WantedBy=multi-user.target
EOF
  sudo systemctl daemon-reload
  sudo systemctl enable xray >/dev/null 2>&1
  sudo systemctl restart xray
  sleep 4
  if systemctl is-active --quiet xray; then echo "service xray: running"; else echo "service xray: NOT running"; sudo journalctl -u xray -n 30 --no-pager; exit 1; fi
fi

# Tailscale: the only way in. The app itself listens on 127.0.0.1 and no port is opened to the internet.
if [ "$TAILSCALE" = 1 ] && ! command -v tailscale >/dev/null 2>&1; then
  curl -fsSL https://tailscale.com/install.sh | sh
fi
echo "setup done"
