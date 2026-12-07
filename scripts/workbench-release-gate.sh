#!/bin/sh
# Mandatory Workbench release verification. Runs the Workbench browser suite on
# a freshly reseeded, explicitly disposable local database, against a production
# build with the Workbench flag on. It refuses any database that is not loopback
# and named personalhub_visual... or personalhub_test..., and it never touches production.
#   PERSONALHUB_GATE_DATABASE_URL=postgresql://user:pass@127.0.0.1:5432/personalhub_visual?schema=public \
#   PERSONALHUB_GATE_OWNER_PASSWORD=... PLAYWRIGHT_CHROMIUM_PATH=... sh scripts/workbench-release-gate.sh
set -eu
: "${PERSONALHUB_GATE_DATABASE_URL:?set PERSONALHUB_GATE_DATABASE_URL to a disposable local database}"
: "${PERSONALHUB_GATE_OWNER_PASSWORD:?set PERSONALHUB_GATE_OWNER_PASSWORD to the disposable owner password}"
name=$(printf '%s' "$PERSONALHUB_GATE_DATABASE_URL" | sed -E 's#.*/([^/?]+)(\?.*)?$#\1#')
case "$PERSONALHUB_GATE_DATABASE_URL" in
  *@127.0.0.1:*|*@localhost:*|*@\[::1\]:*) ;;
  *) echo "Refusing: database must be on loopback." >&2; exit 1 ;;
esac
case "$name" in
  personalhub_visual*|personalhub_test*) ;;
  *) echo "Refusing: database name must start with personalhub_visual or personalhub_test." >&2; exit 1 ;;
esac
export PERSONALHUB_DATABASE_URL="$PERSONALHUB_GATE_DATABASE_URL"
export PERSONALHUB_PUBLIC_ORIGIN=http://127.0.0.1:3100 PERSONALHUB_WORKBENCH=true
export PERSONALHUB_TRUST_PROXY=false PERSONALHUB_TIME_ZONE=UTC
npx prisma migrate deploy
PERSONALHUB_SEED_CONFIRM="disposable-visual-dataset:$name" npx tsx scripts/seed-visual-dataset.ts
npx next build
pkill -f "next start" 2>/dev/null || true
nohup npx next start -p 3100 > /tmp/workbench-gate-server.log 2>&1 &
sleep 8
PERSONALHUB_BROWSER_URL=http://127.0.0.1:3100 \
PERSONALHUB_BROWSER_OWNER_PASSWORD="$PERSONALHUB_GATE_OWNER_PASSWORD" \
node scripts/workbench-browser.mjs
