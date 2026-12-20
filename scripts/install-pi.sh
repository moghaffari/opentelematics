#!/usr/bin/env bash
set -euo pipefail

# OpenTelematics — Raspberry Pi (ARM64) One-Command Docker Installer
# Usage:
#   git clone https://github.com/moghaffari/opentelematics.git ~/opentelematics
#   cd ~/opentelematics && ./scripts/install-pi.sh

INSTALL_DIR="${OPENTELEMATICS_DIR:-$HOME/opentelematics}"
DEMO_MODE="${DEMO_MODE:-false}"

echo "==> OpenTelematics Raspberry Pi Installer"
echo "    Install directory: ${INSTALL_DIR}"

if ! command -v docker >/dev/null 2>&1; then
  echo "==> Installing Docker Engine..."
  curl -fsSL https://get.docker.com | sh
  sudo usermod -aG docker "$USER" || true
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "==> Installing Docker Compose plugin..."
  sudo apt-get update -qq
  sudo apt-get install -y -qq docker-compose-plugin
fi

mkdir -p "${INSTALL_DIR}"
cd "${INSTALL_DIR}"

if [ ! -f .env ]; then
  echo "==> Generating cryptographic secrets in ${INSTALL_DIR}/.env ..."
  ENC_KEY="$(openssl rand -hex 32)"
  SESS_SECRET="$(openssl rand -hex 32)"
  SETUP_TOKEN="$(openssl rand -hex 16)"
  cat > .env <<EOF
PORT=3000
DEMO_MODE=${DEMO_MODE}
ENCRYPTION_KEY=${ENC_KEY}
SESSION_SECRET=${SESS_SECRET}
SETUP_TOKEN=${SETUP_TOKEN}
MFA_ISSUER=OpenTelematics
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=
EOF
  chmod 600 .env
fi

if [ ! -f docker-compose.yml ]; then
  echo "==> Please clone the OpenTelematics repository into ${INSTALL_DIR} or place docker-compose.yml here."
  echo "    Example: git clone https://github.com/moghaffari/opentelematics.git ${INSTALL_DIR}"
  exit 0
fi

echo "==> Building and starting OpenTelematics..."
docker compose up -d --build

IP_ADDR="$(hostname -I | awk '{print $1}')"
echo ""
echo "==> OpenTelematics is running!"
echo "    Local URL:   http://localhost:3000"
echo "    Network URL: http://${IP_ADDR:-<pi-ip>}:3000"
echo "    Health:      http://localhost:3000/api/health"
echo "    Data:        Docker volume (docker volume ls | grep opentelematics-data)"
if grep -q "^SETUP_TOKEN=." .env; then
  echo "    Setup token: see SETUP_TOKEN in ${INSTALL_DIR}/.env (needed to create the owner account)"
fi
