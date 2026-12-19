# WhatsApp double bridge: founder request

**Status:** founder request for an internal structural change; no product phase (no visible behavior changes). Input for `docs/drafts/whatsapp-double-bridge-technical.md`. Date: 2026-12-19.

## Problem measured on the founder's phone (2026-12-19, build from `c6615fa9`)

After linking WhatsApp, the history sync left about 6,800 entries (about 10 MB sealed) in the native pending queue (`no_backup/whatsapp/state.db`, table `pending`).

- Each delivery costs about 2 s: after every confirmation the Go delivery coordinator calls `ledger.Pending()` (`apps/mobile/modules/whatsapp/go/internal/delivery/coordinator.go`, `step`), Kotlin serializes the whole queue to one JSON string (`NativeStateStore.readPending`), it crosses JNI and Go parses, validates and sorts all of it to pick one entry. JavaScript stores each message in about 90 ms. `AwaitCapacity`, `stillPending`, the history processor, `retireCaptures`, the identity resolver and `Receiver.find` also read the whole queue.
- App start takes about 90 s: `NativeStateStore` unseals every pending row with one Android Keystore operation each (about 80 per second).
- The WhatsApp module runs on Expo's shared `AsyncFunctionQueue`, so while it works, `SecureStore`, orders and sign-out wait: the whole app looks frozen.
- A repository memory says a Go in-memory `protocolstore.Queue` with targeted queries was adopted on 2026-10-21; that code is not on `main`.

## Founder decision: a double bridge

- **Go is only a bridge.** It does what only whatsmeow can do: connection, QR linking, Signal, decryption, normalization of a message to the public JSON shape, decompression of history. It exposes methods (`connect`, `disconnect`, `logout`, `downloadImage`) and emits events (`qr`, `connectionChanged`, received messages, history, verified PN-to-LID mappings). It keeps no queue and decides nothing.
- **Kotlin (and Swift) is a dumb inbox.** SQLite with no business logic. It persists what Go hands over, together with the Signal session changes, in one transaction before Go sends the ACK to WhatsApp. It exposes only: store, read the next N entries in order (batches of 100, indexed `ORDER BY ... LIMIT`), delete these ids in one transaction. It never loads or serializes the whole inbox. It runs on its own queue, not Expo's shared one. Rows are sealed with a data key kept in memory and wrapped by the Keystore, not one Keystore operation per row.
- **TypeScript holds all the logic** (rule 5.4 of the architecture guide): pending LID resolution, history, what is stored in `yoyos-whatsapp.db`, delivery to the app and sync to core. It drains the inbox in batches of 100 when JavaScript is alive. When the foreground service restarts the process without JavaScript, messages wait in the inbox.
- The Signal session stays in native storage because Go needs it to connect even when JavaScript is not running.

## Acceptance

- Cost per batch is the same with 100 or 10,000 entries waiting, shown by a test or benchmark with thousands of entries.
- No message is lost: an inbox entry is deleted only after TypeScript stored it; redelivery is idempotent by `message.id`.
- App start and the rest of the app are not blocked by WhatsApp work.
- No migration of existing `state.db` data: there are no users of this yet (founder, 2026-12-19). An old-format store starts fresh and the seller links again by QR.
