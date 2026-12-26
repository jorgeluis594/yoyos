# WhatsApp history, last month on linking: technical design

**Status:** design closed, pending implementation; the architecture review gate approved it in round 1 with no blockers, and its notes and suggestions are applied (the founder confirms in the pull request). 2026-12-26. Based on [historial-de-whatsapp-ultimo-mes-al-vinc.md](historial-de-whatsapp-ultimo-mes-al-vinc.md). Base: branch `historial-de-whatsapp-ultimo-mes-al-vinc`, commit `3e9ba0220`.

## 1. Technical goal

A message that WhatsApp delivers as history carries a mark from the native module to core. The module drops history older than 30 days before the link, or without a date, before the batch is measured. The app stores the mark, sends new messages first and history one at a time, only for a business with `whatsapp_history` on. Core stores history without publishing `message_created`, so nothing reads it. When the same message arrives as new, the mark is removed and the event is published once.

```text
history notification ─▶ Go: fix the link time once ─▶ Decode(raw, limits, since) drops old and undated ─▶ inbox entry {history: true}
live message ─────────▶ Go: unchanged ───────────────────────────────────────────────────────────────────▶ inbox entry (no mark)
inbox ─▶ drainInbox ─▶ whatsapp_messages.history (new wins)
      ─▶ sync worker: new messages → taken links → one history message, if whatsapp_history is on ─▶ POST /api/messages
core: history ─▶ ChatMessage.fromHistory = true, no event          new ─▶ fromHistory = false ─▶ message_created once
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Where the cut happens | In Go, inside `history.Decode`, on the undecoded protobuf. It is the only place before the message count, the estimated memory and the inbox budget. `drainInbox` applies no cut. This is an exception to «Go decides nothing», limited to this rule. |
| Link moment | The WhatsApp server time of the first history notification of the linked session, which WhatsApp sends right after accepting the QR. The phone's clock is never used. |
| Where it is kept | A new protocol record `history-link` in the native session. It is written in the transaction that captures the first notification and never replaced. Each QR link starts a fresh session, so each link gets its own. |
| Account linked before this version | It has no `history-link`. Its next history notification writes one. |
| 30 days | `30 × 86,400` seconds before the link moment, inclusive. A constant, not a setting. |
| What is asked from WhatsApp | `RecentSyncDaysLimit` and `FullSyncDaysLimit` = 30 in the device properties sent when pairing. The request is a hint; the cut is the rule. |
| The mark in the native inbox | Optional `history: true` in the `message` and `unresolvedMessage` payloads. Absent means new. The contract version stays 2, because entries written before the update must still be read. |
| The mark in the app and in core | A boolean column in each database: `history` in SQLite, `fromHistory` in `ChatMessage`. No separate table: a history message is an ordinary message of the chat that can become new. |
| The mark in the web–mobile contract | Optional `history: true` inside `message` of `POST /api/messages`. The version stays 1 and the response does not change. |
| New wins | A single conditional write in each database turns a history row into a new one. No write turns a new row into history. |
| Processed exactly once | Core reuses `eventDispatchedAt`: a history row has it null and does not publish. After the row becomes new, the existing publication and its idempotency by `eventId` apply unchanged. |
| Old server | The app sends history only when its access lists `whatsapp_history`. A server that does not know the mark does not declare the feature. If a rolled-back server still lists it, its strict schema answers 400 `UNKNOWN_FIELD`, and the app keeps the history waiting. |
| Feature off on the server | 403 `FEATURE_OFF`, checked in the route like the other features. The app stops history for that run and continues with new messages. |
| History photo not read | The reading context reports it as a photo without a result, and the checks treat it as `not_identified`. No outcome row is written: that would say that Yoyos read it. |
| Upload order | New messages, then taken links, then one history message, and the loop starts again. |
| iPhone | No change. Its module never sends the mark, so its messages are new, as today. Pending for whoever moves iPhone to the current storage API: `ios/Storage/NativeStateStore.swift` validates its own closed list of records, which must gain `history-link`, because the Go code is shared. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Batch decoding | `apps/mobile/modules/whatsapp/go/internal/history/decode.go` | `scan` counts, `walk` estimates memory, `compact` drops unused fields; all of it before any date is known. Modified. |
| Batch preparation | `go/internal/history/prepare.go` | One unreadable message fails the whole batch. `inheritUnknown` places undated messages. Modified. |
| Batch admission | `go/internal/history/processor.go`, `go/internal/protocolstore/history.go` | Captures are processed oldest first; one commit per batch. Capture metadata already has `timestampSeconds`, the server time. Modified. |
| Session records | `go/internal/protocolstate/{codec,values}.go`, `android/.../NativeStateStore.kt` | Both sides validate a closed list of record types. Modified. |
| Pairing | `go/internal/connection/whatsmeow.go` | Sets no limit of days. Modified. |
| Inbox contract | `modules/whatsapp/{types,client}.ts`, `contract-fixtures/inbox-v2/` | Strict schemas, checked from Go and from TypeScript. Modified. |
| Local database | `apps/mobile/src/features/whatsapp/infrastructure/local-database.ts` | Schema 9, one transaction per upgrade. Modified. |
| Message store | `infrastructure/sqlite-message-store.ts` | An id already stored is ignored. `nextPending` orders by arrival. Modified. |
| Sync worker | `application/sync-messages.ts`, `domain/sync-policy.ts` | Any 403 ends the run, and taken links wait for all messages. Modified. |
| Access in the app | `features/users/presentation/access-provider.tsx`, `shared/contracts/registration.ts` | `features` is a list of strings, re-read on return to the foreground and after a `FEATURE_OFF`, which shows no message. Reused. |
| Registration in core | `apps/core/src/features/chats/` | `registerMobileMessage` publishes when `eventDispatchedAt` is null. Modified. |
| First incoming time | `Chat.firstIncomingAt`, `recordIncomingTime` | Already lowered to the send time of an older message. Reused; it covers «Chats nuevos» without changes. |
| Seller's reply | `chat-repository.ts` `hasOutgoingMessageBetween` | Uses the time core received the message. Modified. |
| Reading context | `features/orders/application/reader/load-reading-context.ts` | A photo without an outcome counts as no photo. Modified. |
| Features | `features/business-features/domain/feature.ts` | Closed list of two. Modified. |

Read in the code, not run. No real number was linked.

## 4. Gaps this design closes

1. Nothing tells history from new messages (sections 7 and 8).
2. The limits are checked before the dates are known (5.1).
3. The link moment is not stored (5.1).
4. An id stored as history can never become new (5.2, 5.4).
5. History competes with new messages for the upload, and a refusal stops both (5.3).
6. A history message received today can count as a reply made today, and its photo as no photo (5.5).

## 5. Use cases

### 5.1 Admit a history batch (Go, modified)

1. `captureHistoryNotification` runs in the transaction that decrypts the notification. If the session has no `history-link` and the server time is valid, it stages one with that time.
2. `Processor.admit` obtains the link moment from `history-link`. A capture made before the record existed uses its own `timestampSeconds`, which is not stored. That covers captures pending during the update and captures left by an earlier link of the same account. Without either time, the batch is refused as invalid.
3. `Decode(raw, limits, since)` skips each message record whose date is missing, invalid or before `since`. `scan`, `walk` and `compact` share one predicate that reads `messageTimestamp` on the wire and allocates nothing.
4. The record size limit, the message count and the estimated memory apply to the kept records. The limits on download, inflated size, conversations, mappings and push names cover the whole batch, as today.
5. `Prepare` marks every payload as history. The budget sees only kept messages. `inheritUnknown` is removed, because no undated message reaches it.
6. Admission, receipt and remote deletion do not change. The batch is still processed when every message was dropped, because its mappings, profiles and secrets are needed.

Date rules of the predicate:

| Record | Result |
| --- | --- |
| `messageTimestamp` ≥ `since` | Kept |
| Before `since`, absent, 0 or outside the valid range | Dropped |
| Repeated field | The last value counts, as in protobuf |
| Malformed content without a readable date | Dropped as undated |
| Malformed content with a date inside the cut | Kept; the batch is refused as invalid, as today |

### 5.2 Store what the inbox brings (app, modified)

`drainInbox` and `resolvePendingIdentities` keep their input, output and errors. `InboundMessage` and `UnresolvedInboundMessage` gain `history`.

| Stored | Arrives | Result |
| --- | --- | --- |
| Nothing | Either | Inserted with its mark |
| New | History | Nothing changes |
| History, `pending`, `synced` or `rejected` | New | `history = 0`, `pending`, due now, 0 attempts, rejection cleared, image reference of the new delivery. It keeps `core_image_id`, its place and its arrival number |
| History, `orphaned` | New | `history = 0`; it stays orphaned, as any message without a link |

- Two copies in one batch are merged first, and new wins.
- An unidentified message keeps its mark in `whatsapp_pending_identities`, with the same precedence. When it is resolved it goes through the table above.
- `SaveBatchOutcome` gains `promoted`. It counts toward waking the sync and toward notifying the screens.
- `countPendingIdentities` counts new messages only, so the notice about an unidentified message never comes from history.

### 5.3 Send to core (app, modified)

`createSyncWorker` gains one dependency:

```ts
/** The last access read lists `whatsapp_history`. False with no session. */
historyAllowed: () => boolean;
```

One run repeats these steps:

1. Send every due new message, in pages of 20, as today.
2. Record the taken links, as today. If this step stops, it is not repeated in the run (T3).
3. If `historyAllowed()` and history has not stopped in this run, send **one** due history message, then return to step 1. Without any, the run ends.

Taken links move ahead of history; otherwise they would wait for a month of messages.

The provider passes the feature to the runtime with `runtime.setHistoryAllowed(boolean)`, in its own effect, so a change does not restart reception. Changing to `true` wakes the sync. `setIdentity(null)` sets it to `false`.

### 5.4 Register a message (core, modified)

`registerMobileMessage(input, context, deps)`; `MobileMessageInput` gains `history: boolean`.

1. The route refuses `history` with 403 `FEATURE_OFF` when `access.features` lacks `whatsapp_history`. It is checked after validating the body and before any write.
2. Image, sender, contact and chat: as today.
3. `insertAndRead` runs one statement: insert, or turn an existing history row into new when the input is new (section 11).
4. `recordIncomingTime` runs when the row is created, as today. Becoming new does not change the send time, so it is not repeated.
5. The event is published when `!input.history && eventDispatchedAt === null`.
6. The response is `stored` when the row was created and `duplicate` otherwise, including when it became new.

`StoreOutcome` becomes `{ created, becameNew, message }`. `becameNew` is used only for the log.

### 5.5 Read a new message (core, modified)

- `hasOutgoingMessageBetween` ignores rows with `fromHistory`.
- `RecentChatMessage` gains `fromHistory`. History takes part in the context under the current limits.
- `ReadingContextData.photoOutcome.outcome` becomes `StoredChatMessageOutcome | null`. `null` means that the latest incoming photo is history and nobody read it. A new photo without an outcome still gives `photoOutcome: null`.
- `buildCheckSnapshot` turns that `null` into `lastPhoto: { kind: "not_identified" }`, with no context products. `photoAllows` then refuses to change another item and the seller is asked. A live pending that the text completes is resolved as today.
- `applyChatMessage` does not change its flow.

## 6. Domain and typing

| Type | Change and reason |
| --- | --- |
| `whatsappHistoryFeature: FeatureKey` | New entry of the closed list, «Historial de WhatsApp». |
| `MobileMessageInput.history`, `MobileMessage.fromHistory` | A boolean and not a union: the mark changes who processes the message, not its data. |
| `InboundMessage.history`, `UnresolvedInboundMessage.history`, `StoredMessage.history` | Same reason. |
| `SyncDecision` gains `{ action: "stop_history" }` | No existing decision keeps the message pending without spending an attempt and lets the others continue. |
| `HistoryLink { Version, LinkedAtSeconds }` (Go) | `retry-hash` also stores a server time, but it is deleted after 14 days. |

`mapMobileMessage` rejects a stored row with `fromHistory` and `eventDispatchedAt` at once: it is impossible in this design.

The `transition` table of `sync-policy.ts` does not change: becoming new is not an upload result.

## 7. Persistence

**Core.** Migration `add_chat_message_from_history`, generated with the Prisma CLI: `ChatMessage.fromHistory Boolean @default(false)`. A constant default does not rewrite the table. Existing rows are new. No index: every query that uses it already filters by chat. The table's row-level isolation covers the column.

**App.** Schema 10, in one transaction:

```sql
ALTER TABLE whatsapp_messages ADD COLUMN history INTEGER NOT NULL DEFAULT 0 CHECK (history IN (0, 1));
ALTER TABLE whatsapp_pending_identities ADD COLUMN history INTEGER NOT NULL DEFAULT 0 CHECK (history IN (0, 1));
DROP INDEX whatsapp_messages_outbox;
CREATE INDEX whatsapp_messages_outbox ON whatsapp_messages (company_id, history, arrival_seq) WHERE sync_state = 'pending';
```

The new index gives the next new message without walking the waiting history. In a business with the feature off that history stays pending forever.

**Native session.** Record `history-link`, empty key, value `{"version":1,"linkedAtSeconds":<positive integer>}`. Go and Kotlin both add it to their lists. An older APK cannot read a session that contains it; Android does not install an older version over a newer one.

## 8. Contracts between applications

**`POST /api/messages`**, `shared/contracts/whatsapp-messages.ts`, inside `message`:

```ts
// Delivered by WhatsApp as history on linking. Absent for a new message.
history: z.literal(true).optional(),
```

`history` requires `timestamp` and excludes `sentFromApp`; otherwise 400 `INVALID_INPUT`.

| Answer to a history message | App |
| --- | --- |
| 201 or 200 | `synced` |
| 403 `FEATURE_OFF` | History stops for this run; the message stays pending |
| 400 with `UNKNOWN_FIELD` | Same: the server does not know the mark |
| 400, 413 or 415 | `rejected`, not tried again; the next one continues |
| Any other | Table of section 10 |

**`GET /api/me`** does not change: `features` is already a list of strings, and an old app ignores the new value.

**Native inbox**, contract version 2: `{ contractVersion: 2, kind, message, history?: true }` for `message` and `unresolvedMessage`. `InboxEntry` exposes the same optional field.

## 9. Events and cross-feature integration

`message_created` keeps its payload, publisher and handler. It is not published for history. `chat_message_processed`, notices, photo reading and AI calls all start from it, so none of them runs.

| Failure window | What happens | Effect for the user |
| --- | --- | --- |
| History stored, answer lost | It is sent again and answered `duplicate` | None |
| History became new, crash before publishing | The app repeats the message; `eventDispatchedAt` is null and it is published | The order is created on the repeat |
| Published, crash before marking | Published again with the same `eventId`; the outcome is unique per message | One order |
| The feature is switched off between the photo upload and the message | The message is refused. The photo stays in Yoyos without a message; the app does not upload another until it reads its access | None (section 15) |

## 10. Mobile

| File | Change |
| --- | --- |
| `domain/inbound-message.ts`, `domain/stored-message.ts` | The `history` field |
| `domain/sync-policy.ts` | Code `HISTORY_REFUSED` → `stop_history` |
| `application/ports.ts` | `nextPending(companyId, now, limit, kind)` and `nextRetryAt(companyId, kind)` with `kind: "new" \| "history"`; `markSynced`, `markRetry` and `markRejected` receive `{ id, history }`; `SaveBatchOutcome.promoted` |
| `application/drain-inbox.ts`, `application/resolve-pending-identities.ts` | Carry the mark; `promoted` wakes the sync |
| `application/sync-messages.ts` | Order of section 5.3 |
| `application/message-changes.ts` | The upload result of a history message notifies nobody: it changes nothing on screen, and 6,000 of them would reload the list continuously |
| `infrastructure/local-database.ts` | Schema 10 |
| `infrastructure/sqlite-message-store.ts` | Table of 5.2; `unsynced` counts new messages only |
| `infrastructure/message-api.ts` | Sends the mark; maps the two refusals to `HISTORY_REFUSED` |
| `composition.ts` | `setHistoryAllowed` |
| `presentation/whatsapp-provider.tsx` | Passes `features.includes("whatsapp_history")` |

No text, screen or translation changes.

| Situation of a history message | Decision |
| --- | --- |
| No connection, 429 or a 5xx from core, for the message or its photo | One attempt is counted with today's wait, and history stops for that run. The next run continues, after that wait or when a new message wakes the sync. A failing server gets one history attempt per run |
| The photo cannot be downloaded from WhatsApp now, but may be later | One attempt is counted with today's wait, and the next history message continues |
| WhatsApp no longer has the photo | `rejected` with `IMAGE_UNAVAILABLE`; the chat keeps it |
| Session refused, or role without permission | The run ends, as today |
| `HISTORY_REFUSED` | No attempt is counted and no timer is set for history. It continues on the next wake, if the access allows it |
| History not allowed | It is not read or downloaded, and it does not schedule a retry |

New messages keep today's rules for every failure.

## 11. Transactions and concurrency

**Core**, inside the transaction of `storeMobileMessage`:

```sql
INSERT INTO "ChatMessage" (…, "fromHistory") VALUES (…)
ON CONFLICT ("companyId", "chatId", "whatsappMessageId") DO UPDATE
  SET "fromHistory" = false, "receivedAt" = EXCLUDED."receivedAt", "uploadedByUserId" = EXCLUDED."uploadedByUserId",
      "registeredBySessionId" = EXCLUDED."registeredBySessionId", "sentFromAppByUserId" = EXCLUDED."sentFromAppByUserId"
  WHERE "ChatMessage"."fromHistory" AND NOT EXCLUDED."fromHistory"
RETURNING "id";
```

- No row returned: it existed and nothing changed. The returned id is the input's: created. Another id: it became new.
- `receivedAt` and the session are those of the new delivery. The reader uses the first to look for the seller's reply, and the notice goes to the second.
- The unique constraint orders two simultaneous registrations. In either order the row ends as new, and only the new registration publishes.
- Two simultaneous new registrations of a history row: one turns it into new, and both may publish with the same `eventId`, as today.

**App.** `saveInboxBatch` and `saveResolved` are one transaction each. If a message becomes new while its history copy is being sent, the result of that upload must not close it. For that reason the three result updates add `AND history = ?` with the value that was sent. The row stays pending and goes up again as new.

**Go.** `history-link` is published in the same commit as the capture. One processor handles one batch at a time, so all the batches of a link read the same value.

## 12. Code organization

- `chats` owns the mark in core. `orders` receives it only through `RecentChatMessage.fromHistory` and `hasOutgoingMessageBetween`, both already exposed by `chats/composition.ts`.
- The feature check stays in the route of `chats`, with the constant from `business-features/composition.ts`. The use case does not know about features.
- In Go, the cut stays in `internal/history` and the link moment in `internal/protocolstore`. `prepare.go` and `decode.go` still do no I/O.
- There are no new files except tests, one fixture and the generated migration.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `history_message_refused` | info | Core, message route | `["companyId", "userId", "errorCode"]` |
| `history_message_became_new` | info | Core, `chats/register-mobile-message.ts` | `["companyId", "messageId"]` |
| `sync_run` (existing, development only) | debug | App | adds `["historySynced", "historyStopped"]` |

Text, phone numbers, names, WhatsApp identifiers and the link moment are never logged. The refusal is logged at most once per run of an app with an outdated access.

## 14. Tests

**Before changing behavior.** The first commit of T2 adds these two tests against the current code. The same task then replaces them with the final ones, and the pull request states their result:

- `Go: a history message from 40 days ago is admitted with no mark`
- `Go: a batch larger than the inbox is refused whole although its last 30 days fit`

**Go**

- `the first history notification fixes the link moment with the server time`
- `a later notification does not move the link moment`
- `a new QR link starts without a link moment`
- `a capture made before the link moment existed uses its own server time`
- `the message at exactly 30 days is kept and the one a second earlier is dropped`
- `a message with no date, a zero date or an impossible date is dropped`
- `20,001 messages with 300 inside the cut are admitted`
- `a batch larger than the inbox whose last 30 days fit is admitted`
- `a batch whose last 30 days do not fit is refused with RECOVERY_BUFFER_FULL`
- `an unreadable old message does not fail the batch`
- `a batch with every message dropped still publishes its mappings and profiles`
- `history entries carry the mark, resolved or not, and live entries do not`
- `pairing asks for 30 days`

**Kotlin (instrumented)**

- `history-link is stored and read back`
- `history-link with an extra field or a non-positive time is refused`

**App, unit**

- `an inbox entry without the mark is new`
- `a refused history message stops history and not new messages`
- `a 5xx or a network failure on a history message stops history for that run and the next run continues`
- `a 5xx on a new message still lets the next new message be tried`
- `with 500 history messages waiting, a new one goes up after at most one`
- `taken links are recorded before history`
- `history is not read, downloaded or scheduled while it is not allowed`
- `allowing history wakes the sync`
- `a rejected history message does not stop the next one`
- `an UNKNOWN_FIELD or FEATURE_OFF answer to history becomes HISTORY_REFUSED`
- `FEATURE_OFF answering a new message still ends the run`
- `the result of a history upload does not reload the screens`
- `a feature change does not restart reception`

**App, integration (SQLite)**

- `history then new, whatever its upload state, leaves one pending new message`
- `new then history changes nothing`
- `both copies in one batch are stored once as new`
- `a message that becomes new during its history upload stays pending`
- `an unidentified history message is history when it is resolved`
- `an unidentified message that also arrives as new is resolved as new`
- `unsynced and pending identities count new messages only`
- `schema 9 upgrades to 10 with every message as new`
- `the next new message is found through the index with 6,000 history messages waiting`

**Core, unit**

- `history is stored without publishing`
- `new over history publishes once`
- `history over a new message whose event is pending does not publish`
- `an unread history photo is reported as not identified`
- `a new photo without an outcome still counts as none`

**Core, integration**

- `history with the feature off answers 403 and stores nothing, and the next new message is registered`
- `history with the feature on is stored and queues no event`
- `history without a timestamp or with sentFromApp answers 400`
- `simultaneous history and new registrations leave one new message and one event`
- `becoming new takes the reception time and the session of the new delivery`
- `another company with the same WhatsApp message id keeps its history`
- `an unmarked message with an old date creates its order, as today`
- `a history message lowers the first incoming time of the chat to its send date`
- `the seller's «¿En qué talla?» stored as history reaches the reader of the answer «M»`
- `a history reply does not count as the seller having written`
- `registering, refusing and turning history into new logs no text, phone number or name`
- `«en L» after a history photo of another product does not change the open order and asks the seller`
- `«en L» after a history photo completes a live pending that L fits`

No new E2E test: there is no screen.

## 15. Limits and checks during implementation

- **Link moment.** It is a few seconds later than the scan, because the pinned library does not expose the pairing time. A message from the first seconds of the thirtieth day can be dropped.
- **Photo in the last upload (the founder must see this in the pull request).** If the feature is switched off, or the server rolled back, while the app has not read its access, at most one history photo per switch-off can reach Yoyos without its message, and it stays stored. Closing it needs the mark in `POST /api/images` as well; one unlinked photo does not justify it.
- **Repeated server error.** A history message that core always answers with a 5xx delays the rest of the history by its wait, at most 5 minutes each time it is tried. New messages are not delayed.
- **Conversations limit.** A batch with more than 2,048 conversations is refused, as today, even if most are old.
- **New message inside the native inbox.** It waits for the history stored before it, up to the inbox size. The product accepts it.
- **Check in T2:** that the pairing payload, which the library builds from the global `store.DeviceProps`, carries the 30 days.
- **Check in T3:** with `EXPLAIN QUERY PLAN`, that `nextPending` uses the new index for both kinds.
- **Check in T3:** `listConversations` groups every message of the company. If the measurement exceeds 400 ms, that query is optimized within T3.
- **Only with a real phone:** how many days WhatsApp sends, how long old photos last and the 400 ms on a seller's phone. The pull request says so. No real number is linked during implementation.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1:  T1 core and contract   ∥   T2 native module
Wave 2:  T3 app (after T1 and T2)
```

3 tasks. Not fewer: T1 is another application. T2 and T3 share neither folders nor tools (Go and Kotlin against TypeScript), together exceed 1,500 lines with tests, and T2 runs in parallel with T1. There is no T0: T3 is the only task that uses the contract and the inbox field, and each one is part of the task that produces it.

### T1. Core stores history without processing it

**Scope:** the feature key; the `history` field of the contract; the refusal in the route; the migration; registration and becoming new; the reading context, the unread photo and the seller's reply; the two log events.

**Out of scope:** the app; any screen; the photo upload endpoint; the permanent documents.

**Acceptance criteria:**

1. Feature on: «quiero el polo negro en M» with `history: true`, dated 05/12/2026, answers 201. There is a `ChatMessage` with `fromHistory`, and no event, order, pending, customer, notice or AI call.
2. The same message then arrives without the mark: 200 with the same `messageId`, one event and one order. Repeating it adds nothing.
3. In the reverse order: one message, one order, and the history copy answers 200.
4. Feature off: 403 `FEATURE_OFF`, nothing stored; a new message sent next creates its order.
5. An open order has only a polo that exists in L, and a history photo of a jean is an hour old. «en L» does not change the polo and the seller is asked. Without the photo in Yoyos, the polo changes to L «Con duda».
6. The seller's «¿En qué talla?» stored as history reaches the reader of the answer «M», and does not count as a reply made after the last question.
7. A buyer with history of 10/12/2026 does not count in «Chats nuevos» of the week of 26/12/2026.
8. The logs contain no text, number or name.

Tests: core unit and core integration of section 14.

**Files:** modifies `shared/contracts/whatsapp-messages.ts`, `apps/core/prisma/schema.prisma`, `business-features/domain/feature.ts` and `business-features/composition.ts`; in `chats`: `domain/mobile-message.ts`, `application/{register,store}-mobile-message.ts`, `register-mobile-message.ts`, `infrastructure/{mobile-message,chat}-repository.ts`, `presentation/mobile-message-{routes,schemas}.ts`; in `orders`: `application/apply-chat-message.ts` (only the type passed to the snapshot), `application/reader/{load-reading-context,build-check-snapshot}.ts`; and their tests. Creates the generated migration. Pattern to follow: `sentFromApp`, from the contract to the column.

**Implementation notes:** `ChatMessage` receives messages all the time, so the migration bounds its wait for the table lock with `SET LOCAL lock_timeout = '5s'`, as `20261223212406_add_message_sent_from_app` does.

**Review:** own — web–mobile contract, idempotency of the event, company isolation and access by feature.
**Depends on:** nothing.

### T2. The native module cuts and marks history

**Scope:** the two tests of the current behavior; the 30 days in pairing; the `history-link` record in Go and Kotlin; the cut in `Decode`; the mark in the payloads, `types.ts`, `client.ts` and the fixtures; the native libraries built with the repository script.

**Out of scope:** the app's database and sync; iOS; receiving a large batch in parts.

**Acceptance criteria:**

1. The two tests of the current behavior pass on the unchanged code, in their own commit.
2. Link moment 26/12/2026 10:00:00: the message of 26/11/2026 10:00:00 enters; those of 09:59:59 and without a date do not.
3. 20,001 messages with 300 inside the cut enter. A batch larger than the inbox enters if its last 30 days fit, and otherwise is refused with `RECOVERY_BUFFER_FULL`.
4. An unreadable message from two months ago does not stop the rest.
5. A second batch of the same link, processed after restarting the process, uses the same cut. A new QR link uses its own.
6. History entries, identified or not, carry `history: true`. A live message delivered two days late does not.
7. Entries stored by the previous version are still read.

Tests: Go and Kotlin of section 14, and the inbox contract tests.

**Files:** under `apps/mobile/modules/whatsapp/`, modifies `go/internal/history/{decode,prepare,processor}.go`, `go/internal/protocolstate/{codec,values}.go`, `go/internal/protocolstore/{history,inbox,receive}.go`, `go/internal/connection/{whatsmeow,history}.go`, `android/src/main/java/expo/modules/whatsapp/NativeStateStore.kt`, `types.ts`, `client.ts`, and their tests. Creates `contract-fixtures/inbox-v2/message-history.json`. Pattern to follow: `retry-hash` for the record and `kept` in `decode.go` for the predicate.

**Review:** own — external integration and durable session state.
**Depends on:** nothing.

### T3. The app stores the mark and sends history last

**Scope:** schema 10; storing and becoming new; identities; counters; the sync order; the refusals; the feature passed from the access to the runtime; the measurement with 6,000 messages.

**Out of scope:** screens and texts; Go and Kotlin; core.

**Acceptance criteria:**

1. 500 history messages are waiting and a new one is stored: it goes up after at most one history message.
2. Feature off: the history appears in the chat on its date, no request carries it, no photo is downloaded and nothing says «Sin sincronizar».
3. The feature is switched off halfway: history stops and new messages continue. Switched on again, the rest goes up without relinking once the app reads its access.
4. An old server: new messages are registered and history stays pending, without attempts. A server that answers 5xx gets one history attempt per run, and history continues when it recovers.
5. A history message already `synced` or `rejected` arrives as new: it goes up once more, without the mark.
6. One of three history photos is no longer available: the other two and the texts go up.
7. An unidentified history message never shows the notice about a recent message, and is history when it is identified.
8. Relinking the same number repeats no message and changes no mark.
9. 6,000 synthetic messages on the `pixel35` emulator: opening a chat, scrolling, writing and sending respond within 400 ms; storing the last 100 takes at most twice as long as the first 100.

Tests: app unit and app integration of section 14.

**Files:** under `apps/mobile/src/features/whatsapp/`, modifies the files of section 10 and their tests. Pattern to follow: `whatsapp_link_messages` for the schema upgrade, and `recordTakenLinks` for a second queue in the worker.

**Implementation notes:** a refused taken link (401 or 403) stays due without a wait, so repeating step 2 of section 5.3 before every history message would send the same refused request up to thousands of times in a run. Once the links step stops because of a refusal or a connection failure, it is not repeated in that run.

**Review:** own — web–mobile contract and concurrency between upload and reception.
**Depends on:** T1 and T2.

### Final verification

1. `scripts/ci.sh`, complete, on the integration branch.
2. The measurement of T3 with a release build, if the repository allows it. The synthetic messages come from a gateway replaced locally in `src/composition/whatsapp-runtime.ts`. That replacement is not committed; the pull request says how it was done and which build was measured.
3. With the app and core running and synthetic messages: feature off, on and off again.
4. Logs of the previous steps, without text, numbers or names.
5. The permanent documents listed in the product draft are updated, and both drafts are promoted and deleted, following the documentation policy.
6. The pull request states what was not checked with a real phone, and the delivery order: server, APK, feature, link.
7. The pull request shows the founder, as a visible limit, that at most one history photo per switch-off can reach Yoyos without its message and stays stored (section 15).

## 17. Questions decided by the review gate

The design had no open questions. The architecture gate (round 1, 2026-12-26) accepted the ten decisions below without objections. The founder can change any of them in the pull request.

| # | Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- | --- |
| 1 | From which moment do the 30 days count? | From the server time of the first history notification. | Reviewer | It is WhatsApp's time, and the pinned library does not expose the pairing time. The difference is a few seconds. | The phone's clock, which can be wrong; patching the library to read the pairing time. |
| 2 | Where is the 30-day cut made? | In Go, inside `history.Decode`. | Reviewer | It must run before the limits are measured. | `drainInbox`: by then the batch was already refused. |
| 3 | What does an account linked before this version use? | Its next history notification fixes the link moment. Captures already waiting use their own server time. | Reviewer | Nothing else on the phone records the link in WhatsApp's time. | Leaving those batches without a cut; forcing a relink. |
| 4 | How is the mark stored and sent? | An optional field in the current contract and a boolean column in each database. | Reviewer | A history message is an ordinary message that can become new. | A separate history table; a second version of the contract. |
| 5 | How does the app avoid sending history to an old server? | It sends it only when the access lists `whatsapp_history`; a 400 `UNKNOWN_FIELD` is the second safeguard. | Reviewer | The server that declares the feature is the one that knows the mark. | A server version check: another contract for the same answer. |
| 6 | Is it acceptable that one history photo reaches Yoyos without its message when the feature is switched off? | Yes, at most one per switch-off. The founder must see it in the pull request. | Reviewer; the coordinator asked for it to be visible | The product applies the change when the app next reads its access, and the refusal stops the next photo. | Adding the mark to `POST /api/images`: another contract change. |
| 7 | What goes up first, the order links the seller sent or the history? | The links. | Reviewer | They would otherwise wait for a month of messages. | Keeping links after all the messages. |
| 8 | Which reception time and session does history keep when it becomes new? | Those of the new delivery. | Reviewer | The reader looks for the seller's reply by that time, and the notice goes to that session. | Those of the history registration. |
| 9 | How does the reader treat a history photo nobody read? | As not identified, without storing an outcome. | Reviewer | The product asks the seller in that case, and an outcome row would say that Yoyos read the photo. | Writing a false outcome; reading the photo with AI. |
| 10 | Are new E2E tests needed, and how are 6,000 messages measured? | No E2E test. The measurement uses a synthetic gateway that is not committed. | Reviewer | No screen changes, and no real number is linked. | A permanent test mode inside the app. |

Changes the gate added:

| Topic | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| Lock of the migration | The wait is bounded to 5 seconds (T1). | Reviewer | `ChatMessage` receives messages all the time. | An unbounded wait. |
| Refused taken link | Its step is not repeated in a run after it stops (T3). | Reviewer | The same request would be repeated thousands of times. | Repeating it before each history message. |
| Server or network failure on history | It stops history for that run (section 10). | Reviewer proposed, coordinator accepted | A failing server must not get thousands of attempts. | Trying every waiting message, as with new ones. |
| Missing tests | The seller's stored question and the logs have test titles (section 14). | Reviewer proposed, coordinator accepted | Two acceptance criteria had none. | Checking them only by hand. |
| iPhone | The missing `history-link` record is noted (section 2). | Reviewer proposed, coordinator accepted | The Go code is shared, and it does no harm today. | Changing the iPhone module now. |

Deferred with real risk, for the founder to decide whether it needs a task: the photo of question 6. The product risks are in the [product draft](historial-de-whatsapp-ultimo-mes-al-vinc.md#out-of-this-version).
