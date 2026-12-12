#!/bin/sh
# Production entrypoint of Coolify's yoyos-web and yoyos-worker applications (YOYOS_PROCESS=web or worker).
# Migrates with the administrator role, then starts the process with only the restricted core_app role in its environment.
# Node runs as PID 1, not under pnpm, which does not forward SIGTERM: a rolling update then stops the old container cleanly.
set -eu
pnpm exec tsx scripts/deploy-migrations.ts
case "${YOYOS_PROCESS:-web}" in
  # Same command as the package.json start script.
  web) exec env -u MIGRATION_DATABASE_URL -u APP_DB_PASSWORD NEW_RELIC_ENABLED="${NEW_RELIC_ENABLED:-false}" \
    NEW_RELIC_LOG="${NEW_RELIC_LOG:-/dev/null}" NEW_RELIC_NO_CONFIG_FILE=false NEW_RELIC_APP_NAME="${NEW_RELIC_APP_NAME:-yoyos-core}" \
    node --import tsx --require newrelic src/server.ts ;;
  worker) exec env -u MIGRATION_DATABASE_URL -u APP_DB_PASSWORD node --import tsx src/worker.ts ;;
  *) echo "YOYOS_PROCESS must be web or worker" >&2; exit 1 ;;
esac
