#!/bin/bash
# Build backend services sequentially so each Prisma schema generates before tsc.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

# Stop early if the lockfile lost Linux builds of native modules (sharp etc.).
node scripts/ci/check-lockfile-platforms.cjs

SERVICES=(
  uniz-auth
  uniz-user
  uniz-academics
  uniz-outpass
  uniz-files
  uniz-mail
  uniz-notifications
  uniz-gateway
  uniz-cron
  uniz-dbadmin
)

for dir in "${SERVICES[@]}"; do
  path="apps/$dir"
  name=$(node -p "require('./$path/package.json').name")
  echo "[ci-build] $name"

  if [ -f "$path/prisma/schema.prisma" ]; then
    # npm workspaces may hoist @prisma/client to the repository root while
    # keeping the Prisma CLI inside the service workspace. Prisma requires
    # both packages to resolve from the same workspace level.
    mkdir -p "$path/node_modules/@prisma"
    ln -sfn "../../../../node_modules/@prisma/client" \
      "$path/node_modules/@prisma/client"
    (cd "$path" && npx prisma generate)
  fi

  npm run build -w "$name"
  if node -e "const p=require('./$path/package.json'); process.exit(p.scripts && p.scripts.test ? 0 : 1)"; then
    npm test -w "$name"
  fi
done
