#!/usr/bin/env bash
# Apply Prisma migrations for every service schema on deploy.
# Safe to run repeatedly — no-op when already up to date.
#
# Usage (VPS / CI after secrets are loaded):
#   ./scripts/deploy/prisma-migrate-deploy-all.sh
#
# Requires per-service *_DATABASE_URL vars (see render-vps-secrets.sh).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

load_vault_env() {
  local file="$1"
  local line
  while IFS= read -r line || [ -n "$line" ]; do
    [[ "$line" =~ ^#.*$ ]] && continue
    [[ -z "$line" ]] && continue
    [[ "$line" != *"="* ]] && continue
    eval "export $line"
  done < "$file"
}

# deploy.sh exports the chosen vault first (SOPS temp or plaintext). Do not
# replace those values with a stale plaintext file.
if [ -z "${AUTH_DATABASE_URL:-}" ]; then
  sops_file="${UNIZ_SOPS_VAULT:-/root/uniz-secrets.env.sops}"
  plain_file="${UNIZ_PLAIN_VAULT:-/root/uniz-secrets.env}"
  if [ -f "$sops_file" ] && command -v sops >/dev/null 2>&1; then
    vault_tmp="$(mktemp)"
    chmod 600 "$vault_tmp"
    if SOPS_AGE_KEY_FILE=/root/age/uniz-vault.key \
      sops --input-type dotenv --output-type dotenv -d "$sops_file" >"$vault_tmp"; then
      load_vault_env "$vault_tmp"
    else
      shred -u "$vault_tmp" 2>/dev/null || rm -f "$vault_tmp"
      echo "[prisma] ERROR: sops decrypt failed" >&2
      exit 1
    fi
    shred -u "$vault_tmp" 2>/dev/null || rm -f "$vault_tmp"
  elif [ -f "$plain_file" ]; then
    load_vault_env "$plain_file"
  fi
fi

PRISMA_VERSION="${PRISMA_MIGRATE_VERSION:-6.19.3}"
PRISMA="npx --yes prisma@${PRISMA_VERSION}"

# Postgres publishes 127.0.0.1 (+ cni0 for pods), not the public NIC.
# Vault URLs may still use the VPS public IP — rewrite for local migrate.
rewrite_db_url_localhost() {
  local url="$1"
  local public_ip="${VPS_IP:?Set VPS_IP to the VPS public address}"
  url="${url//@${public_ip}:/@127.0.0.1:}"
  url="${url//@${public_ip}/@127.0.0.1}"
  # Also catch bare host= form if present
  url="${url//host=${public_ip}/host=127.0.0.1}"
  printf '%s' "$url"
}

# app directory -> secrets env var for DATABASE_URL -> optional mode
# uniz-dbadmin uses the owner URL with schema=uniz_dbadmin and must not be baselined:
# the database already holds the other service schemas.
SERVICES=(
  "uniz-auth:AUTH_DATABASE_URL"
  "uniz-user:USER_DATABASE_URL"
  "uniz-academics:ACADEMICS_DATABASE_URL"
  "uniz-outpass:OUTPASS_DATABASE_URL"
  "uniz-notifications:NOTIFICATION_DATABASE_URL"
  "uniz-cron:CRON_DATABASE_URL"
  "uniz-dbadmin:DBADMIN_MIGRATE_DATABASE_URL:no-baseline"
)

rewrite_schema_param() {
  local url="$1"
  local schema="$2"
  if printf '%s' "$url" | grep -q 'schema='; then
    printf '%s' "$url" | sed -E "s/schema=[^&]*/schema=${schema}/"
  elif printf '%s' "$url" | grep -q '?'; then
    printf '%s&schema=%s' "$url" "$schema"
  else
    printf '%s?schema=%s' "$url" "$schema"
  fi
}

list_migrations() {
  local dir
  for dir in prisma/migrations/*/; do
    [ -d "$dir" ] || continue
    basename "$dir"
  done | sort
}

migrate_one() {
  local app="$1"
  local url_var="$2"
  local mode="${3:-}"
  local url="${!url_var:-}"

  if [ ! -f "apps/$app/prisma/schema.prisma" ]; then
    echo "[Prisma] skip $app — no schema"
    return 0
  fi

  if [ ! -d "apps/$app/prisma/migrations" ]; then
    echo "[Prisma] skip $app — no migrations folder"
    return 0
  fi

  if [ -z "$url" ]; then
    echo "[Prisma] skip $app — $url_var not set"
    return 0
  fi

  url="$(rewrite_db_url_localhost "$url")"
  echo "[Prisma] migrate deploy → apps/$app"
  cd "$ROOT/apps/$app"
  export DATABASE_URL="$url"

  local out rc=0
  set +e
  out=$($PRISMA migrate deploy 2>&1)
  rc=$?
  set -e
  echo "$out"

  if [ "$rc" -eq 0 ]; then
    echo "[Prisma] $app OK"
    return 0
  fi

  if [ "$mode" = "no-baseline" ] && echo "$out" | grep -q "P3005"; then
    echo "[Prisma] $app FAILED. Refusing to mark migrations applied without running them." >&2
    return "$rc"
  fi

  if echo "$out" | grep -q "P3005"; then
    echo "[Prisma] $app: existing database without migration history — baselining..."
    local name
    while IFS= read -r name; do
      [ -n "$name" ] || continue
      $PRISMA migrate resolve --applied "$name" || true
    done < <(list_migrations)

    $PRISMA migrate deploy
    echo "[Prisma] $app OK (after baseline)"
    return 0
  fi

  # PostgreSQL rejected the first production attempt of the attendance
  # normalization migration because random() promoted the expression to
  # double precision. The migration is transactional, so roll back that
  # failed attempt and retry the corrected SQL on the next deploy.
  if echo "$out" | grep -q "20261211170000_normalize_attendance_percentages" &&
    (echo "$out" | grep -q "round(double precision, integer)" || echo "$out" | grep -q "P3009"); then
    echo "[Prisma] $app: recovering failed attendance normalization migration..."
    $PRISMA migrate resolve --rolled-back 20261211170000_normalize_attendance_percentages
    $PRISMA migrate deploy
    echo "[Prisma] $app OK (after failed migration recovery)"
    return 0
  fi

  echo "[Prisma] $app FAILED (exit $rc)" >&2
  return "$rc"
}

failed=0
for entry in "${SERVICES[@]}"; do
  IFS=':' read -r app url_var mode <<< "$entry"
  if [ "$app" = "uniz-dbadmin" ] && [ -z "${DBADMIN_MIGRATE_DATABASE_URL:-}" ] && [ -n "${USER_DATABASE_URL:-}" ]; then
    DBADMIN_MIGRATE_DATABASE_URL="$(rewrite_schema_param "$USER_DATABASE_URL" "uniz_dbadmin")"
    export DBADMIN_MIGRATE_DATABASE_URL
  fi
  if ! migrate_one "$app" "$url_var" "${mode:-}"; then
    if [ "$app" = "uniz-dbadmin" ]; then
      echo "[Prisma] WARN: uniz-dbadmin migration failed — continuing so other services can deploy" >&2
    else
      failed=$((failed + 1))
    fi
  fi
  cd "$ROOT"
done

if [ "$failed" -gt 0 ]; then
  echo "[Prisma] $failed service(s) failed migration" >&2
  exit 1
fi

echo "[Prisma] All service databases are in sync"
