#!/bin/sh
set -eu

module_dir=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
export GOTOOLCHAIN=local
export GOPROXY=off
source_dir=$(go env GOMODCACHE)/go.mau.fi/whatsmeow@v0.0.0-20261006124319-9399289b022b
test -f "$source_dir/go.mod"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT HUP INT TERM
cp -R "$source_dir" "$work/whatsmeow"
chmod -R u+w "$work/whatsmeow"
git -C "$work/whatsmeow" apply --check "$module_dir/patches/pre-decrypt-context.patch"
git -C "$work/whatsmeow" apply "$module_dir/patches/pre-decrypt-context.patch"
git -C "$work/whatsmeow" apply --check "$module_dir/patches/wa05-socket-ownership.patch"
git -C "$work/whatsmeow" apply "$module_dir/patches/wa05-socket-ownership.patch"
git -C "$work/whatsmeow" apply --check "$module_dir/patches/wa08-history-batch.patch"
git -C "$work/whatsmeow" apply "$module_dir/patches/wa08-history-batch.patch"
git -C "$work/whatsmeow" apply --check "$module_dir/patches/send-text.patch"
git -C "$work/whatsmeow" apply "$module_dir/patches/send-text.patch"
cp -R "$module_dir/go" "$work/go"
export WA_CONTRACT_FIXTURES="$module_dir/contract-fixtures/inbox-v2"
cd "$work/go"
go mod edit -replace="go.mau.fi/whatsmeow=$work/whatsmeow"
go test ${WA_GO_RACE--race} ./... -count=1 ${WA_GO_TEST_FLAGS:-}
go vet ./...
cd "$work/whatsmeow"
go test . -run 'TestRecoveryContextHook|TestRecoveryStorageFailure|TestControlledTransportAttempt|TestQRDeadlineIsFixed|TestHistoricalIndividualProtobuf|TestNotificationLocalStorageFailure|TestDeviceNotificationMappingFailure|TestBotSecretLookupFailure|TestPendingMarkerWithholdsTransport|TestAuxiliarySyncStorageFailuresPropagate|TestRecoveredProtocolReplay|TestRecoveredFatalAppState|TestPrecommittedReceive|TestMediaDownloadLimit|TestDownloadLimitDoesNotTryTheNextHost|TestManualHistoryFlags' -count=1 ${WA_GO_TEST_FLAGS:-}
go test ./appstate -run 'TestWA03AppStateMACPublicationUsesOneTransaction|TestWA03FatalRecoveryResetIsAtomic' -count=1 ${WA_GO_TEST_FLAGS:-}
