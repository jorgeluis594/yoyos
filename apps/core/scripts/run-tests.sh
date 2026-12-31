#!/bin/sh
set -eu

case "${1:-}" in
  unit|integration|e2e|capture|mobile) ;;
  *) echo "Usage: $0 unit|integration|e2e|capture|mobile" >&2; exit 2 ;;
esac

# The suites exercise electronic invoicing, which is off unless this is exactly "true"; the tests of the off case set their own value.
export INVOICING_ENABLED=true

# Test-only key of the account signup, and a high daily limit: the test database keeps the count of the day.
export ACCOUNT_SIGNUP_KEY=test-only-account-signup-key-at-least-32-characters
export ACCOUNT_SIGNUPS_PER_DAY=100000
export ACCOUNT_ACTIVATION_DAYS=3

# Test-only key of the sealed sender names of read payments; it protects no real data.
export WALLET_PAYMENT_SENDER_KEY=${WALLET_PAYMENT_SENDER_KEY:-test-only-wallet-payment-sender-key}

test_log=$(mktemp)
trap 'rm -f "$test_log"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

quiet() {
  if "$@" >"$test_log" 2>&1; then
    return 0
  else
    test_status=$?
    cat "$test_log" >&2
    return "$test_status"
  fi
}

case "$1" in
  unit)
    shift
    quiet pnpm exec vitest run --project unit --passWithNoTests "$@"
    echo "Todo OK"
    exit 0
    ;;
  mobile)
    shift
    quiet pnpm exec jest --runInBand --silent --reporters=summary "$@"
    echo "Todo OK"
    exit 0
    ;;
esac

core_test_port=${CORE_TEST_PORT:-55433}
admin_database_url=postgresql://core:core@127.0.0.1:${core_test_port}/core_test
export MIGRATION_TEST_DATABASE_URL="$admin_database_url"
app_database_url=postgresql://core_app:core_app_local@127.0.0.1:${core_test_port}/core_test
export DATABASE_URL=$app_database_url
export BETTER_AUTH_SECRET=integration-test-secret-at-least-32-characters
export EMAIL_TRANSPORT=smtp
export EMAIL_FROM='Yoyos <cuentas@yoyos.test>'
export SMTP_HOST=localhost
export SMTP_PORT=${MAILPIT_SMTP_PORT:-1025}
# Test-only values: a key that seals no real token and the fake Factpro server's address.
export INVOICING_TOKEN_KEY=dGVzdC1vbmx5LWludm9pY2luZy10b2tlbi1rZXktMzI=
export SOCIAL_ACCOUNT_TOKEN_KEY=dGVzdC1vbmx5LXNvY2lhbC1hY2NvdW50LXRva2VuLWs=
# Test-only TikTok addresses: the fake TikTok server's. The client key and secret are deliberately not exported, so the suites see connecting as unconfigured unless they start the fake and set them (E2E server setup).
export TIKTOK_API_URL=http://127.0.0.1:${TIKTOK_FAKE_PORT:-4940}
export TIKTOK_AUTH_URL=http://127.0.0.1:${TIKTOK_FAKE_PORT:-4940}/v2/auth/authorize/
export TIKTOK_REDIRECT_URI=http://127.0.0.1:${CORE_E2E_PORT:-4173}/tiktok/callback
# Test-only key of the sealed messaging access, and the fake Meta server's address. The app id and secret are deliberately not exported: a suite that connects sets them.
export MESSAGING_CONNECTION_TOKEN_KEY=dGVzdC1vbmx5LW1lc3NhZ2luZy1jb25uZWN0aW9uLWs=
export META_API_URL=http://127.0.0.1:${META_FAKE_PORT:-4950}
export FACTPRO_API_URL=${FACTPRO_API_URL:-http://127.0.0.1:${FACTPRO_FAKE_PORT:-4930}/api/v2}
export FACTPRO_ACCOUNT_TOKEN=${FACTPRO_ACCOUNT_TOKEN:-test-account-token} # the fake server's account token (the founder's real one is never used in tests)
export FACTPRO_API_VERSION=v2 # pinned: the fake server and the default URL speak v2, whatever the shell exports
export MAILPIT_URL=http://127.0.0.1:${MAILPIT_UI_PORT:-8025}
if [ "$1" = e2e ] || [ "$1" = capture ]; then
  export BETTER_AUTH_URL=http://127.0.0.1:${CORE_E2E_PORT:-4173}
  export CATALOG_BASE_URL=http://localhost:${CORE_E2E_PORT:-4173}
else
  export BETTER_AUTH_URL=http://localhost:3000
  export CATALOG_BASE_URL=http://localhost:3000
fi

if [ "${CORE_TEST_EXTERNAL_SERVICES:-0}" != 1 ]; then
  quiet docker compose -f ../../compose.yaml up -d --wait db_test mailpit
fi
quiet psql "$admin_database_url" -v ON_ERROR_STOP=1 -v app_password=core_app_local -f scripts/create-role.sql
DATABASE_URL="$admin_database_url" quiet pnpm exec tsx scripts/migrate.ts
DATABASE_URL="$admin_database_url" quiet pnpm exec tsx scripts/seed-courier-catalog.ts
quiet psql "$admin_database_url" -v ON_ERROR_STOP=1 -c 'TRUNCATE TABLE public."jwks"'
quiet psql "$admin_database_url" -v ON_ERROR_STOP=1 -v app_password=core_app_local -v dbname=core_test -f scripts/provision-role.sql
export DATABASE_URL=$app_database_url

test_project=$1
shift
if [ "$test_project" = e2e ] || [ "$test_project" = capture ]; then
  quiet pnpm --silent build
fi
quiet pnpm exec vitest run --project "$test_project" "$@"
echo "Todo OK"
