# WhatsApp Go library architecture

This document describes the Go library that powers the mobile WhatsApp client: the module at `apps/mobile/modules/whatsapp/go` (Go module `yoyos-whatsapp`). It explains how the code is layered, what each package owns, how the main flows work, and the invariants that hold the design together.

For the public TypeScript API, configuration, guarantees and build commands, see [`apps/mobile/modules/whatsapp/README.md`](../apps/mobile/modules/whatsapp/README.md). For the product rules and the end-to-end flow up to core, see [`whatsapp.md`](whatsapp.md).

## 1. Purpose and boundaries

The library links [whatsmeow](https://github.com/tulir/whatsmeow) into the Expo app through `gomobile bind` and gives the app a **durable, ordered, confirmable stream of received WhatsApp text and image messages**, plus the sending of a text to an individual chat.

What it does:

- Links a device by QR, keeps the connection, reconnects and logs out.
- Receives live messages and history syncs, decrypts them on the phone and normalizes them into a stable JSON shape.
- Commits protocol state and received content **atomically**, through the native encrypted container.
- Commits every received message to the native **inbox** in the same transaction as the Signal changes that decrypted it, and acknowledges it to WhatsApp right after that commit. The app drains the inbox on its own schedule; Go never waits for JavaScript.
- Downloads, verifies and deletes private image files under a byte budget.
- Sends a text to an individual chat of the connected account and records the signals that it was delivered.

What it deliberately does **not** do:

- Send anything but a text to an individual chat, queue or resend a message on its own, upload anything to core, open a listening port or use an HTTP client of its own.
- Persist anything by itself. Go holds no files except images; all session, inbox and capture state lives in the native container (Kotlin/Swift), which Go reaches through synchronous callbacks.
- Log. Go writes no logs; errors cross the boundary as fixed public codes.

```mermaid
flowchart LR
  JS["TypeScript client<br/>(client.ts, types.ts)"] --> Native["Expo module<br/>WhatsAppModule.kt / .swift"]
  Native -->|gomobile calls| Bridge["Go: bridge"]
  Bridge -->|callbacks: JSON strings| Native
  Native --> Store[("Native SQLite<br/>state.db<br/>NativeStateStore")]
  Bridge --> Internal["Go: internal/*"]
  Internal --> WM["whatsmeow<br/>(pinned + patched)"]
  WM <-->|websocket| WA(("WhatsApp"))
  Internal --> Images[("Private image directory")]
```

## 2. Layering

The module has two levels:

| Level | Path | Role |
| --- | --- | --- |
| Boundary | `bridge/` | The only package exported to gomobile. Exposes sessions, result structs and callback interfaces using only types gomobile can bind (strings, ints, bools, pointers to structs, interfaces). Maps every internal error to a public code. |
| Core | `internal/*` | Protocol, persistence, inbox, history and image logic. Never visible to native code; `internal/` enforces that at compile time. |

The guiding rules, consistent with [`programming-style.md`](programming-style.md):

- **Only versioned JSON crosses gomobile.** Every request and response carries `contractVersion`: 2 for `ReadState`, `ApplyChanges`, `ReadHistoryCaptures` and the pure functions, 1 for `BeginFreshSession`, `CreateOutgoingMessage` and `SendText`. Responses are decoded strictly: unknown fields, duplicate members, trailing data, wrong key sets or oversized payloads are rejected as `STATE_INVALID`.
- **Dependencies are explicit.** Every package receives its collaborators as small interfaces (`Storage`, `Transport`, `Clock`, `Network`, `Remote`, …) or hook structs. No package reaches a global or constructs its own I/O.
- **Pure where possible.** `protocolstate` and `normalization` do no I/O; `history` decoding and preparation write nothing.
- **Panics never escape.** Every native callback invocation is wrapped with `recover()` and turned into a storage or consumer failure.

### Package dependency graph

```mermaid
flowchart TD
  bridge --> connection
  bridge --> receive
  bridge --> history
  bridge --> images
  bridge --> protocolstore
  bridge --> protocolstate
  receive --> history
  receive --> identity
  receive --> protocolstore
  connection --> history
  connection --> protocolstore
  history --> identity
  history --> normalization
  history --> protocolstore
  identity --> normalization
  identity --> protocolstore
  images --> normalization
  protocolstore --> protocolstate
```

`normalization` and `protocolstate` are the leaves: they depend only on whatsmeow types. `images` knows nothing about whatsmeow; it receives the network through an interface that `bridge` adapts from `connection`.

## 3. Packages

### `bridge` — gomobile boundary

Files: `bridge.go`, `connection.go`, `send.go`, `pure.go`, `images.go`.

Exposes three session types, each opened by a function that returns a `*…Result{Session, Code}` (gomobile cannot return `(T, error)` reliably across both platforms, so errors are explicit codes):

| Session | Opened by | Owns |
| --- | --- | --- |
| `ProtocolSession` | `OpenProtocolStore` | A raw protocol store (used by tests and probes). |
| `ConnectionSession` | `OpenConnection` | The connection controller, sending (`SendText`), the protocol store and device and, through `AttachImages`, image downloads. `InboxBytesChanged(bytes)` tells it how many bytes the native inbox holds after native deleted entries. |
| `ImageSession` | `OpenImages` | The private image directory and its budget. |

Native implements the callback interfaces:

| Interface | Methods | Implemented by |
| --- | --- | --- |
| `ProtocolStorage` | `ReadState`, `ApplyChanges`, `ReadHistoryCaptures`, `BeginFreshSession` | `NativeStateStore` |
| `ConnectionEvents` | `OnConnectionEvent(json)` | `WhatsAppModule` |

`bridge` also:

- Wires the collaborators: builds a `receive.Receiver` per connection attempt (`newTransport`) and connects its capacity hook to `pauseUntilRoom`, which pauses the controller, waits on the store's `AwaitCapacity` and resumes.
- Translates internal codes to the 19 public error codes (`publicCode`). For example, `protocolstore.UncertainCommit`, `StaleGeneration` and `SessionRevisionMismatch` all become `SESSION_STORAGE_FAILED`.
- Rebuilds the store from the last confirmed revision after a `RECOVERY_BUFFER_FULL` pause (the store is latched after a capacity stop).
- Offers pure functions native may call with no session open: `CreateOutgoingMessage` (the id of a message to be sent; the name avoids the Objective-C `new` family); `ValidateProtocolChange`; `CompleteMessages` (drafts plus a chat LID into public messages, `null` for a malformed draft). A malformed request returns an empty string.

### `internal/connection` — connection lifecycle

Files: `controller.go`, `whatsmeow.go`, `history.go`, `media.go`, `send.go`, `suspend.go`, `logout.go`.

`Controller` owns **one requested connection** and is a state machine over the public states `disconnected`, `connecting`, `awaitingQr`, `connected`, `reconnecting`, `sessionExpired`.

Key ideas:

- **Generations.** Each attempt runs under a numeric generation. Retiring an attempt (disconnect, pause, suspend, logout, local fault) increments it, so late QR codes, state changes or download results of an old attempt are discarded instead of published.
- **Transport abstraction.** `Transport{Run(ctx, chan<- TransportEvent); Stop()}` hides whatsmeow. `NewWhatsmeowTransport` builds the real one; tests use a fake. The factory `create func() (Transport, error)` is called per attempt, outside the controller lock, because building it reads native state.
- **Deadlines and retries.** An attempt must make progress within 30 s (the deadline is suspended while waiting for a QR scan). A paired session retries with backoff `1, 2, 4, 8, 16, 30` s; an unpaired one ends the request instead.
- **Faults.** `FailLocal(code)` ends the request with the first local fault (later ones are ignored). `Notify(code)` publishes an informational error without changing state (`HISTORY_LIMIT_REACHED`, …).
- **Capacity pause.** `PauseForCapacity` stops the transport but keeps the request; `ResumeCapacity` builds a new attempt once the inbox has room again (`InboxBytesChanged`). `RequestActive()` lets native tell a pause from an ended request.
- **Suspend/Resume** (iOS). `Suspend` retires the generation and remembers that a connection was requested; `Resume` starts exactly one new attempt with fresh deadlines. Nothing is received while suspended.
- **Logout.** `Logout(prepare)` invalidates the generation, runs `prepare` (a no-op for the bridge) and asks WhatsApp to unlink through a dedicated unlink transport within `LogoutTimeout` (15 s). Concurrent `Connect`/`Disconnect` calls wait for it.
- **Events are delivered in order** on a dedicated goroutine (`deliver`), never while holding the controller lock. A QR event is dropped if it is no longer the current, unexpired one.

`whatsmeow.go` configures the pinned client for this durability-first model: the controller owns reconnection (whatsmeow auto-reconnect is off), there is no persisted retry message store (retry requests are answered from memory), decrypted content goes through the store's event buffer, the handler result decides the ACK (synchronous ACK with the `PreDecryptMessage` and `MessageReceiveFinished` hooks), and history download and receipt are manual so the library controls their order.

`send.go` sends one text over the connected generation and classifies what is known afterwards: `not_sent` while the message frame has not been handed to the socket, `refused` when WhatsApp answers with an error code, `unconfirmed` when the frame left and no answer is known. Without a connected generation, or with another account connected, nothing touches the network. The last 256 texts sent are kept in memory, across reconnections, to answer a device that asks for one again; logout empties them.

`media.go` exposes `AdmitMedia`/`AcquireMedia`/`MediaLease`: an image download is admitted against the current generation and its result can only be published while that generation is alive.

### `internal/protocolstore` — transactional whatsmeow store

Files: `store.go`, `signal.go`, `prekeys.go`, `auxiliary.go`, `recovery.go`, `receive.go`, `history.go`, `firstlink.go`, `inbox.go`, `budget.go`.

`Store` implements whatsmeow's `store.AllStores` and `DeviceContainer` over the native container instead of SQL. It keeps an in-memory copy of the session records read at `Open`, and every write goes to native as one versioned `ApplyChanges` request carrying the generation, the account, the expected session revision, the protocol record changes, the inbox inserts, the capture inserts and the capture deletes.

Native validates generation, account, expected revision, inbox capacity and record shapes, then publishes everything in **one** SQLite transaction. Success means durable publication. The response is `{revision, sessionRevision, inboxBytes}`; `ReadState` returns `{revision, sessionRevision, session, inboxBytes}` and `ReadHistoryCaptures` returns `{captures}`, all with strict key sets.

Important behaviours:

- **Decryption transaction.** `DoDecryptionTxn` stages every write made while decrypting a message (Signal session, sender keys, app-state, message secrets) together with the inbox entry that carries the decrypted content (and, when a mapping is stored, the `identityMappings` entry that announces it). Reads inside the transaction see staged writes. One commit or none.
- **Optimistic concurrency.** Each request carries `expectedSessionRevision`; native rejects a stale one. Revisions returned must strictly increase, otherwise the result is treated as uncertain.
- **Uncertain commits.** If `ApplyChanges` panics, errors or returns an incoherent response, the store latches `UNCERTAIN_COMMIT`, drops its cache and re-reads native state. A latched store refuses further reads and writes (`StopReason()`), and the connection stops.
- **Receive capture.** `CaptureReceive` (called from `PreDecrypt`) copies every encrypted child and its metadata before Signal state advances, and installs a `ReceiveBuilder` that normalizes the plaintext inside the transaction.
- **Session lock.** Decryption transactions and the encryption of outgoing messages take the same lock over the Signal sessions (`LockSessions`). Reason: both advance the same sessions and a concurrent write would corrupt one. Key fetches happen outside it.
- **Ownership rules.** whatsmeow's outgoing-event store methods return `OUTGOING_UNSUPPORTED` (sent texts are never persisted); `DeleteDevice` returns `NATIVE_LOGOUT_REQUIRED` because native owns credential retirement.
- **First link.** `NewFirstLinkDevice` creates pairing keys in memory; after whatsmeow verifies the paired JID/LID the container calls `BeginFreshSession` so native publishes the device and the session in a single commit.
- **Inbox.** An inbox entry is a payload `{contractVersion: 2, kind, …}` of kind `message` (public message), `unresolvedMessage` (`{accountId, phoneId, whatsappMessageId, draft}` for a chat known only by phone number) `identityMappings` (`{accountId, mappings: [{phoneId, lid}]}`, at most 500 pairs), `contactProfiles` or `messageDelivery` (`{accountId, chatId, whatsappMessageIds}`, at most 500 ids). Go never reads the inbox back: the cost of a commit does not depend on how many entries wait in it.
- **Budget.** `EntrySize` is the payload length plus 28 bytes of AES-GCM nonce and tag. `Decide(limit, used, sizes…)` admits exactly up to the limit, waits when the entry fits an empty inbox and rejects what never fits. Go tracks the inbox size in `inboxMeter` from every response and from `InboxBytesChanged`; `AwaitCapacity` waits on a channel with no polling. Image bytes never count.
- **History admission.** `AdmitHistoryBatch` commits the batch's protocol effects, all its inbox inserts and the deletion of its own capture in one request; the batch marker is the idempotence guard. A refusal for lack of room never latches the store.
- **History captures.** A history notification is staged as a capture (`{captureId, accountId, payload}`) instead of an inbox entry. `ReadHistoryCaptures(limit)` and `DeleteCaptures` let the processor read and retire them; the payload holds the notification's `messageInfoJson` and plaintext.

### `internal/protocolstate` — session record codec

Files: `codec.go`, `values.go`, `device.go`. See its [`README.md`](../apps/mobile/modules/whatsapp/go/internal/protocolstate/README.md).

A pure, versioned codec for the session snapshot: `{protocolSchemaVersion: 1, records: [{recordType, recordKey, valueBase64}]}`. It defines every record type (`device`, `identity`, `signal-session`, `prekey`, `sender-key`, `app-state-*`, `contact`, `chat-setting`, `message-secret`, `privacy-token`, `lid-mapping`, `retry-hash`, `history-link`, …), canonical keys, strict value validation, size limits (16 MiB envelope, 2048-byte keys, JSON depth 64) and the conversion between `store.Device` and its record. It rejects any `plaintext` field: recoverable content belongs to inbox entries and captures, not to the session.

### `internal/receive` — live receive path

Files: `receiver.go`, `delivery.go`.

`Receiver` plugs into the patched whatsmeow hooks:

| Hook | Receiver method | What it does |
| --- | --- | --- |
| `PreDecryptMessage` | `PreDecrypt` | Captures encrypted children before decryption (`protocolstore.CaptureReceive`). |
| inside the decryption txn | `build` | Classifies identity and normalizes the plaintext; touches no store. |
| event handler (synchronous ACK) | `Handle` | Returns `true` for every message: the inbox entry (or capture) is already durable, so the ACK is allowed with no other native call. A history notification from me also wakes the history processor. |
| `MessageReceiveFinished` | `Finished` | Classifies failures: inbox full → `Hooks.Capacity(needed)` pauses until `InboxBytesChanged` frees room (or stops if oversize), local storage → stop. |

`Handle` also turns a delivered, read or played receipt from the other party into a `messageDelivery` inbox entry, committed before the receipt is acknowledged. Only ids of this kind of client count; receipts of the seller's own devices and of groups are ignored, a chat addressed by phone number is resolved to its LID, and the last 4096 ids are not stored twice. With a full inbox the receipt is left unacknowledged instead of stopping reception: the signal is evidence, not content.

A redelivered message is already processed (`GetBufferedEvent` is one keyed `retry-hash` lookup that never reports it as pending), so it is acknowledged without a second inbox entry.

### `internal/identity` — identity classification

File: `classify.go`.

WhatsApp addresses users by phone number (PN) or by LID. Public messages always use a LID-based identity.

- `Classify` / `ClassifyWeb` decide, for live and history content respectively, whether a message is `resolved`, `pendingLid` (its chat LID is not yet known: Go emits an `unresolvedMessage` payload with a draft) or `excluded`. Unresolved content whose chat is not a PN made of digits is excluded.
- Go never resolves a pending identity later. TypeScript keeps the unresolved message until an `identityMappings` entry gives its LID, then calls `CompleteMessages`.

### `internal/normalization` — public message shape

File: `normalization.go`. See its [`README.md`](../apps/mobile/modules/whatsapp/go/internal/normalization/README.md).

Converts a whatsmeow `events.Message` into a `ReceivedMessage`, an `UnresolvedIdentity` (with its draft), or an excluded result. It defines:

- Stable IDs: `MessageID` = `wa-message:v1:` + Base64url of `[account, chat, whatsappMessageId]`.
- Drafts: `wa-draft:v1:` + Base64url JSON of `Draft` (at most 64 KiB, strict decode). `Complete(draft, chatLID)` is the single encoder of the message ID and the image reference; live normalization goes through it too, so `CompleteMessages` returns exactly what live normalization would have.
- Image references: `wa-image:v1:` + Base64url JSON descriptor (sensitive: contains the media key).
- Timestamp policy: a missing or invalid timestamp means *unknown date*; the message is still stored in the inbox, without a `timestamp`.

It performs no storage, network, download or filtering by age.

### `internal/history` — atomic history batches

Files: `processor.go`, `bounded.go`, `decode.go`, `cost.go`, `prepare.go`, `limits.go`.

A history sync arrives as an encrypted notification. The live path captures it durably (a capture, not an inbox entry) and ACKs it. `Processor` then handles one batch at a time:

```mermaid
flowchart LR
  A[Capture notification<br/>durable] --> B[ACK notification]
  B --> C[Fetch: download ≤16 MiB<br/>inflate ≤32 MiB]
  C --> D[Decode: wire walk<br/>drop old and undated,<br/>counts, depth, heap estimate]
  D --> E[Prepare: mappings first,<br/>normalize messages]
  E --> F[Admit: one native commit<br/>protocol + entries + marker<br/>+ capture deleted]
  F --> G[hist_sync receipt]
  G --> H[Remote delete<br/>best effort]
```

- `bounded.go` cuts input while it is received and inflation while it is produced.
- `decode.go` and `cost.go` walk the protobuf on the wire, estimating parser heap (bound: 160 MiB) and checking counts and depth before `Unmarshal`; fields that admission never reads are dropped before parsing.
- `Decode` also skips every message record without a valid date or older than 30 days before the link moment, so the message count, the heap estimate and the inbox budget see only what is kept. `scan`, `walk` and `compact` share one predicate that reads the date on the wire. A batch whose messages were all dropped is still admitted for its mappings, profiles and secrets.
- The link moment is the `history-link` record of the session: the server time of the first history notification, staged in the transaction that captures it. A batch counts from the earlier of that and its own capture's server time. Why the cut exists and what history does afterwards: [WhatsApp history](whatsapp.md#history).
- `prepare.go` processes PN→LID mappings first and normalizes each message with the same rules as live content, marking it `history: true`; it writes nothing.
- If the batch does not fit the free inbox bytes yet, it waits on `AwaitCapacity` holding no lock and is admitted after `InboxBytesChanged`; if it can never fit, it is rejected.
- A batch marker makes retries skip admission, so nothing is published twice. The receipt and the remote delete that follow the commit are retried from memory at the next drain; after a crash the redelivered notification only deletes its capture and sends the receipt.
- Rejections (`HISTORY_LIMIT_REACHED`, `RECOVERY_BUFFER_FULL`, `NATIVE_CALL_FAILED`) are reported as informational events and never stop live reception.
- `Drain` first deletes, in one commit, the captures left by other accounts, which could never be completed.

All limits are in `history.DefaultLimits()`; the README documents them and the measured peaks.

### `internal/images` — private image files

Files: `service.go`, `budget.go`, `descriptor.go`, `file.go`, `fs.go`, `mime.go`, `errors.go`.

`Service` downloads, verifies, reuses and deletes image files in a private directory:

- Operations (download, delete, limit change) run **one at a time in admission order**; at most 64 can be queued. `Begin*` takes a queue position without waiting so native can release its thread.
- A global byte `budget` counts every file in the directory plus the active download, at the larger of its reservation and real size. Reducing the limit never deletes files.
- `limitedFile` bounds every write path (`Write`, `WriteAt`, `Truncate`, `Allocate`); the declared length never widens the bound.
- The MIME type is sniffed from the file bytes; the descriptor's MIME is never trusted.
- A complete file is reused without network. Each download has a 60 s timeout.
- The network arrives through the `Network`/`Lease` interfaces, which `bridge` adapts from `connection.MediaLease`, so a download only publishes while its connection generation is alive.
- `FS` and `Clock` are injectable for failure tests.

### `internal` (root) — dependency probe

`probe.go` exposes `DependencyReady()`, used by `bridge.Probe` to prove the pinned whatsmeow client can be constructed on device without connecting.

## 4. Key flows

### 4.1 Live message, end to end

```mermaid
sequenceDiagram
  participant WA as WhatsApp
  participant WM as whatsmeow (patched)
  participant R as receive.Receiver
  participant S as protocolstore.Store
  participant N as Native container
  participant JS as App (JS)

  WA->>WM: encrypted message
  WM->>R: PreDecrypt(info, node)
  R->>S: CaptureReceive (copy encrypted children)
  WM->>S: DoDecryptionTxn { Signal changes + build() }
  S->>N: ApplyChanges(protocolChanges + inboxInserts)
  N-->>S: durable revision, inboxBytes
  WM->>R: Handle(event)
  R-->>WM: true
  WM->>WA: ACK
  JS->>N: readInbox / deleteInboxEntries (later, own schedule)
```

The ACK follows the native commit, not the app's. A crash before the commit makes WhatsApp redeliver the message; a crash after it leaves the entry in the inbox for the app to drain. The app deduplicates by `message.id`.

### 4.2 Opening a session

1. Native opens the container and calls `OpenConnection(storage, sink, generationId, accountId, readBytes, newBytes)`:
   - with an empty `accountId`, a first-link device is created in memory (QR linking);
   - otherwise the store is opened and the device restored from the `device` record.
2. `Connect()` starts the first attempt. The `connected` event carries the account's LID (`accountId`), and `ConnectedAccount()` answers it to a caller that arrives later; the app compares it with a chat's account before offering to send.

### 4.3 Capacity pause

When an admission does not fit the free inbox bytes, `Finished` receives `BUFFER_FULL` with the needed size and calls `Hooks.Capacity`. The controller pauses (publishes `RECOVERY_BUFFER_FULL`, state `disconnected`, request kept) and `pauseUntilRoom` waits on `AwaitCapacity`. When native deletes entries it calls `InboxBytesChanged(bytes)`; once the entry would fit, `ResumeCapacity` runs, `bridge` reopens the store from the last confirmed revision and a new attempt starts. An entry larger than the whole inbox budget stops reception instead. A history batch waits the same way, without pausing the connection.

### 4.4 Logout

`ConnectionSession.Logout()` stops reception and asks WhatsApp to unlink within 15 s. It returns `""` (confirmed), `REMOTE_LOGOUT_UNCONFIRMED`, or a storage code (nothing was retired). Native then retires the session and its key. Logout touches neither the inbox nor the captures: inbox entries of the old account stay for the app to drain, and the next session's history processor deletes the foreign captures.

### 4.5 Sending a text

The app asks `CreateOutgoingMessage` for an identity, stores it and calls `SendText`. The controller checks the connected account, whatsmeow encrypts for every device under the session lock, a hook marks the moment the frame is handed to the socket (slightly early: a failure between the mark and the write ends in doubt although nothing left, which is the safe side, since a retry keeps the identity) and the answer of WhatsApp gives the outcome. A later delivery receipt reaches the app through the inbox.

## 5. Native storage

Kotlin and Swift keep the session, the inbox, the history captures and control metadata in one native SQLite database per installation, `whatsapp/state.db` (`StateDatabase.kt`, `StateDatabase.swift`), written only through `NativeStateStore`. The app's own messages live in a different database, `yoyos-whatsapp.db`, owned by the JavaScript feature.

- **Every publication is one SQLite transaction.** `ApplyChanges` inserts inbox entries and captures, deletes captures and updates the session together; deleting inbox entries touches neither the session nor Go. Reason: the cost of a commit must not grow with the session or the inbox.
- **The inbox entry is durable no later than the session that decrypted the message.** If the session advanced without the entry, the message would be lost; an entry without its session advance is only redelivered by WhatsApp and deduplicated by `message.id`.
- **Encryption.** The session is sealed with `K_session`. Each inbox entry and capture is sealed in software with AES-256-GCM under one random data key per installation, stored in `meta` wrapped by the recovery key (Android Keystore or iOS Keychain) and unwrapped once per process. Reason: one Keystore operation per row made opening a store with thousands of entries take minutes. The additional data binds a row to the store and to its position (`wa-inbox:v1`, store ID and sequence; `wa-capture:v1`, store ID and capture ID). An entry costs its payload plus 28 bytes. Only IDs, revisions, options and the Android service intent are stored in clear. The recovery key and the data key survive logout so old inbox entries stay readable.
- **Schema.** `meta` also holds `inbox_bytes` and `next_sequence`; `inbox` is `(sequence, size, nonce, ciphertext)` and `history_capture` is `(capture_id, sequence, account_id, nonce, ciphertext)`. Native assigns `sequence` inside the inserting transaction, so order is arrival in the inbox, and keeps `inbox_bytes` in the same transaction as every insert and delete.
- **Reading is indexed and bounded.** `readInbox(limit)` is `ORDER BY sequence LIMIT ?` with `1 ≤ limit ≤ 100`; `deleteInboxEntries` removes 1 to 100 sequences in one transaction, accepts absent ones, and afterwards tells Go the new `inbox_bytes`. Opening a store reads `meta` and `session` only, never an inbox or capture row, and the inbox is never cached, so the cost of a read, a delete or an open does not depend on how many entries wait. Native does not parse payloads; `client.ts` validates every payload with strict Zod schemas and a payload that fails becomes an `unreadable` entry.
- **`inboxChanged`** is emitted after a commit that inserted inbox rows, coalesced, with no payload.
- **Logout and QR linking** change only the session table, the session key and the session fields of `meta`: the inbox, the captures, the byte counter, the sequence counter and the data key stay.
- **Module queues.** No module function runs on Expo's shared `AsyncFunctionQueue`: Android uses its own serial dispatchers (connection functions apart from inbox functions, because `connect` and `logout` can wait up to 15 s), so WhatsApp work never blocks `SecureStore`, orders or sign-out. Sending has a queue of its own, so a slow send delays neither reception nor the connection.
- **No migration of earlier formats.** A `state.db` in the first format (no `user_version`, a `pending` table) is discarded on open and the seller links again by QR; any other unknown version is kept and fails instead of being discarded. Reason: no installation holds data worth converting.
- **iOS.** The Swift native module still uses the previous storage and delivery API (pending queue, `confirmMessageStored`); the inbox, the data key and the module queue exist on Android only. The Go library and `client.ts` already speak the inbox contract.
- **Rollback journal, not WAL**, with `synchronous = FULL` and `secure_delete = ON`: one file plus its journal, and a returned `COMMIT` is durable.
- **Corruption is never recreated as empty.** A corrupt database, a tampered row or a missing key fails with `SESSION_STATE_INVALID` and the file is kept.

Rejected alternatives:

- *The inbox in the app's database (`yoyos-whatsapp.db`):* Go needs a synchronous, durable answer inside the decryption transaction, JavaScript may not be running (Android receives with the app minimized) and the inbox holds decrypted plaintext that must be sealed with native keys.
- *A separate Go callback to insert inbox entries:* Go would have to order and recover two writes in two stores, with no benefit.
- *One encrypted file per entry:* it would need versioned files and orphan cleanup; one transaction covers both.

## 6. Concurrency model

- **Locks are never held across native calls that can block on Go, nor across waits.** The controller builds transports outside its lock; history capacity waits hold no store or writer lock.
- **Single goroutines own ordered work:** the controller's event delivery goroutine, the history processor's run loop, and the image service's ordered queue.
- **Receive-goroutine safety.** Stopping the whatsmeow client waits for its handler queue, so decisions made from inside a handler (pause, stop) run on separate goroutines (`callAsync`).
- **Generations and tokens** replace cancellation flags: stale work checks its generation (controller) or token (consumer) and discards itself.
- The Signal sessions have one lock shared by decryption and sending, taken before the store's own lock.
- Wakeups use channels and condition variables; nothing polls.

## 7. Patched whatsmeow

The library depends on a pinned whatsmeow revision (`v0.0.0-20261006124319-9399289b022b`) plus four patches in `apps/mobile/modules/whatsapp/patches/`:

| Patch | Adds |
| --- | --- |
| `pre-decrypt-context.patch` | `PreDecryptMessage` and `MessageReceiveFinished` hooks, a single decryption transaction covering app-state and recovery writes, `store.ErrLocalStorage`, buffered-event and precommitted-protocol support. |
| `wa05-socket-ownership.patch` | Socket identity for handlers (`CurrentSocketID`), so late handlers of a closed socket cannot act on a new one. |
| `wa08-history-batch.patch` | `WithMediaDownloadLimit` (bytes actually received decide), `StageHistorySync` to apply history protocol effects inside a transaction, and manual history flags. |
| `send-text.patch` | A hook right before the message frame is sent (`WithMessageFrameHook`), a refusal to send a message that no device of the recipient could be encrypted for, WhatsApp's error code in the send response, and the session lock (`SessionLocker`) around the encryption of outgoing messages and retries. |

Because of these patches, **do not run `go test` or `go vet` directly in `go/`**: `protocolstore` does not compile against the unpatched module in Go's cache. Use the scripts below, which apply the patches to a temporary copy.

## 8. Build and test

From the repository root:

```sh
cd apps/mobile/modules/whatsapp
./scripts/prepare-go-dependencies.sh   # explicit, pinned dependency setup
sh scripts/test-go.sh                  # go test -race ./..., go vet, patched whatsmeow tests
./scripts/build-go.sh android|ios|all  # gomobile bind → WhatsAppGo.aar / WhatsAppGo.xcframework
sh scripts/measure-go.sh               # Go-side cost snapshot (MEASUREMENTS.json)
```

- Builds use `GOTOOLCHAIN=local` and `GOPROXY=off`; they never upgrade dependencies or install SDKs.
- Android binds `arm64-v8a` and `x86_64` with Java prefix `expo.modules.whatsapp.go`; iOS binds device arm64 and simulator arm64/amd64 with Objective-C prefix `YYWhatsAppGo`.
- The Android libraries are linked with `-Wl,-z,max-page-size=16384`, which Play requires, and `build-go.sh` publishes no `.aar` whose libraries are not aligned. It needs Node, for `apps/mobile/release/check-release.js`.
- Any change to Go, a patch or a binding requires rebuilding the artifacts and the app; Expo Go cannot load the module.

Testing conventions inside the module:

- Tests are colocated (`*_test.go`). Fakes replace the transport (`fakewa_test.go`), the native container, the clock and the filesystem.
- `bridge/security_test.go` checks that errors and panics carrying sensitive data never reach events or results, and that Go sources contain no logging.
- `bridge/binding_names_test.go` guards names that would collide with generated Java/Objective-C methods.

## 9. Inbox payload contract

Go writes the inbox payloads and `client.ts` parses them, with no compiler between them, and a strict schema turns any drift into `unreadable` entries that the app deletes. One golden fixture per payload kind (text, image with caption, unknown date, unresolved message, identity mappings, contact profiles, message delivery, and the `completeMessages` request and response) is committed in `apps/mobile/modules/whatsapp/contract-fixtures/inbox-v2/`. Go generates them deterministically from synthetic events (fixed clock, IDs and keys; JSON encoded from structs, never maps) and its test fails when its output differs; `inbox-contract.fixtures.test.ts` parses each with `parseInboxEntry` or `parseCompletedMessages` and rejects `unreadable`. A payload change regenerates the fixtures and keeps the TypeScript test green in the same change.

## 10. Extending the library

- **New public operation:** add it to `bridge` using gomobile-friendly types, return a public code (never a Go `error` with details), and update `types.ts`, `client.ts` and the native modules together. The public method set is pinned by `wa14.contract.test.ts`.
- **New persisted protocol data:** add a record type to `protocolstate` (key components, versioned value, validation), implement the store method in `protocolstore`, and update the native writer's validation.
- **New message type:** extend `normalization` and the identity classification; check its cost against the recovery budget and the history limits.
- **New failure mode:** define an internal code, map it in `bridge.publicCode`, and decide whether it stops reception (`FailLocal`), pauses it (`PauseForCapacity`) or is informational (`Notify`).
- Keep the invariants: **nothing is acknowledged to WhatsApp before its content and the Signal changes that decrypted it are durable in the native inbox, nothing is committed partially, and the cost of a commit, a read or a delete does not depend on how many entries wait.**
