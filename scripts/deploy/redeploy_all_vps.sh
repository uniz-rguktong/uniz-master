#!/bin/bash
set -euo pipefail

VPS_USER="${VPS_USER:-root}"
VPS_HOST="${VPS_HOST:?Set VPS_HOST to the VPS hostname or IP}"
VPS_WORK_DIR="${VPS_WORK_DIR:-/root/uniz-master}"

SERVICES=(
  "uniz-gateway:uniz-gateway:uniz-gateway"
  "uniz-gateway-api:uniz-gateway:uniz-gateway-api"
  "uniz-auth-service:uniz-auth:uniz-auth-service"
  "uniz-user-service:uniz-user:uniz-user-service"
  "uniz-academics-service:uniz-academics:uniz-academics-service"
  "uniz-outpass-service:uniz-outpass:uniz-outpass-service"
  "uniz-files-service:uniz-files:uniz-files-service"
  "uniz-mail-service:uniz-mail:uniz-mail-service"
  "uniz-notification-service:uniz-notifications:uniz-notification-service"
  "uniz-cron-service:uniz-cron:uniz-cron-service"
  "uniz-portal:uniz-portal:uniz-portal"
)

echo "[Push] Starting Full System Redeploy on VPS..."

for item in "${SERVICES[@]}"; do
  IFS=':' read -r IMAGE DIR DEPLOY <<< "$item"
  echo "[Build] Building and Deploying $DEPLOY..."
  ssh -o StrictHostKeyChecking=no "${VPS_USER}@${VPS_HOST}" "cd \"$VPS_WORK_DIR\" && docker build -t $IMAGE:local apps/$DIR && docker save $IMAGE:local | /usr/local/bin/k3s ctr images import - && kubectl rollout restart deployment $DEPLOY"
done

echo "[OK] All services successfully rolled out!"
