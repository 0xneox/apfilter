#!/usr/bin/env bash
# Bootstrap a fresh Debian/Ubuntu GCE VM to run the 24/7 worker.
# Run once, as root:  sudo bash deploy/setup-vm.sh
set -euo pipefail

APP_DIR="/opt/apfilter"
ENV_DIR="/etc/rie"
LOG_DIR="/var/log/rie"
EXPORT_DIR="/var/lib/rie/exports"
SERVICE_USER="rie"
NODE_MAJOR="22"

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Please run as root (sudo bash deploy/setup-vm.sh)" >&2
  exit 1
fi

echo "==> Installing OS packages (ffmpeg, git, curl, ca-certificates)"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y --no-install-recommends ffmpeg git curl ca-certificates gnupg

echo "==> Installing Node.js ${NODE_MAJOR}"
if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | cut -d. -f1 | tr -d v)" -lt "${NODE_MAJOR}" ]]; then
  mkdir -p /etc/apt/keyrings
  curl -fsSL "https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key" \
    | gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_${NODE_MAJOR}.x nodistro main" \
    > /etc/apt/sources.list.d/nodesource.list
  apt-get update -y
  apt-get install -y nodejs
fi

echo "==> Creating service user and directories"
id -u "${SERVICE_USER}" >/dev/null 2>&1 || useradd --system --create-home --shell /usr/sbin/nologin "${SERVICE_USER}"
mkdir -p "${APP_DIR}" "${ENV_DIR}" "${LOG_DIR}" "${EXPORT_DIR}"
chown -R "${SERVICE_USER}:${SERVICE_USER}" "${LOG_DIR}" /var/lib/rie
chmod 750 "${ENV_DIR}"

if [[ ! -f "${APP_DIR}/package.json" ]]; then
  echo ""
  echo "==> ${APP_DIR} is empty. Clone the repo there, then re-run the deploy steps:"
  echo "    sudo git clone <REPO_URL> ${APP_DIR}"
  echo "    cd ${APP_DIR} && sudo -u ${SERVICE_USER} npm ci"
  echo ""
else
  echo "==> Installing dependencies in ${APP_DIR}"
  # The documented clone step runs as root, so ${APP_DIR} is root-owned and the
  # unprivileged service user cannot create node_modules. Hand it over first.
  chown -R "${SERVICE_USER}:${SERVICE_USER}" "${APP_DIR}"
  cd "${APP_DIR}"
  sudo -u "${SERVICE_USER}" npm ci
  sudo -u "${SERVICE_USER}" npm run typecheck
fi

if [[ ! -f "${ENV_DIR}/worker.env" ]]; then
  cp "${APP_DIR}/deploy/worker.env.example" "${ENV_DIR}/worker.env" 2>/dev/null || true
  chown root:"${SERVICE_USER}" "${ENV_DIR}/worker.env" 2>/dev/null || true
  chmod 640 "${ENV_DIR}/worker.env" 2>/dev/null || true
  echo "==> Created ${ENV_DIR}/worker.env — EDIT IT with real secrets before starting."
fi

echo "==> Installing systemd unit"
if [[ -f "${APP_DIR}/deploy/acharya-rie-worker.service" ]]; then
  cp "${APP_DIR}/deploy/acharya-rie-worker.service" /etc/systemd/system/acharya-rie-worker.service
  systemctl daemon-reload
  systemctl enable acharya-rie-worker.service
  echo "Unit installed. Start with:  sudo systemctl start acharya-rie-worker"
else
  echo "WARN: unit file not found; copy it from deploy/ manually."
fi

echo ""
echo "Next:"
echo "  1. Edit ${ENV_DIR}/worker.env (secrets + LOG_FILE_PATH)"
echo "  2. Apply Supabase migrations (see deploy/GCP_DEPLOYMENT.md)"
echo "  3. sudo systemctl start acharya-rie-worker && journalctl -u acharya-rie-worker -f"
