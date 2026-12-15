#!/bin/sh
# Workbench release gate: builds a production app with the Workbench flag on,
# seeds an explicitly disposable local database, and runs the Workbench browser
# suite against it. Every destructive step first checks the database target with
# scripts/assert-disposable-database.mjs. The server is tracked by PID and is
# stopped on success, failure and interruption.
#
#   PERSONALHUB_GATE_DATABASE_URL=postgresql://user:pass@127.0.0.1:5432/personalhub_visual?schema=public \
#   PERSONALHUB_GATE_OWNER_PASSWORD=... sh scripts/workbench-release-gate.sh
set -eu

: "${PERSONALHUB_GATE_DATABASE_URL:?set PERSONALHUB_GATE_DATABASE_URL to a disposable local database}"
: "${PERSONALHUB_GATE_OWNER_PASSWORD:?set PERSONALHUB_GATE_OWNER_PASSWORD for the disposable owner}"

PORT="${PERSONALHUB_GATE_PORT:-3100}"
ORIGIN="http://127.0.0.1:${PORT}"
LOG="${PERSONALHUB_GATE_LOG:-${TMPDIR:-/tmp}/personalhub-gate-server.log}"
SERVER_PID=""

cleanup() {
  status=$?
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill -TERM "$SERVER_PID" 2>/dev/null || true
    i=0
    while kill -0 "$SERVER_PID" 2>/dev/null && [ "$i" -lt 20 ]; do
      sleep 0.5
      i=$((i + 1))
    done
    kill -KILL "$SERVER_PID" 2>/dev/null || true
  fi
  if [ -n "$SERVER_PID" ]; then wait "$SERVER_PID" 2>/dev/null || true; fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# 1. Validate the target before anything destructive runs.
DB_NAME="$(node scripts/assert-disposable-database.mjs)"
echo "Disposable target accepted: ${DB_NAME}"

export PERSONALHUB_DATABASE_URL="$PERSONALHUB_GATE_DATABASE_URL"
export PERSONALHUB_PUBLIC_ORIGIN="$ORIGIN"
export PERSONALHUB_WORKBENCH=true
export PERSONALHUB_TRUST_PROXY=false
export PERSONALHUB_TIME_ZONE=UTC

# 2. The port must be free, so a stale server cannot answer the readiness check.
if curl -fsS "${ORIGIN}/login" >/dev/null 2>&1; then
  echo "Port ${PORT} already serves an application; stop it before running the gate." >&2
  exit 1
fi

npx prisma migrate deploy
PERSONALHUB_OWNER_PASSWORD="$PERSONALHUB_GATE_OWNER_PASSWORD" npx tsx scripts/bootstrap-owner.ts
PERSONALHUB_SEED_CONFIRM="disposable-visual-dataset:${DB_NAME}" npx tsx scripts/seed-visual-dataset.ts
npx next build

# 3. Start the production server and track it by PID.
node node_modules/next/dist/bin/next start -p "$PORT" >"$LOG" 2>&1 &
SERVER_PID=$!

# 4. Wait for readiness instead of sleeping for a fixed time.
ready=0
i=0
while [ "$i" -lt 120 ]; do
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "The production server exited before it was ready. Log: ${LOG}" >&2
    exit 1
  fi
  if curl -fsS "${ORIGIN}/login" >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 1
  i=$((i + 1))
done
if [ "$ready" -ne 1 ]; then
  echo "The production server was not ready within 120 seconds. Log: ${LOG}" >&2
  exit 1
fi

# 5. Run the Workbench browser suite against this server only.
PERSONALHUB_BROWSER_URL="$ORIGIN" \
PERSONALHUB_BROWSER_OWNER_PASSWORD="$PERSONALHUB_GATE_OWNER_PASSWORD" \
node scripts/workbench-browser.mjs
