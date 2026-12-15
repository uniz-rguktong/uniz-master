#!/bin/bash
# --- UniZ Universal Deployment (VPS Cloud V5) ---
# CI/CD Context: ${DEPLOY_CONTEXT:-"LOCAL"}

# 1. Push code to GitHub
echo "[Push] Pushing code to GitHub..."
MSG=${1:-"chore: deployment update $(date +'%Y-%m-%d %H:%M:%S')"}

# Only try to commit/push if we are NOT on the VPS and NOT in CI/CD.
# The VPS has either the encrypted vault or the plaintext fallback.
if [ ! -f "${UNIZ_PLAIN_VAULT:-/root/uniz-secrets.env}" ] \
  && [ ! -f "${UNIZ_SOPS_VAULT:-/root/uniz-secrets.env.sops}" ] \
  && [ "$DEPLOY_CONTEXT" != "GITHUB_ACTIONS" ]; then
  git add .
  git commit -m "$MSG" || echo "No changes to commit"
  git push origin main
fi

# shellcheck source=deploy-common.sh
source "$(dirname "$0")/deploy-common.sh"

# Encrypted vault wins when the file and the sops binary both exist.
# /root/uniz-secrets.env is the fallback otherwise.
# CLOUDFLARE_TUNNEL_TOKEN is intentionally empty — never invent a value.
UNIZ_SOPS_VAULT="${UNIZ_SOPS_VAULT:-/root/uniz-secrets.env.sops}"
UNIZ_PLAIN_VAULT="${UNIZ_PLAIN_VAULT:-/root/uniz-secrets.env}"
UNIZ_VAULT_TEMP=""
UNIZ_VAULT_RESOLVED=""

cleanup_uniz_vault_temp() {
  if [ -n "${UNIZ_VAULT_TEMP:-}" ] && [ -f "$UNIZ_VAULT_TEMP" ]; then
    shred -u "$UNIZ_VAULT_TEMP" 2>/dev/null || rm -f "$UNIZ_VAULT_TEMP"
    UNIZ_VAULT_TEMP=""
  fi
}
trap cleanup_uniz_vault_temp EXIT

# Sets UNIZ_VAULT_RESOLVED. Decrypts SOPS into a mode-600 temp file in this shell
# (do not call this inside a command substitution — the temp path would be lost).
resolve_uniz_vault_file() {
  UNIZ_VAULT_RESOLVED=""
  if [ -f "$UNIZ_SOPS_VAULT" ] && command -v sops >/dev/null 2>&1; then
    cleanup_uniz_vault_temp
    UNIZ_VAULT_TEMP="$(mktemp)"
    chmod 600 "$UNIZ_VAULT_TEMP"
    if SOPS_AGE_KEY_FILE=/root/age/uniz-vault.key \
      sops --input-type dotenv --output-type dotenv -d "$UNIZ_SOPS_VAULT" >"$UNIZ_VAULT_TEMP"; then
      echo "[Vault] Decrypted SOPS vault"
      UNIZ_VAULT_RESOLVED="$UNIZ_VAULT_TEMP"
      return 0
    fi
    echo "[Vault] ERROR: sops decrypt failed" >&2
    cleanup_uniz_vault_temp
    return 1
  elif [ -f "$UNIZ_SOPS_VAULT" ]; then
    echo "[Vault] sops binary missing; using plaintext vault" >&2
  fi
  if [ -f "$UNIZ_PLAIN_VAULT" ]; then
    UNIZ_VAULT_RESOLVED="$UNIZ_PLAIN_VAULT"
    return 0
  fi
  return 1
}

# Latest local-<timestamp> tag for an image repo (docker first, then k3s ctr).
latest_local_image_tag() {
  local IMG="$1"
  local TAG=""
  mapfile -t tags < <(docker images --format "{{.Tag}}" "$IMG" 2>/dev/null | grep '^local-' | sort -t- -k2 -n || true)
  if [ "${#tags[@]}" -gt 0 ]; then
    echo "${tags[$((${#tags[@]} - 1))]}"
    return 0
  fi
  TAG=$(k3s ctr -n k8s.io images ls -q 2>/dev/null | grep "docker.io/library/$IMG:local-" | sort -V | tail -n 1 | cut -d: -f2)
  if [[ -n "$TAG" && "$TAG" =~ ^local-([0-9]+|[0-9a-f]{7,12})$ ]]; then
    echo "$TAG"
    return 0
  fi
  return 1
}

# Import a Docker-built image into k3s containerd (required for local tags).
import_image_to_k3s() {
  local IMG="$1"
  local TAG="$2"
  if ! docker image inspect "$IMG:$TAG" &>/dev/null; then
    echo "[Warn] Docker image $IMG:$TAG not found — skip import"
    return 1
  fi
  if k3s ctr -n k8s.io images ls -q 2>/dev/null | grep -q "docker.io/library/$IMG:$TAG"; then
    return 0
  fi
  echo "[Docker] Importing $IMG:$TAG into k3s..."
  docker save "$IMG:$TAG" | k3s ctr -n k8s.io images import -
}

# Remove stale uniz-*:local-<timestamp> Docker tags after deploy (keep latest 2 per repo + in-use).
prune_old_local_images() {
  echo "[Cleanup] Pruning old local-* Docker images..."
  local repos
  repos=$(docker images --format "{{.Repository}}" | grep -E '^uniz-' | sort -u || true)
  [ -z "$repos" ] && return 0

  for repo in $repos; do
    mapfile -t tags < <(docker images --format "{{.Tag}}" "$repo" | grep '^local-' | sort -t- -k2 -n || true)
    local count=${#tags[@]}
    [ "$count" -le 2 ] && continue
    local i
    for ((i=0; i<count-2; i++)); do
      docker rmi "$repo:${tags[$i]}" 2>/dev/null || true
    done
  done

  docker image prune -f >/dev/null 2>&1 || true
  docker builder prune -f --keep-storage 8GB >/dev/null 2>&1 || docker builder prune -f >/dev/null 2>&1 || true
  echo "[Cleanup] Docker prune complete."
}

# Prune stale images from k3s/containerd (main disk consumer on VPS).
prune_k3s_images() {
  if ! command -v k3s >/dev/null 2>&1; then
    return 0
  fi
  echo "[Cleanup] Pruning unused k3s/containerd images..."
  export CRICTL_TIMEOUT="${CRICTL_TIMEOUT:-10m}"
  k3s crictl rmi --prune 2>/dev/null || true
  k3s ctr -n k8s.io images prune --all 2>/dev/null || true
  echo "[Cleanup] k3s prune complete."
}

# Wait for key deployments and verify production health (fail CI if broken).
verify_deployment() {
  echo "[Verify] Waiting for rollouts..."
  local deps=()
  if [ "${#VERIFY_DEPLOYMENTS[@]}" -gt 0 ]; then
    local dep
    for dep in "${VERIFY_DEPLOYMENTS[@]}"; do
      [[ "$dep" == *"job"* ]] && continue
      kubectl get deployment "$dep" &>/dev/null || continue
      deps+=("$dep")
    done
    # Multi-service deploy on a small VPS: gate only the critical path.
    if [ "${#deps[@]}" -gt 3 ]; then
      local critical=(uniz-gateway-api uniz-auth-service uniz-user-service)
      local filtered=() d c
      for c in "${critical[@]}"; do
        for d in "${deps[@]}"; do
          [ "$d" = "$c" ] && filtered+=("$d") && break
        done
      done
      deps=("${filtered[@]}")
      echo "[Verify] Full deploy — checking critical rollouts only: ${deps[*]}"
    else
      echo "[Verify] Checking rollouts for updated workloads: ${deps[*]}"
    fi
  else
    deps=(
      uniz-gateway-api
      uniz-auth-service
      uniz-user-service
    )
  fi
  local rollout_timeout="${ROLLOUT_TIMEOUT:-300s}"
  local dep
  for dep in "${deps[@]}"; do
    if kubectl rollout status "deployment/$dep" --timeout="$rollout_timeout"; then
      continue
    fi
    # Single-node VPS: HPA may want more replicas than the node can schedule.
    local ready available desired
    ready=$(kubectl get deployment "$dep" -o jsonpath='{.status.readyReplicas}' 2>/dev/null || echo 0)
    available=$(kubectl get deployment "$dep" -o jsonpath='{.status.availableReplicas}' 2>/dev/null || echo 0)
    desired=$(kubectl get deployment "$dep" -o jsonpath='{.spec.replicas}' 2>/dev/null || echo 0)
    if [ "${ready:-0}" -ge 1 ] && [ "${available:-0}" -ge 1 ]; then
      if [ "${desired:-0}" -gt "${ready:-0}" ]; then
        echo "[Verify] WARN: $dep desired=${desired} ready=${ready} — HPA/node capacity capped on single VPS; accepting ≥1 ready."
      else
        echo "[Verify] Rollout incomplete for $dep but ${ready} ready — accepting on constrained VPS."
      fi
      kubectl get pods 2>/dev/null | grep "$dep" || true
      continue
    fi
    echo "[Verify] Rollout timeout for $dep"
    kubectl get pods 2>/dev/null | grep "$dep" || true
    return 1
  done

  echo "[Verify] Checking API health..."
  local skip_cluster_health=false
  if [ "${#VERIFY_DEPLOYMENTS[@]}" -gt 0 ]; then
    skip_cluster_health=true
    local dep
    for dep in "${VERIFY_DEPLOYMENTS[@]}"; do
      case "$dep" in
        uniz-landing|uniz-portal) ;;
        *) skip_cluster_health=false; break ;;
      esac
    done
  fi
  if [ "$skip_cluster_health" = true ]; then
    echo "[Verify] Skipping API health — only frontend workloads updated (${VERIFY_DEPLOYMENTS[*]})"
    return 0
  fi

  local attempt code body
  for attempt in 1 2 3 4 5; do
    # -k: host nginx LE cert for api.* may be expired; verify app health not TLS here
    code=$(curl -sk -o /tmp/uniz-health.json -w "%{http_code}" --max-time 15 \
      https://api-uniz.rguktong.in/api/v1/system/health 2>/dev/null || true)
    code=${code:-000}
    if [ "$code" = "308" ] || [ "$code" = "301" ] || [ "$code" = "302" ]; then
      echo "[Verify] Health got HTTP $code (redirect) — missing api-uniz nginx vhost? run ensure-nginx-api-uniz.sh"
    elif [ "$code" = "200" ] || [ "$code" = "503" ]; then
      body=$(cat /tmp/uniz-health.json 2>/dev/null || echo "")
      if echo "$body" | grep -q '"status":"ok"'; then
        echo "[Verify] Health OK (HTTP $code, status ok)"
        return 0
      fi
      if echo "$body" | grep -q '"status":"degraded"'; then
        echo "[Verify] Health degraded but reachable — checking critical services..."
        if echo "$body" | grep -qE '"auth".*"healthy"|"name": "auth".*"healthy"'; then
          echo "[Verify] Core API reachable (HTTP $code, degraded — non-critical services down)"
          return 0
        fi
      fi
    fi
    echo "[Verify] Health attempt $attempt/5: HTTP $code — retry in 20s..."
    sleep 20
  done

  echo "[Verify] Production health check failed after 5 attempts (last HTTP $code)"
  cat /tmp/uniz-health.json 2>/dev/null || true
  return 1
}

ensure_ghcr_pull_secret() {
  if [ -z "${GHCR_PULL_TOKEN:-}" ]; then
    echo "[GHCR] No GHCR_PULL_TOKEN — assuming public packages or pre-configured pull secret."
    return 0
  fi
  local user="${GHCR_USERNAME:-uniz-rguktong}"
  echo "[GHCR] Syncing image pull secret ghcr-pull..."
  kubectl create secret docker-registry ghcr-pull \
    --docker-server=ghcr.io \
    --docker-username="$user" \
    --docker-password="$GHCR_PULL_TOKEN" \
    --dry-run=client -o yaml | kubectl apply -f -
}

apply_ghcr_image_to_workload() {
  local DEP="$1"
  local CON="$2"
  local FULL_IMAGE="$3"
  local pull_patch='{"spec":{"template":{"spec":{"imagePullSecrets":[{"name":"ghcr-pull"}]}}}}'

  if [[ "$DEP" == *"job"* ]]; then
    kubectl set image "cronjob/$DEP" "$CON=$FULL_IMAGE"
    kubectl patch "cronjob/$DEP" --type=merge -p "$pull_patch" 2>/dev/null || true
  else
    kubectl set image "deployment/$DEP" "$CON=$FULL_IMAGE"
    kubectl patch "deployment/$DEP" --type=merge -p \
      '{"spec":{"template":{"spec":{"containers":[{"name":"'"$CON"'","imagePullPolicy":"Always"}]}}}}' \
      2>/dev/null || true
    if kubectl get secret ghcr-pull &>/dev/null; then
      kubectl patch "deployment/$DEP" --type=merge -p "$pull_patch" 2>/dev/null || true
    fi
  fi
}

rollback_ghcr_images() {
  local prev_sha="$1"
  local short_tag="${prev_sha:0:7}"
  echo "[Rollback] Reverting updated workloads to ${short_tag}..."
  local s DIR IMG DEP CON FULL
  for s in "${ROLLBACK_TARGETS[@]}"; do
    IFS=':' read -r DIR IMG DEP CON <<< "$s"
    FULL=$(ghcr_image_ref "$IMG" "$short_tag")
    apply_ghcr_image_to_workload "$DEP" "$CON" "$FULL"
  done
  verify_deployment || true
}

# Fingerprint Secret data only. Never print values. Stable across key order.
uniz_secrets_data_hash() {
  kubectl get secret uniz-secrets -n "${NAMESPACE:-default}" \
    -o go-template='{{range $k, $v := .data}}{{printf "%s=%s\n" $k $v}}{{end}}' 2>/dev/null \
    | sort \
    | sha256sum \
    | awk '{print $1}' || true
}

# envsubst writes raw vault DATABASE_URLs (127.0.0.1 / localhost) into the
# rendered secret manifest. Pods cannot dial loopback. Rewrite those DB hosts
# before kubectl apply. The manifest stays in a mode-600 temp file.
rewrite_rendered_secret_db_hosts() {
  local path="$1"
  local pod_host="${POD_PG_HOST:-10.42.0.1}"
  [ -f "$path" ] || return 0
  POD_PG_HOST="$pod_host" python3 - "$path" <<'PY' || echo "[Infra] WARN: could not rewrite rendered DB hosts"
import os, re, sys
from pathlib import Path
path = Path(sys.argv[1])
pod = os.environ["POD_PG_HOST"]
pat = re.compile(r"(@|//)(?:127\.0\.0\.1|localhost)(?::\d+)?")
rewritten = 0
out = []
text = path.read_text()
for line in text.splitlines(keepends=True):
    nl = "\n" if line.endswith("\n") else ""
    body = line[:-1] if nl else line
    m = re.match(r"^(\s*)([A-Za-z_][A-Za-z0-9_]*)(:)(.*)$", body)
    if not m:
        out.append(line)
        continue
    key, rest = m.group(2), m.group(4)
    if key.endswith("DATABASE_URL") or key == "DB_HOST":
        new_rest = pat.sub(lambda mm, host=pod: f"{mm.group(1)}{host}:5432", rest)
        if key == "DB_HOST":
            bare = new_rest.strip().strip("'\"")
            if bare in {"127.0.0.1", "localhost"}:
                quote = '"' if '"' in new_rest else ""
                new_rest = f" {quote}{pod}{quote}"
        if new_rest != rest:
            rewritten += 1
            rest = new_rest
    out.append(f"{m.group(1)}{key}:{rest}{nl}")
path.write_text("".join(out))
print(f"[Infra] Rewrote loopback DB hosts in {rewritten} rendered secret keys")
PY
}

# sync-k8s-secret-from-vault.sh rewrites 127.0.0.1 and the public IP, not the
# hostname "localhost". After it is the last writer, strip any DB host it left
# on loopback. Do not print secret values; the patched manifest stays in a 0600 temp file.
strip_loopback_db_hosts_in_secret() {
  local ns="${NAMESPACE:-default}"
  local pod_host="${POD_PG_HOST:-10.42.0.1}"
  local raw patched rc
  raw="$(mktemp)"
  patched="$(mktemp)"
  chmod 600 "$raw" "$patched"
  rc=0
  if ! kubectl get secret uniz-secrets -n "$ns" -o json >"$raw" 2>/dev/null; then
    rm -f "$raw" "$patched"
    return 0
  fi
  POD_PG_HOST="$pod_host" python3 - "$raw" "$patched" <<'PY' || rc=$?
import json, os, re, base64, sys
from pathlib import Path
pod = os.environ["POD_PG_HOST"]
src, dst = Path(sys.argv[1]), Path(sys.argv[2])
doc = json.loads(src.read_text() or "{}")
data = doc.get("data") or {}
changed = False
pat = re.compile(r"(@|//)(?:127\.0\.0\.1|localhost)(?::\d+)?")

def rewrite(val, key):
    new = pat.sub(lambda m, host=pod: f"{m.group(1)}{host}:5432", val)
    if key == "DB_HOST" and val.strip().strip("'\"") in {"127.0.0.1", "localhost"}:
        new = pod
    return new

for key, b64 in list(data.items()):
    if not (str(key).endswith("DATABASE_URL") or key == "DB_HOST"):
        continue
    try:
        val = base64.b64decode(b64).decode()
    except Exception:
        continue
    new = rewrite(val, key)
    if new != val:
        data[key] = base64.b64encode(new.encode()).decode()
        changed = True
if not changed:
    sys.exit(0)
meta = doc.setdefault("metadata", {})
for field in ("resourceVersion", "uid", "creationTimestamp", "managedFields", "generation"):
    meta.pop(field, None)
doc["data"] = data
dst.write_text(json.dumps(doc))
PY
  if [ "$rc" -eq 0 ] && [ -s "$patched" ]; then
    echo "[Vault] Stripping loopback DB hosts from uniz-secrets"
    kubectl apply -f "$patched" >/dev/null || true
  fi
  rm -f "$raw" "$patched"
}

# Deployments that read Postgres from uniz-secrets. cron is included when the
# Deployment object still exists (it may be scaled to 0).
# uniz-adminer is included so its rollout is waited on with these.
UNIZ_DB_DEPLOYMENTS=(
  uniz-auth-service
  uniz-user-service
  uniz-academics-service
  uniz-notification-service
  uniz-outpass-service
  uniz-gateway-api
  uniz-cron-service
  uniz-dbadmin-service
  uniz-adminer
)

# Redact userinfo in any accidental database URL. Never print env or Secret data.
scrub_deploy_output() {
  sed -E 's#postgres(ql)?://[^@]*@#postgresql://***@#g'
}

# Role-job logs can echo an ALTER ROLE password or a connection string.
# shellcheck source=scrub-dbadmin-job-log.sh
source "$(dirname "$0")/scrub-dbadmin-job-log.sh"

# One job name per deploy. Wait for it, print a redacted result, and never fail the deploy.
run_dbadmin_role_job() {
  local job old complete failed
  if ! kubectl get cronjob uniz-dbadmin-role >/dev/null 2>&1; then
    echo "[dbadmin] WARN: cronjob uniz-dbadmin-role is not installed yet"
    return 0
  fi

  while IFS= read -r old; do
    [ -n "$old" ] || continue
    kubectl delete "job/${old}" --wait=false >/dev/null 2>&1 || true
    echo "[dbadmin] Removed finished role job ${old}"
  done < <(kubectl get jobs -o go-template='{{range .items}}{{.metadata.name}} {{range .metadata.ownerReferences}}{{.kind}}/{{.name}} {{end}}{{range .status.conditions}}{{.type}}={{.status}} {{end}}{{"\n"}}{{end}}' 2>/dev/null \
    | awk '($0 ~ /Complete=True/ || $0 ~ /Failed=True/) && ($1 ~ /^uniz-dbadmin-role-manual-[0-9]+(-[0-9]+)?$/ || $1 ~ /^uniz-dbadmin-role-[0-9]+$/ || $0 ~ /CronJob\/uniz-dbadmin-role/) { print $1 }')

  # CronJob pods are named uniz-dbadmin-role-<time>-<suffix>. Deleting a
  # finished job usually removes them; delete any that are still listed.
  while IFS= read -r old; do
    [ -n "$old" ] || continue
    kubectl delete "pod/${old}" --wait=false >/dev/null 2>&1 || true
    echo "[dbadmin] Removed finished role pod ${old}"
  done < <(kubectl get pods -o go-template='{{range .items}}{{.metadata.name}} {{.status.phase}}{{"\n"}}{{end}}' 2>/dev/null \
    | awk '$1 ~ /^uniz-dbadmin-role-/ && ($2 == "Succeeded" || $2 == "Failed") { print $1 }')

  job="uniz-dbadmin-role-manual-$(date +%s)-$$"
  echo "[dbadmin] Starting role job ${job}"
  if ! kubectl create job --from=cronjob/uniz-dbadmin-role "$job"; then
    echo "[dbadmin] WARN: could not start ${job}"
    return 0
  fi

  # ALTER ROLE runs inside the job even when uniz_dbadmin already exists.
  echo "[dbadmin] Waiting up to 180s for ${job}"
  kubectl wait --for=condition=complete "job/${job}" --timeout=180s || true

  complete=$(kubectl get job "$job" -o jsonpath='{.status.conditions[?(@.type=="Complete")].status}' 2>/dev/null || true)
  failed=$(kubectl get job "$job" -o jsonpath='{.status.conditions[?(@.type=="Failed")].status}' 2>/dev/null || true)
  if [ "$complete" = "True" ]; then
    echo "[dbadmin] role job complete"
  else
    echo "[dbadmin] WARN: role job failed"
    if [ "$failed" = "True" ]; then
      echo "[dbadmin] WARN: job ${job} reported Failed"
    fi
  fi

  echo "[dbadmin] role job log (last 20 lines, redacted)"
  kubectl logs "job/${job}" --tail=20 2>&1 | scrub_dbadmin_job_log || true
  return 0
}

# Hash is taken after the vault re-sync. Pods keep env from the template they
# started with, so compare that hash to uniz.rguktong.in/secrets-hash and patch
# when it is missing or different. The patch itself rolls the Deployment.
roll_db_deployments_for_secret() {
  local hash dep current
  hash="$(uniz_secrets_data_hash)"
  if [ -z "$hash" ]; then
    echo "[Vault] uniz-secrets hash unavailable — skipping annotation rollout"
    return 0
  fi
  echo "[Vault] Aligning DB deployments to uniz-secrets hash ${hash:0:12}"
  for dep in "${UNIZ_DB_DEPLOYMENTS[@]}"; do
    if ! kubectl get deployment "$dep" >/dev/null 2>&1; then
      echo "[Vault] $dep absent — skip"
      continue
    fi
    current=$(kubectl get deployment "$dep" -o go-template='{{if .spec.template.metadata.annotations}}{{index .spec.template.metadata.annotations "uniz.rguktong.in/secrets-hash"}}{{end}}' 2>/dev/null | tr -d '[:space:]' || true)
    if [ "$current" = "$hash" ]; then
      echo "[Vault] $dep secrets-hash matches"
      continue
    fi
    echo "[Vault] $dep secrets-hash missing or stale — patching annotation"
    kubectl patch deployment "$dep" --type=merge \
      -p "{\"spec\":{\"template\":{\"metadata\":{\"annotations\":{\"uniz.rguktong.in/secrets-hash\":\"${hash}\"}}}}}" \
      || true
  done
}

verify_db_secret_rollouts() {
  local dep timeout="${ROLLOUT_TIMEOUT:-300s}" failed=0
  echo "[Verify] Waiting for DB-reading rollouts..."
  for dep in "${UNIZ_DB_DEPLOYMENTS[@]}"; do
    if ! kubectl get deployment "$dep" >/dev/null 2>&1; then
      echo "[Verify] $dep absent — skip"
      continue
    fi
    if kubectl rollout status "deployment/$dep" --timeout="$timeout"; then
      echo "[Verify] $dep rolled out"
    else
      echo "[Verify] rollout failed for $dep"
      failed=1
    fi
  done
  return "$failed"
}

# Connectivity evidence after rollouts. Stdout is scrubbed; do not print URLs or env.
diag_db_connectivity() {
  local dep hp host port hba found pod_lines log_lines listen hba_lines
  echo "[diag] DB connectivity"
  echo "[diag] pods"
  pod_lines=$(kubectl get pods -o wide 2>&1 \
    | grep -E 'NAME|uniz-auth-service|uniz-user-service|uniz-academics-service|uniz-notification-service|uniz-outpass-service|uniz-gateway-api|uniz-cron-service' \
    || true)
  printf '%s\n' "$pod_lines" | scrub_deploy_output || true

  for dep in uniz-auth-service uniz-user-service; do
    echo "[diag] logs $dep (last 40 lines, filtered)"
    log_lines=$(kubectl logs "deploy/$dep" --tail=40 2>&1 \
      | grep -iE 'prisma|database|ECONNREFUSED|P1001|P1000|P1010|error' || true)
    if [ -n "$log_lines" ]; then
      printf '%s\n' "$log_lines" | scrub_deploy_output || true
    else
      echo "[diag] no matching log lines for $dep"
    fi
  done

  echo "[diag] AUTH_DATABASE_URL host"
  hp=$(
    kubectl get secret uniz-secrets -n "${NAMESPACE:-default}" \
      -o go-template='{{index .data "AUTH_DATABASE_URL"}}' 2>/dev/null \
      | base64 -d 2>/dev/null \
      | python3 -c '
import sys
from urllib.parse import urlparse
raw = sys.stdin.read().strip()
if not raw:
    sys.exit(0)
u = urlparse(raw)
if not u.hostname:
    sys.exit(0)
print(f"{u.hostname}:{u.port or 5432}")
' || true
  )
  hp=$(printf '%s' "$hp" | tr -d '[:space:]' | scrub_deploy_output)
  echo "[diag] AUTH_DATABASE_URL ${hp:-unknown}"

  host="${hp%%:*}"
  port="${hp##*:}"
  if [[ "$host" =~ ^[A-Za-z0-9._-]+$ ]] && [[ "$port" =~ ^[0-9]+$ ]]; then
    echo "[diag] tcp probe ${host}:${port} from uniz-auth-service"
    kubectl exec deploy/uniz-auth-service -- node -e \
      "require('net').connect(${port}, '${host}').on('connect',()=>{console.log('tcp ok');process.exit(0)}).on('error',e=>{console.log('tcp fail',e.code);process.exit(0)})" \
      2>&1 | scrub_deploy_output || true
  else
    echo "[diag] tcp probe skipped — host:port unavailable"
  fi

  echo "[diag] listeners :5432"
  listen=$(ss -ltnp 2>/dev/null | grep 5432 | sed -E 's/users:.*//' || true)
  if [ -n "$listen" ]; then
    printf '%s\n' "$listen" | scrub_deploy_output || true
  else
    echo "[diag] ss unavailable or nothing listening on 5432"
  fi

  echo "[diag] pg_hba"
  found=0
  for hba in /etc/postgresql/*/main/pg_hba.conf /var/lib/pgsql/*/data/pg_hba.conf /var/lib/postgresql/data/pg_hba.conf; do
    if [ -r "$hba" ]; then
      found=1
      echo "[diag] $hba"
      hba_lines=$(grep -vE '^[[:space:]]*#' "$hba" | grep -E '10\.42|0\.0\.0\.0' || true)
      if [ -n "$hba_lines" ]; then
        printf '%s\n' "$hba_lines" | scrub_deploy_output || true
      else
        echo "[diag] no non-comment 10.42 or 0.0.0.0 line in $hba"
      fi
    fi
  done
  if [ "$found" -eq 0 ]; then
    echo "[diag] pg_hba not readable — skipped"
  fi
  return 0
}

# 16. Deploy Logic
deploy_logic() {
  set -e
  echo "[CI/CD] Deployment Verified at $(date)"
  export DOCKER_BUILDKIT=1

  CURRENT_BRANCH=$(git rev-parse --abbrev-ref HEAD)
  echo "[Git] Branch: $CURRENT_BRANCH | Commit: $(git log -1 --format='%h - %s')"

  USE_GHCR="${USE_GHCR:-false}"
  if [ "$DEPLOY_CONTEXT" = "GITHUB_ACTIONS" ]; then
    USE_GHCR="${USE_GHCR:-true}"
  fi
  IMAGE_REGISTRY="${IMAGE_REGISTRY:-ghcr.io/uniz-rguktong}"

  STATE_FILE="/root/.uniz_last_deploy_sha"
  PREV_SHA=""
  if [ -f "$STATE_FILE" ]; then
    PREV_SHA=$(cat "$STATE_FILE")
  fi

  deploy_detect_changes "$@"

  ALL_SERVICES=("${UNIZ_SERVICES[@]}")
  K_BASE="infra/kubernetes/base/core"
  K_APPLY_PATH="$K_BASE"
  [ ! -d "$K_BASE" ] && K_BASE="infra/kubernetes/base"

  MANIFEST_PATH="${UNIZ_IMAGE_MANIFEST:-/root/.uniz_k8s_image_tags.json}"
  K_OVERLAY="${UNIZ_K8S_OVERLAY:-infra/kubernetes/overlays/production}"
  if [ "$USE_GHCR" == "true" ] || [ -f "$MANIFEST_PATH" ]; then
    bash "$(dirname "$0")/generate-production-kustomize.sh" \
      "$MANIFEST_PATH" "${DEPLOY_SHA:-}" || true
    if [ -f "$K_OVERLAY/kustomization.yaml" ]; then
      K_APPLY_PATH="$K_OVERLAY"
      echo "[Infra] Using overlay $K_OVERLAY (GHCR images from manifest)"
    fi
  fi

  ROLLBACK_TARGETS=()
  VERIFY_DEPLOYMENTS=()

  VAULT_FILE=""
  if ! resolve_uniz_vault_file; then
    echo "[Vault] ERROR: no usable secrets vault" >&2
    exit 1
  fi
  VAULT_FILE="$UNIZ_VAULT_RESOLVED"
  # Password generation writes the plaintext vault. Skip it when SOPS is the
  # source so a shredded temp file is not the only copy of a new password.
  if [ "$VAULT_FILE" = "$UNIZ_PLAIN_VAULT" ] && [ -f "scripts/deploy/ensure-dbadmin-password.sh" ]; then
    dbadmin_pw_status="$(bash scripts/deploy/ensure-dbadmin-password.sh "$UNIZ_PLAIN_VAULT")"
    printf '%s\n' "$dbadmin_pw_status"
    if [ "$dbadmin_pw_status" = "generated DBADMIN_DB_PASSWORD (new)" ]; then
      export DBADMIN_PASSWORD_JUST_SET=1
    fi
  fi

  echo "[Vault] Loading sanitized secrets..."
  while IFS= read -r line || [ -n "$line" ]; do
    [[ "$line" =~ ^#.*$ ]] && continue
    [[ -z "$line" ]] && continue
    [[ "$line" != *"="* ]] && continue
    eval "export $line"
  done < "$VAULT_FILE"

  # Unescape %q vault values + rewrite PG host for pods (cni0), then apply Secret.
  # sync-k8s-secret-from-vault.sh decrypts SOPS itself when that file exists.
  if [ -f "scripts/deploy/sync-k8s-secret-from-vault.sh" ]; then
    echo "[Vault] Syncing Kubernetes uniz-secrets (pod Postgres host)..."
    bash scripts/deploy/sync-k8s-secret-from-vault.sh "$UNIZ_PLAIN_VAULT" || true
  fi

  # Sync Prisma schemas before rolling out services (idempotent on every deploy).
  if [ -f "scripts/deploy/prisma-migrate-deploy-all.sh" ]; then
    echo "[Prisma] Applying database migrations..."
    bash scripts/deploy/prisma-migrate-deploy-all.sh
  fi

  # Render the Secret outside the git work tree, apply it, then delete it.
  if [ -f "infra/kubernetes/base/shared/secrets.yaml" ]; then
    shred -u "infra/kubernetes/base/shared/secrets.yaml" 2>/dev/null \
      || rm -f "infra/kubernetes/base/shared/secrets.yaml"
  fi
  if [ -f "infra/kubernetes/base/shared/secrets.yaml.template" ]; then
    echo "[Infra] Rendering secrets manifest to a temporary file..."
    secrets_manifest="$(mktemp)"
    chmod 600 "$secrets_manifest"
    if ! envsubst < infra/kubernetes/base/shared/secrets.yaml.template > "$secrets_manifest"; then
      shred -u "$secrets_manifest" 2>/dev/null || rm -f "$secrets_manifest"
      echo "[Infra] ERROR: envsubst failed for secrets manifest" >&2
      exit 1
    fi
    rewrite_rendered_secret_db_hosts "$secrets_manifest"
    kubectl apply -f "$secrets_manifest" || true
    shred -u "$secrets_manifest" 2>/dev/null || rm -f "$secrets_manifest"
  fi

  # Apply Infrastructure
  echo "[Infra] Applying shared components..."
  # Stale ingress-nginx admission webhook blocks Ingress updates after controller removal
  kubectl delete validatingwebhookconfiguration ingress-nginx-admission 2>/dev/null || true
  kubectl apply -k infra/kubernetes/base/shared/ || true

  # The rendered template above replaces uniz-secrets with a subset of vault
  # keys. shared/ does not include secrets.yaml. Re-run the vault sync so it
  # is the last writer: full key set, %q unescape, cni0 host. The earlier sync
  # stays so host-side Prisma migrations still use loopback.
  if [ -n "${VAULT_FILE:-}" ] && [ -f "scripts/deploy/sync-k8s-secret-from-vault.sh" ]; then
    echo "[Vault] Re-syncing Kubernetes uniz-secrets after shared apply (pod Postgres host)..."
    bash scripts/deploy/sync-k8s-secret-from-vault.sh "$UNIZ_PLAIN_VAULT" || true
    strip_loopback_db_hosts_in_secret || true
  fi

  if [ -n "${CLOUDFLARE_API_TOKEN:-}" ]; then
    echo "[Infra] Syncing Cloudflare DNS token for cert-manager..."
    kubectl create secret generic cloudflare-api-token -n cert-manager \
      --from-literal=api-token="$CLOUDFLARE_API_TOKEN" \
      --dry-run=client -o yaml | kubectl apply -f -
    echo "[Infra] Ensuring Cloudflare www.* DNS records..."
    bash "$(dirname "$0")/ensure-cloudflare-www-dns.sh" || true
    echo "[Infra] Configuring Cloudflare free CDN for portal/landing..."
    bash "$(dirname "$0")/configure-cloudflare-portal-cdn.sh" || true
  fi

  echo "[Infra] Syncing host nginx TLS + www redirects + api-uniz vhost..."
  bash "$(dirname "$0")/sync-nginx-k8s-tls.sh" 2>/dev/null || true
  bash "$(dirname "$0")/install-nginx-www-redirects.sh" 2>/dev/null || true
  bash "$(dirname "$0")/ensure-nginx-api-uniz.sh" 2>/dev/null || true
  bash "$(dirname "$0")/ensure-nginx-dbadmin.sh" 2>/dev/null || true
  bash "$(dirname "$0")/install-nginx-k8s-tls-cron.sh" 2>/dev/null || true
  
  echo "[Infra] Applying branch components ($K_APPLY_PATH)..."
  kubectl apply -k "$K_APPLY_PATH" || true

  # Cloudflare terminates dbadmin TLS. Drop a leftover cert-manager Certificate
  # so it stops reporting uniz-adminer-tls as not ready.
  kubectl delete certificate uniz-adminer-tls --ignore-not-found >/dev/null 2>&1 || true

  run_dbadmin_role_job
  if [ "${DBADMIN_PASSWORD_JUST_SET:-}" = "1" ]; then
    echo "[dbadmin] Restarting the editor and Adminer so they load the vault password"
    kubectl rollout restart deployment/uniz-dbadmin-service >/dev/null 2>&1 || true
    kubectl rollout restart deployment/uniz-adminer >/dev/null 2>&1 || true
  fi
  bash "$(dirname "$0")/ensure-nginx-dbadmin.sh" 2>/dev/null || true

  if [ "$USE_GHCR" == "true" ] || [ -f "$MANIFEST_PATH" ]; then
    echo "[GHCR] Ensuring image tags after kubectl apply..."
    ensure_ghcr_pull_secret
    bash "$(dirname "$0")/restore-ghcr-images-from-manifest.sh" "$MANIFEST_PATH"
    bash "$(dirname "$0")/reconcile-hpa-images.sh" "$MANIFEST_PATH"
  fi

  if [ "$USE_GHCR" == "true" ]; then
    echo "[GHCR] Pull-only deploy — images built in GitHub Actions."
  fi

  # Build & Deploy Loop
  REBUILT_COUNT=0
  declare -A BUILT_IMAGES

  for s in "${ALL_SERVICES[@]}"; do
    IFS=':' read -r DIR IMG DEP CON <<< "$s"
    SHOULD_BUILD=false

    if service_should_build "$DIR" "$IMG"; then
      SHOULD_BUILD=true
    fi

    TAG=""
    FULL_IMAGE=""

    if [ "$SHOULD_BUILD" == "true" ]; then
      if [ "$USE_GHCR" == "true" ]; then
        if [ -z "${BUILT_IMAGES[$IMG]}" ]; then
          TAG="${DEPLOY_SHA:0:7}"
          if ! ghcr_image_exists "$IMG" "$TAG"; then
            echo "[Skip] GHCR image $IMG:$TAG not in registry — leaving $DEP on current image (build may have been skipped in CI)."
            continue
          fi
          BUILT_IMAGES[$IMG]=$TAG
          ((REBUILT_COUNT++)) || true
          ROLLBACK_TARGETS+=("$s")
        else
          TAG=${BUILT_IMAGES[$IMG]}
        fi
        FULL_IMAGE=$(ghcr_image_ref "$IMG" "$TAG")
      elif [ -z "${BUILT_IMAGES[$IMG]}" ]; then
        resolve_build_paths "$DIR"

        if [ ! -d "$BUILD_CONTEXT" ]; then
          echo "[Skip] Directory $BUILD_CONTEXT not found in branch $CURRENT_BRANCH"
          continue
        fi
        if [ ! -f "$DOCKERFILE" ]; then
          echo "[Skip] Dockerfile not found at $DOCKERFILE. Skipping build."
          continue
        fi

        if [ -n "${DEPLOY_SHA:-}" ]; then
          TAG="local-${DEPLOY_SHA:0:12}"
        else
          TAG="local-$(date +%s)"
        fi
        echo "[Build] Rebuilding $IMG:$TAG (context=$BUILD_CONTEXT, dockerfile=$DOCKERFILE)..."

        service_build_args "$DIR"

        CACHE_ARGS=""
        if [ -d "/tmp/.buildx-cache" ]; then
          CACHE_ARGS="--cache-from type=local,src=/tmp/.buildx-cache"
        fi
        mkdir -p /tmp/.buildx-cache 2>/dev/null || true

        if docker build --platform linux/amd64 \
          ${CACHE_ARGS} \
          --cache-to type=local,dest=/tmp/.buildx-cache-new,mode=max \
          $BUILD_ARGS \
          -f "$DOCKERFILE" \
          -t $IMG:$TAG \
          $BUILD_CONTEXT; then
          [ -d /tmp/.buildx-cache-new ] && rm -rf /tmp/.buildx-cache && mv /tmp/.buildx-cache-new /tmp/.buildx-cache
          echo "[Docker] Importing $IMG:$TAG..."
          import_image_to_k3s "$IMG" "$TAG"
          PREV_TAG="${BUILT_IMAGES[$IMG]:-}"
          BUILT_IMAGES[$IMG]=$TAG
          if [ -n "$PREV_TAG" ] && [ "$PREV_TAG" != "$TAG" ]; then
            docker rmi "$IMG:$PREV_TAG" 2>/dev/null || true
          fi
          ((REBUILT_COUNT++)) || true
        else
          echo "[Error] Build failed for $IMG."
          exit 1
        fi
      else
        TAG=${BUILT_IMAGES[$IMG]}
      fi
    else
      echo "[Skip] No changes for $DIR — reusing existing image."
      if [ "$USE_GHCR" == "true" ]; then
        TAG=""
      else
        TAG=$(latest_local_image_tag "$IMG" || true)
        if [ -z "$TAG" ]; then
          CURRENT=$(kubectl get deployment "$DEP" -o jsonpath="{.spec.template.spec.containers[?(@.name=='$CON')].image}" 2>/dev/null || true)
          if [[ "$CURRENT" =~ :local-([0-9]+|[0-9a-f]{7,12})$ ]]; then
            TAG="${CURRENT##*:}"
            echo "[Skip] Reusing deployment image tag $TAG for $DEP"
          else
            echo "[Warn] No local image for $IMG — leaving deployment image unchanged"
            TAG=""
          fi
        fi
      fi
    fi

    if [ "$USE_GHCR" == "true" ] && [ -n "$FULL_IMAGE" ]; then
      echo "[Deploy] Updating $DEP -> $FULL_IMAGE"
      apply_ghcr_image_to_workload "$DEP" "$CON" "$FULL_IMAGE"
      if [ "$IMG" = "uniz-dbadmin-service" ]; then
        apply_ghcr_image_to_workload "uniz-adminer" "access-proxy" "$FULL_IMAGE" || true
      fi
    elif [ -n "$TAG" ]; then
      import_image_to_k3s "$IMG" "$TAG" || {
        echo "[Error] Cannot deploy $DEP — image $IMG:$TAG missing from Docker and k3s"
        exit 1
      }
      echo "[Deploy] Updating $DEP -> $IMG:$TAG"
      if [[ "$DEP" == *"job"* ]]; then
        kubectl set image "cronjob/$DEP" "$CON=docker.io/library/$IMG:$TAG"
      else
        kubectl set image "deployment/$DEP" "$CON=docker.io/library/$IMG:$TAG"
      fi
      if [ "$IMG" = "uniz-dbadmin-service" ]; then
        kubectl set image "deployment/uniz-adminer" "access-proxy=docker.io/library/$IMG:$TAG" || true
      fi
    fi
  done

  # Docker Compose Handling (Main branch only)
  if [ "$CURRENT_BRANCH" == "main" ]; then
    LANDING_BACKEND_DIR="apps/uniz-landing-backend"
    if [ "$FORCE_ALL" == "true" ] || echo "$CHANGED_FILES" | grep -qE "^(${LANDING_BACKEND_DIR}/|scripts/deploy(\.sh|/deploy\.sh)|scripts/(deploy/)?refresh-landing-backend-env\.sh)"; then
      echo "[Compose] Redeploying $LANDING_BACKEND_DIR..."
      BASE_DIR=$PWD
      cd "$BASE_DIR/$LANDING_BACKEND_DIR"

      # Analytics reads main UniZ Postgres (host 127.0.0.1:5432). Public API hostnames
      # do not expose Postgres — from this compose stack use the Docker host gateway.
      # 172.17.0.1 is the default Linux docker0 bridge; host.docker.internal also works
      # when extra_hosts is configured in docker-compose.yml.vps.
      LANDING_ANALYTICS_DB_HOST="${LANDING_ANALYTICS_DB_HOST:-172.17.0.1}"

      # Generate a strictly mapped .env for Python backend
      echo "DATABASE_URL=$LANDING_DATABASE_URL" > .env
      echo "JWT_SECURITY_KEY=$LANDING_JWT_SECURITY_KEY" >> .env
      echo "JWT_ALGORITHM=$LANDING_JWT_ALGORITHM" >> .env
      echo "DUMMY_TOKEN=$DUMMY_TOKEN" >> .env
      echo "POSTGRES_USER=$LANDING_POSTGRES_USER" >> .env
      echo "POSTGRES_PASSWORD=$LANDING_POSTGRES_PASSWORD" >> .env
      echo "POSTGRES_DB=$LANDING_POSTGRES_DB" >> .env
      echo "DB_USER=${DB_USER:-uniz_admin}" >> .env
      echo "DB_PASS=${DB_PASS:-$POSTGRES_PASSWORD}" >> .env
      echo "DB_HOST=${LANDING_ANALYTICS_DB_HOST}" >> .env
      echo "DB_PORT=${DB_PORT:-5432}" >> .env
      echo "DB_NAME=${DB_NAME:-uniz_db}" >> .env
      chmod 600 .env

      docker compose -f docker-compose.yml.vps up -d --build
      # Two uvicorn workers need a moment before smoke hits landing-api.
      for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
        if curl -sf --max-time 2 http://127.0.0.1:8000/health >/dev/null; then
          echo "[Compose] landing-backend is answering /health"
          break
        fi
        sleep 2
      done
      cd "$BASE_DIR"
    fi
  fi

  echo "[Build] Rebuilt $REBUILT_COUNT image(s) this deploy."

  VERIFY_DEPLOYMENTS=()
  for s in "${ROLLBACK_TARGETS[@]}"; do
    IFS=':' read -r _ _ dep _ <<< "$s"
    [[ "$dep" == *"job"* ]] && continue
    VERIFY_DEPLOYMENTS+=("$dep")
  done

  # Secret handling is finished (vault re-sync is the last writer). Roll any
  # DB-reading pod whose template is not stamped with that secret hash, then
  # always wait. A missing annotation (this deploy) restarts them once.
  roll_db_deployments_for_secret
  db_rollout_rc=0
  verify_db_secret_rollouts || db_rollout_rc=$?
  diag_db_connectivity || true
  if [ "$db_rollout_rc" -ne 0 ]; then
    echo "[Verify] DB-reading rollout failed — diagnostics above; not continuing to smoke."
    exit 1
  fi

  if [ "$DEPLOY_CONTEXT" = "GITHUB_ACTIONS" ]; then
    if [ "$REBUILT_COUNT" -eq 0 ]; then
      echo "[Verify] No images updated this deploy — skipping image rollout verify."
    elif ! verify_deployment; then
      echo "[Warn] Deploy verify failed — leaving rolled-out images in place (no GHCR rollback; old SHA tags may not exist in registry)."
      exit 1
    fi
  fi

  if [ "$USE_GHCR" != "true" ]; then
    prune_old_local_images
  else
    prune_k3s_images
  fi

  if [ -f "$(dirname "$0")/install-vps-storage-cron.sh" ]; then
    bash "$(dirname "$0")/install-vps-storage-cron.sh" || true
  fi

  if [ -f "$(dirname "$0")/harden-vps.sh" ]; then
    bash "$(dirname "$0")/harden-vps.sh" || true
  fi

  if [ -f "$(dirname "$0")/setup-cloudflare-tunnel.sh" ]; then
    bash "$(dirname "$0")/setup-cloudflare-tunnel.sh" || true
  fi
  if [ -n "${CLOUDFLARE_API_TOKEN:-}" ] && [ -f "$(dirname "$0")/ensure-cloudflare-www-dns.sh" ]; then
    echo "[Infra] Ensuring www.* grey-cloud DNS (after tunnel sync)..."
    bash "$(dirname "$0")/ensure-cloudflare-www-dns.sh" || true
    bash "$(dirname "$0")/install-nginx-www-redirects.sh" 2>/dev/null || true
    bash "$(dirname "$0")/ensure-nginx-api-uniz.sh" 2>/dev/null || true
    bash "$(dirname "$0")/ensure-nginx-dbadmin.sh" 2>/dev/null || true
    bash "$(dirname "$0")/configure-cloudflare-portal-cdn.sh" || true
    bash "$(dirname "$0")/ensure-public-edge-cache.sh" || true
  fi

  if [ -f "$(dirname "$0")/../ops/vps-storage-cleanup.sh" ]; then
    bash "$(dirname "$0")/../ops/vps-storage-cleanup.sh" || true
  fi

  if [ "$USE_GHCR" == "true" ] && [ -n "${PREV_SHA:-}" ] && [ -n "${NEW_HEAD:-}" ]; then
    local want="${DEPLOY_SHA:-$NEW_HEAD}"
    want="${want:0:7}"
    for s in "${ALL_SERVICES[@]}"; do
      IFS=':' read -r DIR IMG DEP CON <<< "$s"
      [[ "$DEP" == *"job"* ]] && continue
      if ! service_dir_changed_between "$DIR" "$PREV_SHA" "$NEW_HEAD"; then
        continue
      fi
      if ! ghcr_image_exists "$IMG" "$want"; then
        echo "[Verify] $DIR changed since ${PREV_SHA:0:7} but $IMG:$want not in GHCR — keeping :$(kubectl get deployment "$DEP" -o jsonpath="{.spec.template.spec.containers[?(@.name=='$CON')].image}" 2>/dev/null | sed 's/.*://' || echo unknown)"
        continue
      fi
      current=$(kubectl get deployment "$DEP" \
        -o jsonpath="{.spec.template.spec.containers[?(@.name=='$CON')].image}" 2>/dev/null \
        | sed 's/.*://' || true)
      if [ -n "$current" ] && [ "$current" != "$want" ]; then
        echo "[Error] $DEP still on :$current but $DIR changed since ${PREV_SHA:0:7} — expected :$want"
        echo "[Error] Refusing to mark deploy successful; fix image build or use [rebuild all]."
        exit 1
      fi
    done
  fi

  if [ -f "$(dirname "$0")/dump-k8s-image-tags.sh" ]; then
    bash "$(dirname "$0")/dump-k8s-image-tags.sh" "${UNIZ_IMAGE_MANIFEST:-/root/.uniz_k8s_image_tags.json}" || true
  fi

  echo "$NEW_HEAD" > "$STATE_FILE"
}

# Execution Entry Point
if [ -f "$UNIZ_SOPS_VAULT" ] || [ -f "$UNIZ_PLAIN_VAULT" ]; then
  deploy_logic "$@"
else
  # On Local Machine -> Trigger VPS
  CURRENT_BRANCH=$(git rev-parse --abbrev-ref HEAD)
  git add .
  git commit -m "${1:-"chore: auto-deploy from $CURRENT_BRANCH"}" || true
  git push origin "$CURRENT_BRANCH"

  echo "[SSH] Dispatching $CURRENT_BRANCH to VPS..."
  VPS_SSH_TARGET="${VPS_SSH_TARGET:-${VPS_USER:-root}@${VPS_HOST:?Set VPS_HOST to the VPS hostname or IP}}"
  ssh -o StrictHostKeyChecking=no "$VPS_SSH_TARGET" << EOF
    export WORK_DIR="/root/uniz-master-$CURRENT_BRANCH"
    if [ ! -d "\$WORK_DIR" ]; then
      echo "[Setup] Creating isolated directory for $CURRENT_BRANCH..."
      git clone https://github.com/uniz-rguktong/uniz-master.git "\$WORK_DIR"
    fi
    cd "\$WORK_DIR"
    git fetch origin $CURRENT_BRANCH
    git checkout -B $CURRENT_BRANCH origin/$CURRENT_BRANCH
    git reset --hard origin/$CURRENT_BRANCH
    git clean -fd
    /bin/bash ./scripts/deploy/deploy.sh "remote-trigger"
EOF
fi

echo "[Health] API: $(curl -s -o /dev/null -w "%{http_code}" https://api-uniz.rguktong.in/api/v1/system/health || echo 'FAIL')"
echo "[Done] Branch $CURRENT_BRANCH Deployed."
