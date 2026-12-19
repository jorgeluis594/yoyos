# WhatsApp double bridge: technical design

**Status:** design closed, pending implementation. Architecture gate approved it in round 2 after one blocker in round 1 (`IDENTITY_UNAVAILABLE` scope); its question was decided by the gate and the founder confirms it in the final pull request (see «Questions decided by the review gate»). Based on [whatsapp-double-bridge.md](whatsapp-double-bridge.md) (founder request, internal structural change, no product phase). Base: `whatsapp-double-bridge` at `e97b5637` (main at `c6615fa9` plus the request).

> **Founder decisions after the gate (2026-12-19), override the sections below:** (1) No legacy migration: there are no users yet, so every legacy upgrade of `state.db` (UpgradeLegacyEntries, conversion of pending rows and v1 history captures, the background upgrade job, its tests) is removed. A store in the old format is discarded and the seller links again by QR. (2) iOS (T4) is deferred out of this branch.

## 1. Technical goal

Reception keeps its guarantees (atomic session + content commit, at-least-once, idempotent by `message.id`) but the per-message cost stops depending on how many entries wait. Go only speaks WhatsApp: it decrypts, normalizes and hands each result to a native inbox in the same SQLite transaction as the Signal changes, then sends the ACK. Kotlin and Swift keep that inbox as a dumb, indexed, sealed table read and deleted in batches of 100. TypeScript drains it when JavaScript is alive, decides everything (pending LID resolution, placement under a link, sync to core) and deletes the batch only after its own commit.

```text
WhatsApp ─▶ Go (whatsmeow: Signal, decrypt, normalize, history inflate)
              │ ApplyChanges v2 { protocolChanges + inboxInserts + captureInserts/Deletes }   one SQLite txn
              ▼
           Kotlin/Swift state.db ── meta, session (K_session), inbox (data key), history_capture
              │ inboxChanged (no payload)          ▲ readInbox(100) / deleteInboxEntries(ids) on the module's own queue
              ▼                                    │
           TypeScript drainInbox ─▶ yoyos-whatsapp.db (messages, pending identities, identity mappings) ─▶ sync to core (unchanged)
              │ ACK already sent by Go once the inbox commit was durable
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Scope | Mobile only: Go library, Android and iOS native module, the module's TypeScript client and `apps/mobile/src/features/whatsapp`. Core, `shared/contracts/whatsapp-messages.ts` and `POST /api/messages` do not change. |
| When WhatsApp gets the ACK | Once the decryption transaction (Signal changes + inbox entry) is durable in `state.db`. It no longer waits for JavaScript. Content without a chat LID is ACKed too: it waits in the inbox, then in TypeScript, not on WhatsApp's server. This replaces the recorded decision «ACK only after `confirmMessageStored`»; the founder request («persists … in one transaction before Go sends the ACK») is the new rule. |
| Go | Keeps connection, QR linking, Signal, decryption, normalization, history download/inflate/decode, image download, and the inbox byte budget decision (whether to admit, wait or refuse, which decides the ACK). Keeps no queue, no delivery coordinator, no identity service and reads no inbox entry. |
| Native | Stores, reads the next N entries in order, deletes ids. Never loads, validates or serializes the whole inbox. Does not parse entry payloads. Runs every module function on its own serial queue, never on Expo's shared `AsyncFunctionQueue`. |
| TypeScript | Owns delivery to the app: parse entries, place messages under links, store them once, keep unresolved messages and PN→LID mappings, resolve them, delete the inbox batch, wake sync. |
| Inbox entry kinds | `message` (public `ReceivedMessage`), `unresolvedMessage` (no chat LID yet: account, phone JID, protocol message ID and an opaque Go `draft`), `identityMappings` (verified PN→LID pairs of one account, at most 500 per entry). |
| Who builds the message ID and image reference of a late-resolved message | Go, through the pure function `completeMessages(draft, chatId)`. Reason: `wa-message:v1:` IDs and `wa-image:v1:` descriptors (which embed the message ID and the media key) keep a single encoder. TypeScript decides when and with which LID. |
| Where mappings live | Go emits every verified mapping it commits to its session as an `identityMappings` inbox entry in the same transaction. TypeScript keeps them in `whatsapp_identity_mappings` (per account) and resolves against that table, so a mapping drained before its message still resolves it. |
| Batch size | 100 entries per read and per delete (initial value, adjustable constant `INBOX_BATCH_SIZE` in the feature). Native refuses more than 100. |
| Inbox capacity | `maxRecoveryBufferBytes` (10 MiB, `EXPO_PUBLIC_WHATSAPP_RECOVERY_BUFFER_MIB`) becomes the inbox byte limit. A full inbox pauses reception (`RECOVERY_BUFFER_FULL`, request kept) until TypeScript deletes entries. Names of the option, variable and code stay. |
| Row sealing | One random 256-bit data key per installation, wrapped by the existing recovery Keystore/Keychain key and stored in `meta`. Unwrapped once per process; rows are sealed with AES-GCM in software. The session keeps its own `K_session` sealing. |
| History captures | A decrypted history notification is protocol state Go still needs: it goes to a separate native table `history_capture`, inserted in the decryption transaction and deleted in the same transaction that admits its batch. It never reaches TypeScript. |
| Upgrade of existing `state.db` | Schema v2 is created at open in one short transaction; the session is untouched, so linked devices reconnect without a QR. Legacy `pending` rows are converted in the background, 100 per transaction, through the pure Go function `upgradeLegacyEntries`. Then mappings already in the session are emitted once (`mappingsFromSession`). |
| JavaScript not running | The Android foreground service keeps receiving into the inbox; nothing is drained until the app's JavaScript starts. |
| `IDENTITY_UNAVAILABLE` notice | Derived in TypeScript and scoped like today: it counts only the pending identities of the account of the active link (none while there is no active link or it has no account yet). Pending identities of an unlinked account stay stored but never show the notice. Go no longer emits it. |
| Inbox payload contract | One golden fixture per payload kind, generated by Go and parsed by `client.ts` in CI (§8.1), so a drift between Go's JSON and the Zod schema fails a test instead of turning real messages into `unreadable` entries that get deleted. |
| iOS | Same storage change in Swift (`StateDatabase.swift`, `NativeStateStore.swift`, `WhatsAppModule.swift`) in its own task. |
| No production data | Repository memory: no customers yet; the upgrade exists only because the founder asked that linked devices keep working. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Delivery coordinator | `apps/mobile/modules/whatsapp/go/internal/delivery/coordinator.go` | Single in-flight delivery; after each `Confirm`, `step` calls `ledger.Pending()`, which reads the whole queue. `AwaitCapacity` and `stillPending` read it too. Removed. |
| Ledger | `go/internal/protocolstore/ledger.go` | `Pending()` = `ReadPending` JSON of every entry, validated and sorted in Go; `Retire(id)`. Removed. |
| Live receive | `go/internal/receive/receiver.go` | `Handle` finds the entry by scanning `Pending()`, then blocks in `coordinator.Await` until JavaScript confirms; withholds the ACK for `pendingLid`. Simplified. |
| Pending insert | `go/internal/protocolstore/receive.go` (`prepareBufferedEvent`), `store.go` (`PendingInsert`, `ApplyRequest`, `PublishPendingIdentities`) | Inserts carry `recovery` (plaintext, metadata) and `identityState`. Replaced by inbox inserts. |
| Buffered events | `go/internal/protocolstore/recovery.go` (`GetBufferedEvent`, `DeleteOldBufferedHashes`) | Scan every pending entry for ciphertext hashes. Simplified. |
| Identity | `go/internal/identity/{resolver,service}.go` | Re-reads all pending entries to resolve `pendingLid` from session mappings. Removed; `classify.go` stays for normalization. |
| History | `go/internal/history/processor.go`, `go/internal/protocolstore/history.go` | Captures are pending entries nobody delivers; `next`, `retireCaptures` read the whole queue; capture retired after the batch in a second write. Changed. |
| Budget | `go/internal/protocolstore/budget.go` | `EntrySize` with identity reserve; `UsedBytes` sums the whole queue. Changed. |
| Bridge | `go/bridge/{bridge,delivery,connection,identity}.go` | `DeliverySession`, `OpenDelivery`, `OpenConnectionWithDelivery`, `DeliveryStorage`, `DeliveryEvents`. Changed. |
| Native store (Android) | `android/src/main/java/expo/modules/whatsapp/NativeStateStore.kt`, `StateDatabase.kt` | Whole state (session + every pending entry, unsealed) cached as one JSON snapshot; open unseals every row with one Keystore operation each; `readPending` returns all. Tables `meta`, `session`, `pending`. Changed. |
| Native store (iOS) | `ios/Storage/NativeStateStore.swift`, `StateDatabase.swift` | Same model, CryptoKit with Keychain keys. Changed. |
| Expo module | `android/.../WhatsAppModule.kt`, `ios/WhatsAppModule.swift` | `AsyncFunction`s run on Expo's shared queue except `downloadImage`/`deleteDownloadedImage` (`Coroutine`). Events `qr`, `connectionChanged`, `messageReceived`, `error`; functions `confirmMessageStored`, `setMessageConsumer`, `removeMessageConsumer`. Changed. |
| Android service | `WhatsAppService.kt`, `ReceiveServicePolicy.kt` | Foreground service keeps the client without JavaScript; `INFORMATIONAL_ERRORS` lists `IDENTITY_UNAVAILABLE`. Kept; the list loses that code. |
| TS client | `apps/mobile/modules/whatsapp/{types,client}.ts`, `wa14.contract.test.ts` | Zod/Result client; pins the public method set. Changed. |
| Receive use case | `apps/mobile/src/features/whatsapp/application/receive-message.ts` | One message per event: `links.all()`, `saveOnce` (own transaction), `confirmMessageStored`. Replaced by `drainInbox`. |
| Lifecycle | `application/reception-lifecycle.ts` | Subscribes `messageReceived`; `informationalErrorCodes`. Changed. |
| Local database | `infrastructure/local-database.ts` (schema v4), `sqlite-message-store.ts` (`saveOnce` with link claim) | SQLCipher, key in SecureStore. v5 adds two tables. |
| Composition | `src/composition/whatsapp-runtime.ts`, `src/features/whatsapp/composition.ts` | Gateway passes `confirmMessageStored`. Changed. |
| Domain IDs | `domain/ids.ts` (`DeliveryId`), `domain/inbound-message.ts` (`fromReceivedMessage`), `domain/link.ts` (`assignLink`) | Reused; `DeliveryId` removed. |
| Sync to core | `application/sync-messages.ts`, `domain/sync-policy.ts`, `POST /api/messages` | Unchanged. |
| Memory: `protocolstore.Queue` (2026-10-21) | Not on `main` (verified: no `Queue` in `go/internal/protocolstore`). | Superseded by this design: Go keeps no queue. Its rule «per-message cost independent of the pending count» stays and is the acceptance here. |
| Memory: history cutoff before the QR link (founder decision 2026-10-21, «never import messages from before the QR link») | Not on `main`: no `EnsureLink`, `linkedAtSeconds` or cutoff in `go/`; `docs/whatsapp.md` says history has no age filter. The memory describes it as implemented and is stale. | Unchanged by this design: history keeps today's behavior. The decision is left for its own task (see «Deferred items»); the founder confirms in the final pull request. |

## 4. Gaps this design closes

1. Every delivery and several Go paths read and parse the whole pending queue (closed in §5.1, §5.2, §7).
2. App start unseals every pending row with one Keystore operation each (§7.3).
3. WhatsApp module work blocks Expo's shared queue and with it SecureStore, orders and sign-out (§10.1).
4. The ACK waits for JavaScript, so reception stalls whenever JavaScript is slow or absent (§5.1).
5. Business logic (identity resolution, delivery order, consumer handling) lives in Go (§5.3, §5.4).
6. Existing `state.db` files need a path to the new schema without losing the session or pending messages (§7.4).

## 5. Use cases

### 5.1 Receive a live message (Go, changed)

Flow inside `DoDecryptionTxn` (unchanged hooks):
1. `PreDecrypt` captures encrypted children (unchanged).
2. `prepareBufferedEvent` classifies and normalizes (`identity.Classify`, unchanged rules): `resolved` → `message` entry; `pendingLid` → `unresolvedMessage` entry; `historyNotification` → `history_capture` insert; `excluded` → retry-hash only.
3. Mapping writes staged in the same transaction (`PutLIDMapping`, `PutManyLIDMappings`) add one `identityMappings` entry per 500 new pairs.
4. Budget: `Decide(limit, inboxBytes, sizes...)`; `Wait` → `BufferFull` (pause), `Reject` → oversize stop (unchanged semantics).
5. Commit: one `ApplyChanges` v2; the response carries the new `inboxBytes`.
6. `Handle` returns `true` (ACK) for any message whose transaction committed; it no longer looks up or waits for anything. A failed commit keeps returning `false` (no ACK) as today.

Errors: unchanged internal codes (`BufferFull`, `StorageFailed`, `UncertainCommit` …) mapped by `bridge.publicCode`.

### 5.2 Admit a history batch (Go, changed)

1. `Processor.next` calls `ReadHistoryCaptures({limit: 16})` (ordered by `sequence`); captures of other accounts are deleted in one `ApplyChanges` with `captureDeletes` (replaces `RetireCaptures` over the ledger).
2. Fetch, inflate, decode, prepare (unchanged bounds).
3. Capacity: `Decide(limit, inboxBytes, sizes...)`; on `Wait` the processor waits on `inboxBytesChanged` (channel closed by `InboxBytesChanged`), never polls, holds no lock.
4. `AdmitHistoryBatch`: protocol effects + all inbox inserts (messages, unresolved messages, mapping entries) + batch marker + `captureDeletes: [captureId]` in one commit. The second write that retired the capture disappears.
5. Receipt and remote delete as today.

### 5.3 `drainInbox` (TypeScript, new, `features/whatsapp/application/drain-inbox.ts`)

```ts
export type DrainInboxOutcome = Readonly<{ read: number; stored: number; duplicates: number; unresolved: number; skipped: number; more: boolean }>;
export type DrainInboxError = StoreError | WhatsAppError;
export type DrainInboxDependencies = Readonly<{
  inbox: Pick<WhatsAppGateway, "readInbox" | "deleteInboxEntries">;
  links: Pick<LinkStore, "all">;
  store: Pick<MessageStore, "saveInboxBatch">;
  resolveIdentities: () => Promise<Result<ResolveIdentitiesOutcome, ResolveIdentitiesError>>;
  now: Clock;
  wakeSync: () => void;
}>;
export async function drainInbox(deps: DrainInboxDependencies): Promise<Result<DrainInboxOutcome, DrainInboxError>>
```

Input: none (the batch size is the constant `INBOX_BATCH_SIZE = 100`). Access: the device; no company check here, exactly like today's receive path (placement under links decides; sync checks the session's company).

1. `readInbox(100)`; empty → `ok({ read: 0, …, more: false })`.
2. Map each entry to the domain (`fromInboxEntry`): `message` → `InboundMessage` via `fromReceivedMessage`; `unresolvedMessage` → `UnresolvedInboundMessage`; `identityMappings` → `IdentityMapping[]`; `unreadable` or a domain parse failure (`EMPTY_MESSAGE`, `INVALID_ID`) → skipped (counted, deleted). Reason: an entry that can never be valid would block the inbox forever.
3. `links.all()` once; `placementsByAccount` (pure, `domain/link.ts`): one `Placement` per account in the batch with `claim: true` only for the account that claims the active link.
4. `store.saveInboxBatch({ messages, unresolved, mappings }, placements, now)`: one local transaction (§11).
5. `deleteInboxEntries(sequences of the whole batch)`. A failure returns the error; the next drain reads the same entries and stores them as duplicates.
6. `stored > 0` with a pending sync → `wakeSync()`.
7. `unresolved > 0` or `mappings > 0` → `resolveIdentities()`; its error is returned after the delete succeeded (the batch is safe in the local database).
8. `more = read === 100`.

Errors: `LOCAL_STORAGE_FAILED` (nothing deleted), `WhatsAppError` from read or delete.

### 5.4 `resolvePendingIdentities` (TypeScript, new, `application/resolve-pending-identities.ts`)

```ts
export type ResolveIdentitiesOutcome = Readonly<{ resolved: number; dropped: number; remaining: number }>;
export type ResolveIdentitiesError = StoreError | WhatsAppError;
export type ResolveIdentitiesDependencies = Readonly<{
  store: Pick<MessageStore, "nextResolvable" | "saveResolved" | "countPendingIdentities">; // countPendingIdentities(accountId)
  links: Pick<LinkStore, "all">;
  whatsapp: Pick<WhatsAppGateway, "completeMessages">;
  now: Clock;
  wakeSync: () => void;
}>;
```

1. `store.nextResolvable(100)`: pending identities joined with a mapping of the same account and phone (index lookup).
2. None → `ok({ resolved: 0, dropped: 0, remaining })`, where `remaining` is `countPendingIdentities(accountId)` for the account of the active link (`links.all()`), or 0 when there is no active link or it has no account yet. Pending identities of other accounts are never counted.
3. `completeMessages([{ draft, chatId: mapping.lid }])` → one `ReceivedMessage | null` per item. `null` (draft rejected by Go) → dropped.
4. `fromReceivedMessage` each; failures → dropped.
5. `store.saveResolved(resolved, dropped keys, placements, now)`: one transaction that saves each message once by `message.id` and deletes the resolved and dropped pending rows.
6. Repeat from 1 while a full page came back; then `wakeSync()` if anything was stored, and compute `remaining` as in step 2.

Runs after a drain that brought unresolved messages or mappings, and once when reception starts (it covers a crash between steps). Never expires a pending identity.

### 5.5 Lifecycle (changed, `application/reception-lifecycle.ts`)

- Subscribes `inboxChanged` instead of `messageReceived`. A single-flight drainer: one `drainInbox` at a time; an `inboxChanged` during a run sets `again`; when `more` or `again`, the next run is scheduled through the existing `schedule(0, …)` port so the JavaScript thread yields between batches.
- Drains once on `start()` (entries left while JavaScript was not running) and runs `resolvePendingIdentities` once.
- `IDENTITY_UNAVAILABLE` notice: published when an outcome reports `remaining > 0` (pending identities of the active link's account only) and the notice was not already shown; cleared when `remaining` reaches 0. The hooks that re-evaluate it after a link change are the lifecycle's own `stop()` and `start()`: `unlinkAccount` calls `reception.logout`, whose `stop()` already publishes `notice: null`, and `linkAccount` calls `reception.start`, which runs `resolvePendingIdentities` once and so recounts for the new active link (0 until its first message claims an account). Every later drain and resolution recounts again. So unlinking an account with an unresolved message and linking another never leaves the notice on; no extra subscription to the link store is added.
- `stop()` cancels the scheduled run; a run in flight finishes its batch (it never leaves a half-applied batch: the local commit is atomic and the delete is idempotent).

### 5.6 Upgrade an existing `state.db` (native + pure Go, new)

See §7.4. No use case in TypeScript: the drain simply finds converted entries.

### 5.7 Removed

`receiveMessage`, `confirmMessageStored`, `setMessageConsumer`/`removeMessageConsumer`, the `messageReceived` event, `delivery.Coordinator`, `protocolstore.Ledger`, `identity.Service`/`Resolve`, `DeliverySession`/`OpenDelivery`, `PublishPendingIdentities`, `RetirePending`/`ReadPending`.

## 6. Domain and typing

| Type | Where | Why it exists |
| --- | --- | --- |
| `InboxEntry` | `modules/whatsapp/types.ts` | Native module output; replaces the `messageReceived` event payload. |
| `UnresolvedMessage` | `modules/whatsapp/types.ts` | Content with no chat LID; `ReceivedMessage` requires `id` and `chatId`, which do not exist yet. |
| `UnresolvedInboundMessage` | `features/whatsapp/domain/inbound-message.ts` | Domain form with branded ids (`WhatsAppAccountId`, `PhoneId`, `ProtocolMessageId`) and the opaque `MessageDraft`. |
| `IdentityMapping` | `features/whatsapp/domain/identity.ts` | `{ accountId, phoneId, chatId }`; the stored correspondence TypeScript resolves with. |
| `PhoneId` (brand, `parsePhoneId`: `^[0-9]+@s\.whatsapp\.net$`) | `domain/ids.ts` | Lookup key only; never shown, never synced, never identifies a chat (rule kept from `docs/whatsapp.md`). |
| `MessageDraft` (brand, `parseMessageDraft`: `^wa-draft:v1:[A-Za-z0-9_-]+$`, at most 64 KiB) | `domain/ids.ts` | Opaque Go content; TypeScript never reads inside it. |
| `InboxSequence` (brand, positive safe integer) | `domain/ids.ts` | Identifies an inbox entry to delete; replaces `DeliveryId`. |
| `InboxBatch` | `application/ports.ts` | `{ messages: InboundMessage[]; unresolved: UnresolvedInboundMessage[]; mappings: IdentityMapping[] }`, the write of one drain. |

Module types (`modules/whatsapp/types.ts`):

```ts
export type UnresolvedMessage = { accountId: string; phoneId: string; whatsappMessageId: string; draft: string };
export type IdentityMappingPair = { phoneId: string; lid: string };
export type InboxEntry =
  | { sequence: number; kind: "message"; message: ReceivedMessage }
  | { sequence: number; kind: "unresolvedMessage"; message: UnresolvedMessage }
  | { sequence: number; kind: "identityMappings"; accountId: string; mappings: readonly IdentityMappingPair[] }
  | { sequence: number; kind: "unreadable" };
export type WhatsAppEvents = {
  qr: { value: string; expiresAt: number };
  connectionChanged: { state: ConnectionState };
  inboxChanged: Record<string, never>;
  error: WhatsAppError;
};
// WhatsAppClient: confirmMessageStored removed; added:
readInbox(limit: number): Promise<Result<readonly InboxEntry[], WhatsAppError>>;
deleteInboxEntries(sequences: readonly number[]): Promise<Result<void, WhatsAppError>>;
completeMessages(items: readonly { draft: string; chatId: string }[]): Promise<Result<readonly (ReceivedMessage | null)[], WhatsAppError>>;
```

`WhatsAppErrorCode` keeps its 19 codes. `limit` and array sizes outside 1..100 → `INVALID_INPUT` without a native call.

| Layer | Types and authority |
| --- | --- |
| Go | Normalized message JSON, draft encoding, message ID and image descriptor encoding, budget decision. |
| Native | Sequence, size, sealing; no payload schema. |
| `client.ts` | Zod parse of every payload (strict objects, `contractVersion: 2`); a payload that fails becomes `unreadable`. |
| Domain (feature) | Branded ids, link placement, which messages are stored, resolved or dropped. |

## 7. Persistence

### 7.1 Native `state.db` schema v2 (Android and iOS, same tables)

```sql
-- meta gains:
ALTER TABLE meta ADD COLUMN inbox_bytes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE meta ADD COLUMN next_sequence INTEGER NOT NULL DEFAULT 1;
ALTER TABLE meta ADD COLUMN data_key BLOB;              -- data key wrapped by the recovery key (nonce || ciphertext || tag)
CREATE TABLE inbox (sequence INTEGER PRIMARY KEY, size INTEGER NOT NULL CHECK (size > 0), nonce BLOB NOT NULL, ciphertext BLOB NOT NULL);
CREATE TABLE history_capture (capture_id TEXT PRIMARY KEY, sequence INTEGER NOT NULL UNIQUE, account_id TEXT NOT NULL, nonce BLOB NOT NULL, ciphertext BLOB NOT NULL);
PRAGMA user_version = 2;
```

- `sequence` is assigned by native from `meta.next_sequence` inside the inserting transaction; order = arrival in the inbox. Reads are `SELECT … FROM inbox ORDER BY sequence LIMIT ?` (primary key).
- `size` = payload bytes + 28 (nonce and tag). `meta.inbox_bytes` is updated in the same transaction as every insert and delete. Go computes the same formula before committing.
- Sealing: AES-256-GCM with the data key, AAD = `"wa-inbox:v1\0" + storeId + "\0" + sequence` (`"wa-capture:v1\0" + storeId + "\0" + captureId` for captures). A tampered row fails the read with `SESSION_STATE_INVALID` and is never skipped silently by native.
- Rollback journal, `synchronous = FULL`, `secure_delete = ON`, corruption never recreated as empty: unchanged.
- The cached snapshot holds only session, options, Android service intent and `inbox_bytes`; inbox rows are never cached.
- `endSession` (logout, revocation) and `BeginFreshSession` (QR linking) change only the `session` table, the session key and the session fields of `meta`. They keep `inbox`, `history_capture`, `meta.inbox_bytes`, `meta.next_sequence` and `meta.data_key`, like `endSession` keeps the recovery key and the pending rows today: entries waiting from an earlier account stay readable and are drained normally.

### 7.2 Native operations

| Operation | Caller | Contract |
| --- | --- | --- |
| `ReadState(req)` | Go | v2: `{ revision, session, options, inboxBytes }`; no `pending`. |
| `ApplyChanges(req)` | Go | v2 request: `{ contractVersion: 2, generationId, accountId, expectedSessionRevision, protocolChanges, inboxInserts: [{ payload }], captureInserts: [{ captureId, accountId, payload }], captureDeletes: [captureId] }`. One transaction. Response `{ revision, inboxBytes }`. Validation of session records, generation, revision and account: unchanged. |
| `BeginFreshSession(req)` | Go | Unchanged. |
| `ReadHistoryCaptures(req)` | Go | `{ limit ≤ 16 }` → `{ captures: [{ captureId, accountId, payload }] }` ordered by `sequence`. |
| `readInbox(limit)` | JS | `1 ≤ limit ≤ 100` → `{ entries: [{ sequence, payload }] }`. No lock on the session. |
| `deleteInboxEntries(sequences)` | JS | 1..100 sequences; one transaction; absent ids succeed; updates `inbox_bytes`; after commit calls Go `ConnectionSession.InboxBytesChanged(inboxBytes)` when a session is open. The legacy upgrade calls it after each batch too (§11). |
| `completeMessages(request)` | JS | Passes the JSON string to the pure Go function and returns its JSON string. |
| `inboxChanged` event | native → JS | Emitted after a commit that inserted inbox rows, coalesced (at most one pending emission). No payload. |

Removed: `ReadPending`, `RetirePending`, `pendingInserts`, `pendingIdentityUpdates`, `validatePendingEntry`/`validateMessage` in native.

### 7.3 Opening

`open()` reads `meta` and `session` only: one Keystore/Keychain operation for the session key and one to unwrap the data key. No inbox or capture row is read at open. Creating a store generates the data key and writes it wrapped in the creating transaction.

### 7.4 Upgrade from v1 (Android and iOS)

1. At open, `user_version = 0` with a `pending` table → one transaction: the `ALTER`/`CREATE` of §7.1, generate and wrap the data key, `user_version = 2`. The `session` table and `K_session` are untouched.
2. Background, on the module's queue, while `pending` has rows: read the 100 oldest (`created_revision` numeric, then `created_ordinal`), unseal with the recovery key, call Go `UpgradeLegacyEntries(json)`, and in one transaction insert the returned inbox payloads and captures and delete those legacy rows; then call `InboxBytesChanged(inboxBytes)` when a session is open and emit `inboxChanged`.
3. When `pending` is empty: if a session exists, call Go `MappingsFromSession(sessionRecordsJson)` and insert its `identityMappings` payloads; then `DROP TABLE pending` in the same transaction.
4. A crash at any point repeats only the unfinished batch: conversion is a pure function of the legacy row, and an entry inserted twice is a duplicate TypeScript stores once.

`UpgradeLegacyEntries` (pure Go): `resolved` with `message` → `message` payload as is; real `pendingLid` → re-classified from its recovery plaintext without mappings → `unresolvedMessage`; history notification → capture with the same plaintext; anything unreadable → `[]` and the row is dropped (counted in the response, `droppedCount`).

One-time cost: about one Keystore operation per legacy row (≈ 85 s for the 6,800 rows measured), off every shared queue, while reception and the app keep working. Live entries received meanwhile get later sequences than the legacy rows still unconverted; TypeScript orders by its own arrival order, so a few old messages may appear after newer ones once.

### 7.5 Local `yoyos-whatsapp.db` schema v5

```sql
CREATE TABLE whatsapp_pending_identities (
  account_id TEXT NOT NULL, phone_id TEXT NOT NULL, whatsapp_message_id TEXT NOT NULL,
  draft TEXT NOT NULL, received_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, phone_id, whatsapp_message_id)
);
CREATE TABLE whatsapp_identity_mappings (
  account_id TEXT NOT NULL, phone_id TEXT NOT NULL, chat_id TEXT NOT NULL,
  PRIMARY KEY (account_id, phone_id)
);
PRAGMA user_version = 5;
```

Applied by `migrateWhatsAppDatabase` as one more atomic step (`upgradeToV5`). Rows are read with a Zod row schema; invalid stored data is `LOCAL_STORAGE_FAILED`, never skipped. A mapping is upserted (a newer verified mapping for the same phone replaces the old one). Pending identities never expire and survive logout and account change, like today's native `pendingLid` entries.

## 8. Contracts between applications

Core contracts do not change. The contract that changes is between Go, native and TypeScript inside the phone; its JSON payloads are versioned `contractVersion: 2`:

```ts
// Payloads Go writes into the inbox; client.ts parses them with z.strictObject.
const messagePayload = z.strictObject({ contractVersion: z.literal(2), kind: z.literal("message"), message: receivedMessageSchema });
const unresolvedPayload = z.strictObject({ contractVersion: z.literal(2), kind: z.literal("unresolvedMessage"),
  message: z.strictObject({ accountId: lid, phoneId: phone, whatsappMessageId: z.string().min(1), draft: draftSchema }) });
const mappingsPayload = z.strictObject({ contractVersion: z.literal(2), kind: z.literal("identityMappings"), accountId: lid,
  mappings: z.array(z.strictObject({ phoneId: phone, lid })).min(1).max(500) });
// completeMessages request/response (string JSON through native):
// { contractVersion: 2, items: [{ draft, chatId }] } → { contractVersion: 2, messages: (ReceivedMessage | null)[] } same length and order.
```

`receivedMessageSchema` is today's `ReceivedMessage` schema in `client.ts`, unchanged. Each side validates: Go validates drafts and LIDs in `CompleteMessages`; native validates sizes and limits only; `client.ts` validates every payload. `client.ts` exports `parseInboxEntry(sequence: number, payload: string): InboxEntry` and `parseCompletedMessages(json: string, count: number): (ReceivedMessage | null)[] | null`, the two functions the fixtures below are checked with.

### 8.1 Golden fixtures

The payloads cross from Go to TypeScript without a compiler in between, and a strict schema turns any drift into `unreadable` entries that are deleted. One fixture per payload kind pins them in CI:

| File (`apps/mobile/modules/whatsapp/contract-fixtures/inbox-v2/`) | Content |
| --- | --- |
| `message-text.json` | `message` payload of a live text message with timestamp. |
| `message-image.json` | `message` payload of an image with caption, MIME type, size and a full `wa-image:v1:` reference. |
| `message-unknown-date.json` | `message` payload without `timestamp`. |
| `unresolved-message.json` | `unresolvedMessage` payload with its draft. |
| `identity-mappings.json` | `identityMappings` payload with two pairs. |
| `complete-messages-request.json`, `complete-messages-response.json` | `completeMessages` request for the draft above plus one malformed draft, and Go's response (`[message, null]`). |

- Go generates them from synthetic whatsmeow events in `go/bridge/contract_fixtures_test.go`: a normal run fails when Go's output differs from the committed file; `-update` rewrites them. The generator is deterministic: fixed clock and timestamps, fixed account, chat and protocol IDs, fixed media key and hashes, no random nonce or delivery ID in any payload, and JSON encoded from structs (never from maps), so the `draft` and the `wa-image:v1:` reference come out byte for byte the same on every run. Owner: T1.
- `modules/whatsapp/inbox-contract.fixtures.test.ts` parses each file with `parseInboxEntry` or `parseCompletedMessages` and expects the declared kind, never `unreadable`. Owner: T2, run against the files T1 commits.
- Before T1 lands, T2 checks its parser in `client.test.ts` against inline payloads it writes from §8, and adds `inbox-contract.fixtures.test.ts` only when it rebases on the integration branch with T1's files. T2 never commits its own copies of the fixture files, so the branch holds one copy of the contract.
- Changing a payload means regenerating the fixtures in Go and keeping the TypeScript test green in the same pull request.

## 9. Events and cross-feature integration

No domain event changes. `message_created` in core and the sync worker are untouched. Inside the phone:

| Failure window | What happens | Effect for the seller |
| --- | --- | --- |
| Crash after the inbox commit, before the ACK | WhatsApp redelivers; the retry hash makes Go ACK without a second entry, or a second entry is stored and TypeScript drops it as a duplicate. | None. |
| JavaScript not running (service only) | Entries accumulate up to the byte limit; then `RECOVERY_BUFFER_FULL` pauses reception, WhatsApp keeps the rest. | Messages appear when the app opens. |
| Crash after the local commit, before `deleteInboxEntries` | Next drain re-reads the batch; `saveOnce` returns `duplicate`, pending identities and mappings are upserts. | None. |
| `deleteInboxEntries` fails | Error published as `lastError`; the next `inboxChanged` or start retries the same batch. | None. |
| Crash between storing a pending identity and resolving it | `resolvePendingIdentities` runs again at the next start or mapping. | Message appears later. |

## 10. Mobile

### 10.1 Native module (`modules/whatsapp`)

| File | Change |
| --- | --- |
| `android/.../WhatsAppModule.kt` | Every `AsyncFunction` is a `Coroutine` that runs on one dedicated single-thread dispatcher (`WhatsAppDispatcher`); none uses Expo's shared queue. Adds `readInbox`, `deleteInboxEntries`, `completeMessages`, event `inboxChanged`; removes `confirmMessageStored`, `setMessageConsumer`, `removeMessageConsumer`, `messageReceived`, `PublicDeliveryEvents`. Starts the legacy upgrade loop after `initialize`. |
| `android/.../NativeStateStore.kt`, `StateDatabase.kt` | §7. |
| `android/.../ReceiveServicePolicy.kt` | `INFORMATIONAL_ERRORS` without `IDENTITY_UNAVAILABLE`. |
| `ios/WhatsAppModule.swift` | Same functions and event; every function `.runOnQueue(whatsappQueue)` (one serial `DispatchQueue`). |
| `ios/Storage/NativeStateStore.swift`, `StateDatabase.swift` | §7. |
| `types.ts`, `client.ts` | §6, §8. `client.ts` checks limits before calling native and maps every payload to an `InboxEntry`. |

### 10.2 Feature (`src/features/whatsapp`)

| Layer | File | Change |
| --- | --- | --- |
| domain | `ids.ts` | Add `PhoneId`, `MessageDraft`, `InboxSequence`; remove `DeliveryId`. |
| domain | `inbound-message.ts` | Add `UnresolvedInboundMessage`, `fromUnresolvedMessage`. |
| domain | `identity.ts` (new) | `IdentityMapping`, `fromIdentityMappings`. |
| domain | `link.ts` | Add `placementsByAccount(links, accountIds)`, built on `assignLink`. |
| application | `drain-inbox.ts` (new), `resolve-pending-identities.ts` (new) | §5.3, §5.4. |
| application | `receive-message.ts` (+ test) | Deleted. |
| application | `message-changes.ts` | `withChangeNotifications` wraps `saveInboxBatch` and `saveResolved` instead of `saveOnce`: one notification per batch that stored at least one message (the conversation screens refresh once per batch, not per message). |
| application | `reception-lifecycle.ts` | §5.5. |
| application | `ports.ts` | `WhatsAppGateway` picks `readInbox`, `deleteInboxEntries`, `completeMessages` instead of `confirmMessageStored`; `MessageStore` adds `saveInboxBatch`, `nextResolvable`, `saveResolved`, `countPendingIdentities(accountId)`. |
| infrastructure | `local-database.ts` | v5 (§7.5). |
| infrastructure | `sqlite-message-store.ts` | The four new operations; `saveOnce` is removed (its callers were `receiveMessage` and the `message-changes` decorator) and its insert-once and claim statements are reused by `saveInboxBatch` and `saveResolved`. |
| composition | `features/whatsapp/composition.ts`, `src/composition/whatsapp-runtime.ts` | Wire the drainer and the new gateway methods. |

| Situation | Decision |
| --- | --- |
| A batch of 100 arrives while a drain runs | The flag `again` runs one more drain after the current one; no parallel drains. |
| 10,000 entries waiting | 100 drains of 100, each yielding to the JavaScript thread through `schedule(0)`. |
| Read fails | Error published; next `inboxChanged` or start retries. |
| An entry is `unreadable` | Deleted with its batch and counted in `skipped`. |

## 11. Transactions and concurrency

**Go commit (per live message or history batch):** native `GLOBAL_LOCK`, check generation, account and expected revision, insert inbox rows (sequence from `next_sequence`), insert/delete captures, update session, `inbox_bytes`, `next_sequence`, `revision`, commit. Go's cached `inbox_bytes` comes from its own commit responses and from `InboxBytesChanged`. Outside the legacy upgrade it can only be higher than the truth (TypeScript only deletes), so an admission decided on it never overfills the inbox. During the legacy upgrade native inserts converted rows Go did not commit: native calls `InboxBytesChanged(inboxBytes)` after each upgrade batch as well as after each delete, so Go's value is low by at most one upgrade batch (≤ 100 legacy entries) between that batch's commit and the call; an admission in that window can exceed the limit by that much, once, and the next commit response corrects the value. Accepted: it happens only during the one-time upgrade and reception then pauses until the inbox is drained.

**TypeScript `saveInboxBatch` (one SQLCipher transaction):**
1. Upsert every mapping of the batch.
2. For each account in the batch with `claim`: `UPDATE whatsapp_links SET account_id = ? WHERE id = ? AND (account_id IS NULL OR account_id = ?)` once; if it changes nothing, that account's messages of this batch are `orphan` (today's rule, applied once per account instead of per message).
3. Insert each message unless `whatsapp_messages.id` exists (`duplicate`), assigning `arrival_seq` in entry order.
4. `INSERT OR IGNORE` each unresolved message into `whatsapp_pending_identities`.
5. Commit, then (outside) `deleteInboxEntries`.

**`saveResolved`:** one transaction: claim as above, insert messages once by `id`, delete their pending rows. Two concurrent resolutions cannot happen (single-flight in the lifecycle); if they did, the primary keys make the second a no-op.

**Native reads vs writes:** one SQLite connection per process, serialized; `readInbox`/`deleteInboxEntries` hold the connection only for one indexed statement or one small transaction and never take the session snapshot lock.

## 12. Code organization

```text
apps/mobile/modules/whatsapp/go/
  bridge/            bridge.go, connection.go (OpenConnection without delivery, InboxBytesChanged), pure.go (new: CompleteMessages, UpgradeLegacyEntries, MappingsFromSession); delivery.go and identity.go deleted
  internal/delivery/ deleted
  internal/identity/ classify.go kept; resolver.go, service.go deleted
  internal/protocolstore/ store.go (InboxInsert, CaptureInsert, ApplyRequest v2, inboxBytes), receive.go, history.go, recovery.go, budget.go; ledger.go deleted; inbox.go (new: payload encoding, mapping entries)
  internal/history/  processor.go (captures, capacity wait on InboxBytesChanged)
  internal/receive/  receiver.go (Handle without find/Await)
  internal/normalization/ normalization.go (draft encode/decode, Complete)
apps/mobile/modules/whatsapp/android/…, ios/…   §10.1
apps/mobile/modules/whatsapp/{types,client}.ts   §6, §8
apps/mobile/src/features/whatsapp/…              §10.2
```

No cross-feature capability changes; `src/composition/whatsapp-runtime.ts` stays the only place that creates the client.

## 13. Observability

Go and native write no logs (unchanged rule, pinned by `wa14.contract.test.ts`). The feature reports through its existing development `debug` port (`reception-lifecycle`), event names and counts only:

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `inbox_batch_stored` | debug | `reception-lifecycle` after `drainInbox` | `["read", "stored", "duplicates", "unresolved", "skipped", "more", "durationMs"]` |
| `inbox_drain_failed` | debug | same | `["stage", "errorCode"]` (`stage`: `read`, `store`, `delete`, `resolve`) |
| `identities_resolved` | debug | after `resolvePendingIdentities` | `["resolved", "dropped", "remaining", "durationMs"]` |

Never logged: text, drafts, image references, LIDs, phone IDs, sequences.

## 14. Tests

### Go (`sh scripts/test-go.sh`)

```text
test("a live message commits its Signal changes and its inbox entry in one ApplyChanges and is acknowledged right after")
test("a failed ApplyChanges withholds the acknowledgement and stores nothing")
test("content without a chat LID becomes an unresolvedMessage entry and is acknowledged")
test("a stored PN-to-LID mapping adds an identityMappings entry in the same transaction")
test("more than 500 new mappings in one transaction are split into several identityMappings entries")
test("an admission that does not fit beside the inbox bytes pauses reception and resumes after InboxBytesChanged")
test("an entry larger than the whole inbox limit stops reception")
test("a history notification is captured in history_capture and never in the inbox")
test("a history batch commits its entries, its marker and the deletion of its capture together")
test("captures of another account are deleted before the next batch")
test("a repeated history admission after a lost receipt writes nothing")
test("a redelivered ciphertext whose entry was already committed is acknowledged without a second entry")
test("CompleteMessages builds the same message ID and image reference as live normalization for the same content")
test("CompleteMessages returns null for a malformed draft or a chat that is not a LID")
test("UpgradeLegacyEntries keeps a resolved legacy message byte for byte")
test("UpgradeLegacyEntries turns a pendingLid legacy entry into an unresolvedMessage and a legacy capture into a capture")
test("MappingsFromSession emits every lid-mapping record of the session in entries of at most 500")
test("Go's inbox payloads and completeMessages response equal the committed golden fixtures")
func BenchmarkReceiveCommit // same ns/op and allocs with 100 and 10,000 entries reported in inboxBytes
```

### Android instrumented (`connectedDebugAndroidTest`) and iOS (`WhatsAppBridgeTests`), same titles per platform

```text
test("readInbox returns the oldest 100 entries in sequence order")
test("deleteInboxEntries removes the given sequences in one transaction and succeeds for absent ones")
test("readInbox and deleteInboxEntries of 100 entries take the same time with 100 and 10,000 entries stored")
test("opening a store with 10,000 inbox entries reads no inbox row and unwraps the data key once")
test("ApplyChanges stores session changes, inbox rows and captures together or none of them after a crash at each phase")
test("inbox_bytes equals the sum of row sizes after inserts, deletes and a crash")
test("a tampered inbox row fails readInbox with SESSION_STATE_INVALID")
test("a v1 state.db with a session and pending entries opens as v2 with the same session and no QR needed")
test("the legacy upgrade converts pending rows 100 at a time and resumes after a crash without losing any")
test("the legacy upgrade emits the session mappings once and drops the pending table")
test("deleteInboxEntries wakes a reception paused for capacity")
test("logging out and linking again keeps the inbox entries readable")
test("each legacy upgrade batch reports the new inbox bytes to Go")
test("a WhatsApp call in progress does not delay another module's AsyncFunction")
```

Android unit/source (`android-service.source.test.ts`, `ReceiveServicePolicyTest.kt`):

```text
test("every WhatsApp AsyncFunction runs on the module's own dispatcher")
test("IDENTITY_UNAVAILABLE is no longer an informational code of the service")
```

### Module TypeScript (`pnpm --dir apps/mobile exec jest modules/whatsapp`)

```text
test("the client exposes exactly the agreed methods: no send, no list, no upload")
test("readInbox maps each payload to its entry kind and an invalid payload to unreadable")
test("readInbox and deleteInboxEntries refuse limits outside 1..100 without calling native")
test("completeMessages returns one message or null per item in order")
test("inboxChanged is forwarded without payload")
test("every golden fixture of the inbox contract parses to its declared kind, never unreadable")
```

### Feature unit (`pnpm --dir apps/mobile test`)

```text
test("drainInbox stores a batch of 100 in one transaction, then deletes exactly those sequences")
test("drainInbox does not delete the batch when the local transaction fails")
test("drainInbox stores a redelivered batch as duplicates and deletes it")
test("drainInbox deletes unreadable and empty entries without storing them")
test("drainInbox claims the active link once for the first account of the batch")
test("drainInbox stores a message of an unknown account as orphaned")
test("drainInbox keeps an unresolved message and resolves it when its mapping arrives in a later batch")
test("drainInbox resolves an unresolved message whose mapping was drained earlier")
test("drainInbox reports more when it read a full batch")
test("resolvePendingIdentities drops a pending identity whose draft Go rejects")
test("resolvePendingIdentities leaves pending identities without a mapping untouched")
test("the lifecycle drains on start and on inboxChanged, one drain at a time")
test("the lifecycle runs another drain when inboxChanged arrives during a drain")
test("the lifecycle shows IDENTITY_UNAVAILABLE while pending identities of the active link's account remain and clears it when they are resolved")
test("pending identities of another account do not show IDENTITY_UNAVAILABLE")
test("unlinking an account with an unresolved message and linking another clears IDENTITY_UNAVAILABLE")
test("no active link, or an active link without account, never shows IDENTITY_UNAVAILABLE")
test("placementsByAccount claims only for the account that takes the active link")
```

### Feature integration (node SQLite, `*.integration.test.ts`)

```text
test("schema v4 upgrades to v5 keeping every message")
test("saveInboxBatch writes mappings, messages and pending identities atomically")
test("nextResolvable returns only pending identities with a mapping of the same account")
test("countPendingIdentities counts only the given account")
test("saveResolved stores each message once and deletes its pending row")
test("a drain of 10,000 entries with a fake inbox stores each message once and leaves the inbox empty")
```

### Manual checks on device (final verification)

- Founder's Android phone with the current build and a full history: install the new build over it; WhatsApp reconnects without QR; the legacy upgrade finishes in the background while orders and sign-out respond; every message appears once.
- Link a new account by QR: history drains in batches; the app stays responsive; per-batch time is stable from the first to the last batch (measured with the `inbox_batch_stored` `durationMs`).
- Kill the app with the foreground service alive, receive messages, reopen: they appear.
- iOS simulator or device: link, receive, background and foreground, receive again.

## 15. Limits and checks during implementation

- The whole Signal session blob is still resealed and rewritten on every commit (unchanged). It is outside this request; measure it during the final verification and propose its own task if it dominates.
- `completeMessages` must produce exactly the ID and descriptor live normalization produces: check with a shared fixture in the Go test.
- Verify that `expo-modules-core` (version in `apps/mobile/pnpm-lock.yaml`) runs `Coroutine` functions off the `AsyncFunctionQueue` on Android and that `.runOnQueue` is honored on iOS.
- Verify that gomobile binds `InboxBytesChanged(int64)` and the three pure functions with the existing Java/Objective-C prefixes (`binding_names_test.go`).
- The legacy upgrade does not need to be fast; it must not hold `GLOBAL_LOCK` while unsealing.
- Downgrading to a build with schema v1 is not supported.
- A row that fails AES-GCM fails the whole `readInbox` with `SESSION_STATE_INVALID`, so the inbox stays blocked until the app data is cleared. Today a corrupt pending row blocks the same way, so this is no regression; native must never skip a row it cannot open (that would delete a message silently).
- Repository memory «WhatsApp history cutoff: server time of the first history notification» describes code that is not on `main`; the memory maintainer corrects it at delivery.
- `docs/whatsapp.md`, `docs/whatsapp-go-library-architecture.md` and `modules/whatsapp/README.md` are updated by the tasks that change what they describe (see the plan).

## 16. Implementation plan

### Order and parallelism

```text
Wave 1:  T1 Go bridge  ║  T2 TypeScript inbox drain
Wave 2:  T3 Android inbox (after T1)  ║  T4 iOS inbox (after T1)
Final verification on device (after T1–T4)
```

Merge order on the integration branch: T1, then T2 (T2's fixture test reads the fixtures T1 commits), then T3 and T4 in any order. T2 still works in parallel with T1.

4 tasks, and why not fewer: Go and the TypeScript feature are different areas that only meet on the inbox contract this document fixes, so they run in parallel; each native platform needs the gomobile bindings of T1 to compile, and Android and iOS are each a full storage rewrite with instrumented tests (about 1,000 lines each), so they run side by side instead of in one task of over 2,000 lines; Go plus Android in one task would exceed 1,500 lines and serialize the two largest pieces.

T2 is estimated at 1,800 to 2,200 lines with tests, above the 1,500 lines of Step 9.2, and stays one task: its pieces have no clean split by flow (the module client has a single dependent, the drain, so Step 9.3 keeps it inside; identity resolution alone would be one use case without migration or screen, which Step 9.2 joins to its area), and every piece edits the same folders.

Owners of files more than one task edits (each task touches only its sections):

| File | Section | Owner |
| --- | --- | --- |
| `modules/whatsapp/wa14.contract.test.ts` | IT-API-07, IT-SEG-01 client and event tests, IT-SEG-02 «module keeps no database…», the controlled journey | T2 |
| same | IT-SEG-01 «the Go bridge test and types.ts agree on the 19 public codes» | T1 (if the code list in `security_test.go` changes) |
| same | IT-MSG-07 Kotlin, IT-SEG-01/02 Kotlin source checks | T3 |
| same | IT-MSG-07 Swift, IT-SEG-01/02 Swift source checks | T4 |
| `modules/whatsapp/README.md` | Intro, «Public API» | T2 |
| same | «Configuration», «Build and test», «Guarantees», «Limits (not promised)» | T1 |
| `docs/whatsapp.md` | Whole file | T2 |
| `docs/whatsapp-go-library-architecture.md` | Whole file, including §5 «Native storage» | T1 |

### T1. Go bridge: inbox inserts, captures and immediate ACK

**Scope:** §5.1, §5.2, the Go half of §7.2 and §7.4 (`UpgradeLegacyEntries`, `MappingsFromSession`), `CompleteMessages`, `ApplyChanges` v2, `ReadState` v2, `ReadHistoryCaptures`, `ConnectionSession.InboxBytesChanged`; delete coordinator, ledger, identity service/resolver, delivery bridge; update the fake native container in Go tests; the golden fixtures of §8.1 and their Go test; `docs/whatsapp-go-library-architecture.md` (§1–§6 including "Native storage") and the Go part of `modules/whatsapp/README.md` ("Guarantees", "Configuration").
**Out of scope:** Kotlin, Swift, TypeScript; Signal session sealing; history limits.
**Acceptance criteria:**
1. With a fake native holding 10,000 inbox entries, `BenchmarkReceiveCommit` reports the same cost (within 20 %) as with 100.
2. A live text message from a known LID produces one `ApplyChanges` with one `message` payload and the handler returns `true` without any other native call.
3. A message from a PN without mapping produces an `unresolvedMessage` payload; storing the mapping later produces an `identityMappings` payload in the commit that stored it.
4. `CompleteMessages` on that draft with the mapped LID returns the same JSON live normalization returns for the same message received with the mapping known.
5. A history batch over the free inbox bytes waits and is admitted after `InboxBytesChanged` reports enough space; its capture is gone in the same commit.
6. No package reads inbox entries (`grep` for `ReadPending`, `Ledger`, `Pending()` finds nothing).
7. The fixtures of §8.1 are committed and the Go test fails if Go's output changes without regenerating them.
**Tests:** the Go titles of §14.
**Files:** creates `apps/mobile/modules/whatsapp/contract-fixtures/inbox-v2/*.json` and `go/bridge/contract_fixtures_test.go`; modifies `go/bridge/{bridge,connection,images}.go`, `go/bridge/*_test.go`, `go/internal/protocolstore/{store,receive,history,recovery,budget,firstlink}.go` and tests, `go/internal/history/processor.go` and tests, `go/internal/receive/receiver.go` and tests, `go/internal/normalization/normalization.go`, `go/internal/connection/controller.go` (capacity resume hook); creates `go/bridge/pure.go`, `go/internal/protocolstore/inbox.go`; deletes `go/bridge/{delivery,identity}.go`, `go/internal/delivery/`, `go/internal/identity/{resolver,service}.go`, `go/internal/protocolstore/ledger.go`; docs above. Pattern to follow: `go/internal/protocolstore/history.go` (`AdmitHistoryBatch`, one commit for everything).
**Review:** own — ACK timing, concurrency of commits and capacity waits, integration with whatsmeow.
**Implementation notes:**
- `InboxBytesChanged` only records the new byte count and closes the waiting channel; it never blocks, takes the store mutex for long or calls native storage, because native calls it from `deleteInboxEntries` on the module's queue.
- `GetBufferedEvent` becomes one keyed `retry-hash` lookup and `DeleteOldBufferedHashes` stops scanning pending entries; neither reads `history_capture` beyond the ids it needs.
- `BenchmarkReceiveCommit` must also run with 10,000 entries in the fake native inbox (not only a large `inboxBytes` number), so a path that still lists the inbox shows up in the benchmark.
**Depends on:** nothing.

### T2. TypeScript: module client and inbox drain

**Scope:** §5.3–§5.5, §6, §7.5, §8 TypeScript side including the fixture test of §8.1, §10.2, the TypeScript module client (`types.ts`, `client.ts`, their tests, the TypeScript assertions of `wa14.contract.test.ts`), `docs/whatsapp.md` ("Flow", "Decisions", "Receiving a message", "Local database") and the "Public API" of `modules/whatsapp/README.md`.
**Out of scope:** native and Go code; the native-source assertions of `wa14.contract.test.ts` (IT-MSG-07, owned by T3 and T4); sync to core.
**Acceptance criteria:**
1. With a fake gateway holding 10,000 entries (9,900 messages, 50 unresolved, 50 mapping entries resolving 40 of them), repeated drains leave the fake inbox empty, 9,940 messages stored once, 10 pending identities and `IDENTITY_UNAVAILABLE` shown.
2. Each drain performs exactly one `readInbox(100)`, one local transaction and one `deleteInboxEntries` with the 100 sequences read; the number of store calls per drain is the same at 100 and 10,000 waiting entries.
3. A local transaction failure leaves the fake inbox unchanged and publishes `LOCAL_STORAGE_FAILED`.
4. Re-reading a batch already stored stores nothing new and deletes it.
5. A v4 database with messages upgrades to v5 with every message intact.
6. Account A has one unresolved message and is unlinked; account B is linked and receives messages: `IDENTITY_UNAVAILABLE` is not shown, and A's pending identity is still stored.
7. Every fixture of §8.1 parses to its declared kind. Before T1 is merged this is checked with inline payloads in `client.test.ts`; the fixture test is added at the rebase on T1 (§8.1).
**Tests:** the module TypeScript, feature unit and feature integration titles of §14.
**Files:** modifies `apps/mobile/modules/whatsapp/{types,client}.ts`, `client.test.ts`, `client.resume.test.ts`, `client.options.test.ts`, `wa14.contract.test.ts` (TypeScript parts), `index.test.ts`, `src/features/whatsapp/application/{ports,reception-lifecycle,message-changes}.ts` and tests, `domain/{ids,inbound-message,link}.ts` and tests, `infrastructure/{local-database,sqlite-message-store}.ts` and tests, `composition.ts` and test, `presentation/whatsapp-link-screen.test.tsx`, `src/composition/whatsapp-runtime.ts`, `application/{message-processing,link-lifecycle}.integration.test.ts`; creates `application/drain-inbox.ts`, `application/resolve-pending-identities.ts`, `domain/identity.ts` and their tests, `modules/whatsapp/inbox-contract.fixtures.test.ts`; deletes `application/receive-message.ts` and its test. Pattern to follow: `application/sync-messages.ts` (single-flight run with `schedule`).
**Review:** own — idempotency and atomicity of the local commit before deleting the inbox, local schema migration, contract with native.
**Implementation notes:**
- `saveInboxBatch` issues a fixed number of statements per batch, not per message: one `SELECT id FROM whatsapp_messages WHERE id IN (…)` for the batch's ids, one `SELECT COALESCE(MAX(arrival_seq), 0)` per batch and increment in memory, plain `INSERT` for the new ones (no re-select of each inserted row; build the stored message from the inserted values), one multi-row upsert for mappings and one multi-row `INSERT OR IGNORE` for pending identities. Today's `saveOnce` runs four statements per message (existence, `MAX(arrival_seq)`, insert, re-select).
- `resolvePendingIdentities` after a drain looks only at the `(account_id, phone_id)` pairs that batch brought (mappings and unresolved messages): `nextResolvable` takes those keys and uses the primary keys of both tables. The full join over every pending identity runs only once at `start()`. Otherwise every drain rescans all pending identities, which never expire, and the per-batch cost grows with them.
- `countPendingIdentities` counts with the primary key index (`WHERE account_id = ?`), never by loading rows or drafts.
**Depends on:** nothing.

### T3. Android: sealed inbox, own queue and upgrade

**Scope:** §7.1–§7.4 and §10.1 for Android, the IT-MSG-07 Kotlin assertion of `wa14.contract.test.ts` (removed with the validation it checks), `android-service.source.test.ts`, rebuild of `WhatsAppGo.aar` from T1.
**Out of scope:** Go logic; iOS; TypeScript feature.
**Acceptance criteria:**
1. Instrumented: `readInbox(100)` + `deleteInboxEntries(100)` with 10,000 stored entries takes no more than 1.5× the time with 100 (median of 20 runs).
2. Instrumented: opening a store with 10,000 entries reads no inbox row and completes in under 1 s on the emulator.
3. Instrumented: a v1 `state.db` built by the current code with a session and 1,000 pending entries (resolved, `pendingLid`, a history capture) opens; the session restores without QR; after the background upgrade the inbox holds 999 entries in the legacy order, the capture table holds one, and `pending` no longer exists; killing the process mid-upgrade loses nothing.
4. Instrumented: while a WhatsApp call blocks for 2 s, `SecureStore.getItemAsync` from JavaScript (or another module's `AsyncFunction` in the test app) returns without waiting.
5. Crash at each publication phase (`scripts/check-android-probe.sh`) leaves session, inbox rows and `inbox_bytes` consistent.
6. Logout with 50 inbox entries waiting, then a new QR link: the 50 entries are still returned by `readInbox` and decrypt.
**Tests:** the Android titles of §14.
**Files:** modifies `android/src/main/java/expo/modules/whatsapp/{NativeStateStore,StateDatabase,WhatsAppModule,ReceiveServicePolicy,WhatsAppService}.kt`, `android/src/androidTest/java/expo/modules/whatsapp/{StateStoreInstrumentedTest,StateStoreCrashInstrumentedTest,BridgeInstrumentedTest}.kt`, `android/src/test/java/expo/modules/whatsapp/ReceiveServicePolicyTest.kt`, `android-service.source.test.ts`, `wa14.contract.test.ts` (Kotlin assertion), `scripts/check-android-probe.sh` if its phases change. Pattern to follow: `StateDatabase.write` (one transaction per publication) and `downloadImage` in `WhatsAppModule.kt` (`Coroutine` off the shared queue).
**Review:** own — data migration of existing `state.db`, encryption keys, concurrency of native writes.
**Implementation notes:**
- `downloadImage` and `deleteDownloadedImage` keep running through `ImageOperations` as today: a download can take 60 s and must not hold `readInbox`/`deleteInboxEntries`/`logout` behind it on the single-thread dispatcher. Likewise run `readInbox`, `deleteInboxEntries` and `completeMessages` on a dispatcher separate from `connect`/`logout` (which can wait 15 s for remote unlink), or the drain stalls behind them; the source test checks "none on Expo's shared queue", not "all on one thread".
- The legacy upgrade posts one job per batch of 100 to its dispatcher and yields between batches, so a `readInbox` waits at most one batch (≈1.3 s of Keystore operations), not the whole ≈85 s conversion.
- `deleteInboxEntries` subtracts `SELECT SUM(size) FROM inbox WHERE sequence IN (…)` from `meta.inbox_bytes` in the same transaction as the `DELETE`; `inbox_bytes` is never recomputed by summing the whole table outside tests.
- `readInbox` decrypts only the rows it returns and builds the response from those; no per-row Keystore call (data key in memory).
**Depends on:** T1.

### T4. iOS: sealed inbox, own queue and upgrade

**Deferred by the founder (2026-12-19): not part of this branch.** iOS keeps its current native code; until T4 ships, WhatsApp reception on iOS does not match the new module API and must not be released.

**Scope:** §7.1–§7.4 and §10.1 for iOS, the IT-MSG-07 Swift assertion of `wa14.contract.test.ts`, rebuild of `WhatsAppGo.xcframework` from T1.
**Out of scope:** Go logic; Android; TypeScript feature.
**Acceptance criteria:**
1. `StateStoreTests`: `readInbox(100)` + `deleteInboxEntries(100)` with 10,000 entries takes no more than 1.5× the time with 100.
2. Opening a store with 10,000 entries reads no inbox row and reads the Keychain once for the data key.
3. A v1 store with a session and pending entries upgrades as in T3 criterion 3.
4. Every module function runs on the module's serial queue (`.runOnQueue`), checked by a source test.
5. Logout with inbox entries waiting, then a new link: the entries are still readable.
**Tests:** the iOS titles of §14.
**Files:** modifies `ios/WhatsAppModule.swift`, `ios/Storage/{NativeStateStore,StateDatabase,StrictStateJSON}.swift`, `ios/Tests/WhatsAppBridgeTests/{StateStoreTests,WhatsAppBridgeTests}.swift`, `wa14.contract.test.ts` (Swift assertion). Pattern to follow: `ios/Storage/StateDatabase.swift` (transaction per publication).
**Review:** own — data migration, encryption keys, concurrency of native writes.
**Implementation notes:**
- Same as T3: image functions keep their own queue; inbox functions do not wait behind `connect`/`logout`; the legacy upgrade enqueues one batch at a time; `deleteInboxEntries` updates `inbox_bytes` from `SUM(size)` of the deleted rows in the same transaction.
**Depends on:** T1.

### Final verification

The manual checks of §14 on the founder's Android phone and on iOS, with `durationMs` per batch at the start and end of a full history drain. Results go in the pull request description.

## Questions decided by the review gate

1. Repository memory records a founder decision (2026-10-21) to never import messages from before the QR link, but `main` has no cutoff and `docs/whatsapp.md` says history has no age filter. What does history do after the double bridge?
   **Answer: (1) keep today's behavior** (everything WhatsApp offers) and leave the cutoff for its own task. Decided by the architecture gate reviewer (round 1), confirmed by the coordinator. Reason: this change is structural and its acceptance is that the seller sees the same thing; the founder's request itself describes history flowing through Go and TypeScript. Discarded: (2) apply the cutoff now in `drainInbox`, which adds a product rule to a structural change and needs the link time per account in `whatsapp_links`. The founder confirms in the final pull request.

## Deferred items

- **History cutoff before the QR link (real risk, flag to the founder).** The 2026-10-21 founder decision «never import messages from before the QR link» is not implemented on `main`, and the ≈6,800 entries that started this work are exactly that history. Proposed Todoist task: filter history messages older than the link time in `drainInbox`, storing the link time per account in `whatsapp_links`. Created only if the founder asks.
- **Stale memory.** «WhatsApp history cutoff: server time of the first history notification» describes `EnsureLink`/`linkedAtSeconds` as implemented; the memory maintainer corrects it at delivery.
- **Session blob rewrite per commit** (§15): measured in the final verification; its own task only if it dominates.

Decided unless objected:
- Go ACKs as soon as the Signal changes and the inbox entry are durable; it no longer waits for JavaScript (replaces the recorded «ACK after `confirmMessageStored`»).
- Unresolved messages are ACKed and kept in TypeScript (`whatsapp_pending_identities`) with the phone JID as a lookup key; they never expire.
- Verified PN→LID mappings are copied to `whatsapp_identity_mappings` in `yoyos-whatsapp.db`, per account.
- Go keeps building message IDs and image references; TypeScript asks it with `completeMessages` when it resolves a chat.
- History notifications stay in a native `history_capture` table that TypeScript never sees.
- The inbox keeps the 10 MiB byte limit (`EXPO_PUBLIC_WHATSAPP_RECOVERY_BUFFER_MIB`) and pauses reception when full; option, variable and error code names do not change.
- Batches of 100 entries, constant in the feature.
- Rows sealed with one data key wrapped by the existing recovery key; one Keystore operation per process instead of one per row.
- Existing `state.db` files upgrade in place; legacy rows convert in the background (≈ 85 s for 6,800 rows, once); a few old messages may appear after newer ones that one time.
- `IDENTITY_UNAVAILABLE` is computed in TypeScript from the pending identities of the active link's account only.
- iOS gets the same change in its own task.
- Entries native or the client cannot parse are deleted with their batch and counted, never left blocking the inbox; the golden fixtures of §8.1 keep Go and the schema from drifting.
- Logout and a new QR link keep every inbox entry, the data key and the byte count.
