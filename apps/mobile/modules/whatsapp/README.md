# WhatsApp native module

This local Expo module links Go/whatsmeow into Android and iOS and gives Yoyos a durable inbox of WhatsApp text and image messages received on the phone, and sends a text to an individual chat (Android only). Credentials, encryption, decryption, sending and reception stay on the phone; the module sends nothing to the Yoyos backend.

Product rules and the end-to-end flow are in [`docs/whatsapp.md`](../../../../docs/whatsapp.md). The Go library's internal architecture is in [`docs/whatsapp-go-library-architecture.md`](../../../../docs/whatsapp-go-library-architecture.md).

## Public API

`import { WhatsApp, createWhatsAppClient } from "@mobile/modules/whatsapp"` (`types.ts`, `client.ts`). Every operation returns `Result<T, { code, message }>`; consumers decide by `code`, never by `message` (a fixed sentence per code).

| Method | What it does |
| --- | --- |
| `initialize(options?)` | Opens the encrypted container and the stored session without connecting; applies `options` (see Configuration); publishes the current `connectionChanged`. Idempotent for equal options; different options while a connection is requested → `INVALID_INPUT`. |
| `connect()` | Requests a connection. Without a stored session it starts QR linking (`qr` events); with one it reconnects. One request, one client, no duplicate sockets. |
| `disconnect()` | Ends the request; session and inbox entries are kept. |
| `logout()` | Asks WhatsApp to unlink this device, then retires the local credentials. `REMOTE_LOGOUT_UNCONFIRMED` means the local session was retired but the server did not confirm. Entries waiting in the inbox keep their account and stay readable and deletable. |
| `readInbox(limit)` | The oldest entries of the native inbox, `1 ≤ limit ≤ 100` (otherwise `INVALID_INPUT` without a native call). Each is `{ sequence, kind: "message" \| "unresolvedMessage" \| "identityMappings" \| "contactProfiles" \| "messageDelivery" }` or `{ sequence, kind: "unreadable" }` when its payload fails the `contractVersion: 2` schema. Reading deletes nothing. |

`contactProfiles` entries are `{ sequence, kind: "contactProfiles", accountId, profiles: [{ chatId, username }] }` (1–500 profiles; `chatId` is the chat's LID, `username` 1–64 UTF-8 bytes, no whitespace, no leading «@»). Go emits them from a history sync when a `Conversation` carries a username and its LID is known (the conversation `ID` when it is `@lid`, otherwise its `lidJID`); conversations without either are skipped, and the last username per LID in a batch wins. They are staged in the same history transaction as the `identityMappings`. Live messages bring none. The app stores them and syncs the username to core as contact data ([docs/whatsapp.md](../../../../docs/whatsapp.md#identities)). Fixture: `contract-fixtures/inbox-v2/contact-profiles.json`.

`messageDelivery` entries are `{ sequence, kind: "messageDelivery", accountId, chatId, whatsappMessageIds }` (1–500 ids): the other party's device received (or read, or played) messages sent by this kind of client. They are evidence that a send arrived, also one that ended `unconfirmed`. Receipts of the seller's own devices and of groups produce none; a signal can repeat after a restart. Fixture: `contract-fixtures/inbox-v2/message-delivery.json`.

| Method | What it does |
| --- | --- |
| `supportsSending()` | Whether this build can send: `true` on Android, `false` on iOS. |
| `newOutgoingMessage({ accountId, chatId })` | Creates the identity (`whatsappMessageId`) of one message, so the app can store it before sending and reuse it on a retry. |
| `sendText({ accountId, chatId, whatsappMessageId, text, timeoutMs })` | Hands a text (1–65536 UTF-8 bytes) to one individual chat by its LID over the current connection, once; `timeoutMs` 1000–60000. Needs a successful `initialize`. Always succeeds with an outcome: `accepted` (with WhatsApp's time, or `null`), `not_sent` (the message certainly did not leave: not connected, another account, a group, invalid input), `refused` (WhatsApp answered with an error code, which is opaque) or `unconfirmed` (it may have left). |
| `deleteInboxEntries(sequences)` | Call after the app committed the entries in its own durable store: 1..100 sequences, idempotent (an absent sequence succeeds). It is not an upload to core and deletes no image. |
| `completeMessages(items)` | Asks Go to build the message (ID and image reference) of each `{ draft, chatId }` of an `unresolvedMessage`: one `ReceivedMessage` or `null` (draft rejected) per item, in order. 1..100 items. |
| `downloadImage(reference)` / `deleteDownloadedImage(messageId)` | Download, verify and keep a private image file (`file://` URI, MIME and size); reuse without network; delete. Independent of the connection and of the recovery budget. |
| `addListener("qr" \| "connectionChanged" \| "inboxChanged" \| "error", fn)` | `inboxChanged`: no payload, coalesced, announces new inbox entries; `qr`: `{ value, expiresAt }` for the current link attempt; `connectionChanged`: `disconnected, connecting, awaitingQr, connected, reconnecting, sessionExpired`, and on Android `accountId` (the connected number's LID) with `connected`; `error`: `{ code, message }` for faults that happen outside a call. A new listener receives the current state/QR once. |

The API deliberately has **no** list, queue or upload operation, and sends nothing but a text to an individual chat (`wa14.contract.test.ts` pins the exact method set and the native methods the client may reach). The consumer owns persistence, retries and any upload to core.

Error codes (identical in `types.ts`, `client.ts` and the Go bridge): `MODULE_UNAVAILABLE`, `NOT_INITIALIZED`, `INVALID_INPUT`, `INVALID_NATIVE_RESPONSE`, `NATIVE_CALL_FAILED`, `CONNECTION_FAILED`, `SESSION_EXPIRED`, `SESSION_STORAGE_FAILED`, `SESSION_STORAGE_LIMIT_REACHED`, `SESSION_STATE_INVALID`, `IDENTITY_UNAVAILABLE`, `ACCOUNT_NOT_CONNECTED`, `RECOVERY_BUFFER_FULL`, `HISTORY_LIMIT_REACHED`, `STORAGE_LIMIT_REACHED`, `IMAGE_UNAVAILABLE`, `IMAGE_DOWNLOAD_FAILED`, `IMAGE_DELETE_FAILED`, `REMOTE_LOGOUT_UNCONFIRMED`. `RECOVERY_BUFFER_FULL` and `HISTORY_LIMIT_REACHED` can also arrive as informational `error` events without ending the connection. `IDENTITY_UNAVAILABLE` is derived by the app from its pending identities.

`ReceivedMessage.timestamp` is optional (Unix milliseconds). When WhatsApp's own time is missing, zero, negative, beyond year 9999 or not a safe JSON integer, the key is omitted: the date is unknown. It is never `0` and never the reception time.

## Configuration

Two global budgets, both per installation (not per account): the inbox and capture budget (the option keeps its name, `maxRecoveryBufferBytes`, 10 MiB by default; an inbox entry costs its payload plus 28 bytes) and the private image directory (`maxImageStorageBytes`, 50 MiB by default). Yoyos sets the first with `EXPO_PUBLIC_WHATSAPP_RECOVERY_BUFFER_MIB` (read in `src/composition/whatsapp.ts`; unset means 10 MiB; a defined value that is not a canonical positive integer fails with `INVALID_WHATSAPP_RECOVERY_BUFFER_MIB`, never a silent default). Go and the native layers never read `.env`.

- Options are persisted in the encrypted container. To change them, call `disconnect()` and then `initialize(newOptions)`; the next `connect()` uses them. Different options while a connection, QR, reconnection or buffer-full pause is requested are refused with `INVALID_INPUT`.
- **Reducing a limit never deletes data.** Inbox entries above a reduced budget stay readable and deletable; complete image files above a reduced image budget stay readable and deletable, and new downloads get `STORAGE_LIMIT_REACHED` until there is room.
- Android declares a foreground service of type `remoteMessaging` in the module manifest; iOS needs 16.4 or later. The library never asks for notification permission.

History is cut before it is measured: a message without a valid date, or older than 30 days before the link moment, is dropped, and what is left carries `history: true` in its `message` or `unresolvedMessage` entry (absent for live messages; contract version 2). Rules: [WhatsApp history](../../../../docs/whatsapp.md#history). Android only; the iOS module does not mark.

History batches have fixed internal bounds (`history.DefaultLimits()`, not WhatsApp limits and not configurable): 16 MiB downloaded input, 32 MiB inflated, nesting depth 32, about 160 MiB estimated parser heap, 2048 conversations, 20000 messages, 20000 mappings and push names, 1 MiB per message record; the message count, the heap estimate and the record size cover only the messages inside the cut. A batch must also fit the free inbox bytes whole (it waits for room, and is refused only if it could never fit); raising the buffer changes none of these bounds.

## Build and test

Pinned inputs:

| Input | Version |
| --- | --- |
| Go | 1.26.5 |
| whatsmeow | `v0.0.0-20261006124319-9399289b022b` |
| gomobile and gobind | `golang.org/x/mobile v0.0.0-20260908204917-8b95e45f8d3e` |
| Android SDK / NDK | API 36, build-tools 36.0.0 / NDK 27.1.12297006; minimum API 24 |
| iOS | minimum 16.4; full Xcode and CocoaPods required |
| Expo / React Native | `apps/mobile/pnpm-lock.yaml` |

After any change to Go, a patch or a binding, regenerate the artifacts and rebuild the app (Expo Go cannot load the module). Build Android before Gradle and iOS before CocoaPods:

```sh
cd apps/mobile/modules/whatsapp
./scripts/prepare-go-dependencies.sh   # explicit, pinned dependency setup
sh scripts/test-go.sh                  # go test -race ./..., go vet and the pinned whatsmeow tests, on a patched copy
# the golden fixtures of contract-fixtures/inbox-v2 are checked by the Go test; after an intended change to a payload:
#   WA_CONTRACT_FIXTURES=$PWD/contract-fixtures/inbox-v2 go test ./bridge -run Fixtures -update   (inside a patched copy, see test-go.sh)
./scripts/build-go.sh android          # or ios, all
sh scripts/measure-go.sh               # Go-side snapshot costs, no -race (writes MEASUREMENTS.json)
```

Non-native checks from the repository root:

```sh
pnpm --dir apps/mobile typecheck && pnpm --dir apps/mobile lint
pnpm --dir apps/mobile exec jest modules/whatsapp src/composition/whatsapp-options
```

- Do not run `go test` or `go vet` directly inside `go/`: the module depends on whatsmeow patches (`patches/*.patch`), so `protocolstore` does not compile against the unpatched module in Go's cache. `scripts/test-go.sh` applies them to a temporary copy and is the only supported way to run the Go tests.
- The build script uses `GOTOOLCHAIN=local` and `GOPROXY=off` and never installs an SDK or upgrades dependencies. It patches a copy of the pinned whatsmeow source outside Go's cache, builds in `.generated/`, verifies the Android ABI entries, then publishes the artifacts; effective tool and source details go to the ignored `.generated/build-info.txt`. A failed generation must stop the consuming build.
- Android binds `arm64-v8a` and `x86_64` with Java package prefix `expo.modules.whatsapp.go`; iOS binds device arm64 and simulator arm64/amd64 with Objective-C prefix `YYWhatsAppGo`. The module is registered as `WhatsApp` on both platforms. `android/libs/WhatsAppGo.aar`, `ios/Frameworks/WhatsAppGo.xcframework` and tool binaries are not versioned.
- Android instrumented tests run with `connectedDebugAndroidTest`; `scripts/check-android-probe.sh` kills and restarts the process at each storage publication phase.

## Guarantees

- **Acknowledged after the native commit, not after the app.** A message is acknowledged to WhatsApp once Go committed it to the native inbox, in the same SQLite transaction as the Signal changes that decrypted it. Go never waits for JavaScript. A crash before the commit makes WhatsApp redeliver it; a crash after it leaves the entry in the inbox for the app to drain. A redelivery of a message already processed is acknowledged without a second entry. **Not exactly-once:** the consumer must be idempotent by `message.id`. Content whose chat is known only by phone number is stored as an `unresolvedMessage` (with an opaque draft) and completed later with `CompleteMessages` once an `identityMappings` entry gives its LID.
- **Atomicity.** Session changes and the recoverable content they belong to are committed together or not at all, in one transaction of the native SQLite database (`whatsapp/state.db`); reading never recreates an empty container.
- **Local custody.** Credentials, the Signal session and decrypted content never leave the phone; keys are non-exportable (Android Keystore) or device-only (iOS Keychain); the container and images are private and excluded from backup. The module has no HTTP client, no listening port and no server receiver.
- **Bounded resources.** Recovery buffer, session, history batch and image directory have explicit byte budgets; exceeding one pauses reception (it resumes when native reports freed inbox bytes with `InboxBytesChanged`) or refuses the item with a public code and never drops inbox data. Content that normalization declares out of scope (unsupported types, invalid identities) is excluded rather than kept. A supported live message with an unknown date is persisted, stored without `timestamp` and acknowledged like any other.
- **No sensitive diagnostics.** Public messages are one fixed sentence per code; native errors, panic values and callback failures are mapped to codes at the boundary; Go writes no log; the Android notification is a fixed title with no text, extras or actions.
- **Unlink and account change.** `logout()` asks WhatsApp to unlink within 15 s and retires credentials; messages still queued on the server at that moment are not delivered. Logout touches neither the inbox nor the history captures: entries of the old account stay for the app to drain, and the next session deletes the foreign captures.
- **Android background reception.** `connect()` starts the foreground service `WhatsAppService`, which keeps the single client alive while no screen is. The connection intent is persisted; after the OS recreates the service it reconnects only if the intent, a usable session and the same account are present. `disconnect()`, `logout()`, revocation and local storage faults withdraw the intent. No boot receiver, alarm or job.
- **iOS suspension.** Leaving the foreground retires the live connection; returning starts one new attempt if a connection was requested. The inbox, the stored session and image files are untouched by either.

- **Sending is one attempt.** The library never queues or resends by itself. Resending with the same identity is what makes a retry recognizable as the same message. When the buyer's device asks for a message again, it is answered from the last 256 texts sent, held in memory: after the app process ends or the account is unlinked, such a request goes unanswered. Reason: keeping sent texts would add decrypted content to the native store.

## Limits (not promised)

- No reception while the iOS app is suspended and nothing wakes it; on Android reception relies on a foreground service that the OS may still stop (Doze, battery settings, process kill).
- No guarantee that WhatsApp offers history or offline messages after a reconnect, no complete remote history, no exactly-once delivery, no sending of anything but text to individual chats, no sending on iOS, no media received other than still images, no several accounts at once. A history batch larger than the whole inbox budget is refused and cannot be recovered from the server. A supported message whose draft exceeds 64 KiB is excluded. The inbox size Go tracks is last-write-wins: a stale commit response can briefly overstate it until the next commit or `InboxBytesChanged`.
- No performance threshold has been agreed. Nothing here proves interoperability with the real WhatsApp service, which may change its protocol.
- If the app is distributed through Google Play, the foreground-service justification for `remoteMessaging` must be documented first.
