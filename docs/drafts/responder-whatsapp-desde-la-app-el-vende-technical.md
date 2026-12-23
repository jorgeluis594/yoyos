# Answering WhatsApp from the app: technical design

**Status:** design closed, pending implementation. Based on [the product definition](responder-whatsapp-desde-la-app-el-vende.md). Base: branch `responder-whatsapp-desde-la-app-el-vende`, commit `4e551502`.

Todoist task `6jFWvXV8WrQ7rPHV`. Screen texts, visible rules and the 25 acceptance criteria are in the product definition and are not repeated here.

## 1. Technical goal

The phone stores an outgoing message, hands it once to the linked WhatsApp session and records what is known about it: accepted, certainly not sent, or in doubt. A retry reuses the same message identity. Only accepted messages enter the existing sync to core, so the history and the order reader see each one once. The order link uses the same send, with its text built by core.

```text
chat screen ── use case ──▶ SQLite row «sending» ──▶ serial send queue
                                                        │
                              native sendText ◀─────────┘
                                    │ accepted / not_sent / refused / unconfirmed
                                    ▼
                      SQLite row «sent» or failed ──(sent only)──▶ sync worker ──▶ POST /api/messages
                                    └─(link accepted or in doubt)─▶ sync worker ──▶ POST /api/orders/:id/link-actions
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Platforms | Android. The iOS Swift module is not changed. Shared code asks the client whether the native module can send; on iPhone it cannot, and the chat shows the product's iPhone notice. |
| First step | Wave 1 is the library, the native module and a proof screen. No later wave starts until the coordinator records the proof result ([proof](#proof-on-the-real-phone)). |
| Test app | One debug build with its own application id, `com.yoyos.mobile.proof`, installed **beside** the founder's Yoyos app and used for both the proof and the final verification. It talks to this branch's core on this machine through `adb reverse`. No step changes the installed app or its data, and the test app never talks to production core; the installed app keeps registering that number's messages there. Its cost is linking the WhatsApp number once more, as another linked device ([test app](#test-app)). |
| Database version 9 | One way: a build that knows only version 8 refuses to open the chats. Before the merge only the test app reaches version 9. The installed app reaches it with the first release built from `main` after the merge, and every later build comes from `main`. |
| What the library can send | Plain text to one individual chat (`…@lid`). Groups, statuses, newsletters, bots, devices and media are refused before any network use. |
| Identity | Created by Go and stored on the phone before the first attempt. Every retry sends the same `whatsappMessageId`. |
| «Certainly did not leave» | Decided by one fact: whether the message frame was handed to the socket. Before it, `not_sent`. From it on, only WhatsApp's answer counts; anything else is `unconfirmed`. |
| Library patch | A fourth patch, `patches/send-text.patch`, on the pinned whatsmeow revision: a hook just before a message's frame is written, and one lock for everything that writes an encryption session. Reason: the library's errors do not say whether the frame left, and a buyer's message decrypted during a send could lose an encryption session update. |
| Buyer's phone signal | Go stores it in the existing durable inbox as a new entry kind. Built in wave 1 because the proof measures it. If the proof says it is not reliable, T3 removes the entry kind and its use; nothing else changes. |
| Linked number | The connected account, added to `connectionChanged` and to `initialize`. `whatsapp_links.account_id` is not used: it stays empty after linking the same number again. |
| Order of sends | One serial queue for the app, in TypeScript. The time limit starts at each message's turn. |
| Double tap | A retry starts only through a conditional update from a failed state. The box and **Enviar link** also ignore taps while the previous one is being saved. |
| Local schema | Version 9 adds nullable columns and one table; `whatsapp_messages` is not rebuilt. |
| Link message text | Core builds it with the existing template and returns it through a new read, `GET /api/orders/:orderId/link-message`. Existing responses are strict in installed apps, so none of them gains a field. |
| Taken link | The existing `POST /api/orders/:orderId/link-actions` with `action: "send"`, from a durable queue on the phone. |
| «Sent from Yoyos» | One nullable column in core with the person who sent it. Null means it was not sent from Yoyos. |
| Deployment | Core first, then the app. It is not the only protection: when core answers that it does not know the new field, the app keeps the message pending and retries, so a wrong order or a core rollback delays the registration and loses nothing. |
| Initial values, adjustable | 30 s per attempt, 4000 characters, five lines, «Link enviado» for 3 s, 256 messages kept in memory for re-encryption. Constants of the mobile feature, except the last one, a Go constant. |
| Modo live | It can call `sendText` and `retryMessage` with its own author. Nothing of the bot is built. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Go connection session | `apps/mobile/modules/whatsapp/go/bridge/connection.go`, `go/internal/connection/` | Connects and receives. Each attempt creates a new whatsmeow client. `media.go` has the lease on a connected generation that sending reuses as a pattern. `connectionChanged` carries only `state`. |
| Protocol storage | `go/internal/protocolstore/` | Commits encryption state and inbox entries in one native transaction, under `Store.mu`. Reading sessions, message secrets and privacy tokens already works. Inbox contract version 2 with four entry kinds. |
| whatsmeow | `v0.0.0-20261006124319-9399289b022b`, three patches in `modules/whatsapp/patches/` | `SendMessage` accepts an id and a timeout, encrypts for the buyer's and the seller's devices, and returns the server's time or error code. |
| Android module | `android/src/main/java/expo/modules/whatsapp/WhatsAppModule.kt` | Separate dispatchers for control, inbox and images. A foreground service keeps the connection. |
| Client and its contract | `modules/whatsapp/client.ts`, `types.ts`, `wa14.contract.test.ts` | Strict schemas. The contract test forbids any method named send. |
| Local database | `apps/mobile/src/features/whatsapp/infrastructure/local-database.ts` | Version 8. A chat is ordered by `sent_at`, then `arrival_seq` (`UNIQUE`). |
| Message store and sync | `infrastructure/sqlite-message-store.ts`, `application/sync-messages.ts` | `sync_state = 'pending'` rows go to core. A repeated id is ignored. |
| Conversation | `presentation/conversation-screen.tsx`, `order-strip.tsx`, `message-bubble.tsx`, `conversation-row.tsx` | Read-only. The strip is one pressable row. |
| Suggested question | `apps/mobile/src/components/ui/question-box.tsx` | Shared by the chat and the order review; always copies. |
| Message registration | `shared/contracts/whatsapp-messages.ts`, `apps/core/src/features/chats/` | Strict body, version 1. `ChatMessage` stores who uploaded the message, not who wrote it. Asks for `chats.attend`. |
| Order link | `apps/core/src/features/orders/application/checkout.ts`, `checkout-url.ts`, `presentation/order-send-message-texts.ts` | The text is embedded in `sendUrl`, which is null without a buyer's number. Changing the subdomain kills the previous links ([Checkout](../checkout.md)). |
| Order review | `apps/mobile/src/features/orders/presentation/order-review-modal.tsx`, `application/load-order-review.ts` in core | The modal takes the order and its review by props and sends `linkAction: null`, so confirming does not count the link as taken. |
| Link actions | `shared/contracts/order-link-actions.ts`, `application/record-link-action.ts` | Idempotent by the client's `id`; core sets the time. Asks for `orders.sell`. |
| Permissions | `docs/access.md` | Administrador and Vendedor both hold `chats.attend` and `orders.sell`. |

The iOS module receives through a previous storage API and does not deliver messages to the current app, so it has no chats to answer.

## 4. Gaps this design closes

1. The library cannot send, and nothing tells «did not leave» from «no answer» (5.1, 6.1).
2. A message encrypted while another from the same buyer is decrypted can overwrite its session (11).
3. The app does not know which number is connected (5.1, 8.1).
4. The local database has no send state, and any stored message is sent to core (7.1).
5. A crash midway leaves no trace of the attempt (5.2).
6. The link text exists only inside an address that needs the buyer's number (5.3, 8.3).
7. A taken link is recorded once and dropped on failure (5.2, 9).
8. Core does not know which messages were sent from Yoyos or by whom (7.2, 8.2).

## 5. Use cases

### 5.1 Library and native module (owner: `modules/whatsapp`)

**`newOutgoingMessage`** (pure; no connection needed). Input `{ accountId, chatId }`. Output `{ id, whatsappMessageId }`. The protocol id is `3EB0` plus 18 uppercase hexadecimal characters from the system's secure random source, the library's own format. `id` comes from the existing `wa-message:v1:` encoder in `go/internal/normalization`, so there is still one encoder.

**`sendText`**. Input and output in 8.1. Flow:

1. Validate strictly: both ids are canonical LIDs, the protocol id has the format above, the text is valid UTF-8 of 1 to 65,536 bytes, the time limit is 1 to 60 s. A malformed request is `INVALID_INPUT` and nothing is sent.
2. Take a lease on the connected generation, as `AcquireMedia` does. Not connected, paused or logging out: `not_sent`.
3. The connected account is not `accountId`: `not_sent`.
4. Remember the message for re-encryption (5.1, retry requests).
5. Call `SendMessage` with a `Conversation` text, the given id, and one context that ends at the time limit or when the generation is retired.
6. The patch's hook travels in the call's context and is run by `sendDM`, just before it hands the message's node to `sendNodeAndGetData`. It is not in `sendNodeAndGetData`, which also carries key and device queries: marking one of those would turn a certain «did not leave» into a doubt. If the context has ended the hook aborts the send; otherwise it marks the frame as handed over. The mark is slightly early: `sendNodeAndGetData` can still fail before writing, because the socket is gone or the node cannot be encoded. That ends in doubt although nothing left, which is the safe side: a retry keeps the same identity, while the opposite mistake would say «did not leave» about a message that did. The library's other writer, `retryFrame`, repeats a message only after that first write, when the mark is already set, so it needs no hook.
7. Classify: answer without error, `accepted` with WhatsApp's time; answer with an error code, `refused`; any other result, `not_sent` when the frame was not handed over and `unconfirmed` when it was.

An answer without a usable time is `accepted` with no timestamp; the message keeps its attempt's time.

**Retry requests from the buyer's phone.** When a buyer's device cannot decrypt a message it asks for it again. A process-wide list of the last 256 sent messages, keyed by account, chat and id, answers through whatsmeow's `GetMessageForRetry`, also after a reconnection. It is emptied on logout. It does not survive the end of the process ([limits](#15-limits-and-checks-during-implementation)).

**Delivery signal.** A delivered, read or played receipt from the chat's other party, for ids that start with `3EB0`, becomes one `messageDelivery` inbox entry, committed before the receipt is acknowledged. Receipts from the seller's own devices, from groups and retry requests are ignored. An id sent from WhatsApp Web can share the prefix; it matches no row and has no effect.

**Connected account.** `connectionChanged` with `state: "connected"` carries `accountId`. `initialize` returns it when the service was already connected.

### 5.2 Mobile (owner: `features/whatsapp`)

All take the current `Session`; the company and the person are never an input. Use cases return when the row is stored; the attempt goes on in the queue.

**`sendText`**
- Input: `{ chatId, text }`. Output: `{ messageId }`.
- Errors: `EMPTY_TEXT`, `TEXT_TOO_LONG`, `CHAT_NOT_FOUND`, `LOCAL_STORAGE_FAILED`, `SENDING_UNAVAILABLE`.
1. Trim the text and check its length.
2. Check the company: the phone's active link, read from `LinkStore.active`, belongs to the session's company. No active link, a link of another company or a native module that cannot send: `SENDING_UNAVAILABLE`. Nothing is stored or sent.
3. Read the chat's account and link from its latest message in the company.
4. Create the identity.
5. Insert the row as `sending`, with the sender's user id.
6. Enqueue the attempt.

The company rule lives here and not only in the screen: the native module compares the account, not the company. `retryMessage` and `sendOrderLink` make the same check first.

**`runAttempt`** (internal, one at a time)
1. Call the native `sendText`.
2. Turn the result into the final state with `finishAttempt` (6.2).
3. Store it in one local transaction, together with the taken link when there is one (7.1).
4. When sent, wake the sync worker.

A failed final write is repeated once. If it fails again, the row leaves the in-flight set and `recoverInterrupted` settles it.

**`retryMessage`**
- Input: `{ messageId, reviewed }`. `reviewed` is true only right after confirming a review.
- Errors: those above plus `ALREADY_SENDING`, `REVIEW_DUE`, `ORDER_CANCELLED`, `STORE_LINK_REQUIRED`, `LINK_UNREADABLE`, `LINK_NO_LONGER_WORKS`.
1. Check the company as `sendText` does, and read the message in it. A message whose account is not the chat's current one (that of its latest message) answers `SENDING_UNAVAILABLE`, so a retry does not move the chat back to a previous number. A text goes straight to step 4.
2. For a link message, read the order's current link message from core and apply its conditions.
3. Certainly not sent: take the current text and link. In doubt: keep text and link when the link is still the current one; otherwise `LINK_NO_LONGER_WORKS`.
4. Start the attempt with the conditional update (7.1) and enqueue it. No row updated: `ALREADY_SENDING`.

**`sendOrderLink`**
- Input: `{ chatId, orderId, reviewed }`. Errors: as `retryMessage`.
1. Check the company as `sendText` does. Read the order's link message from core and apply its conditions.
2. Look for this order's latest link message in the chat that is not sent. One being sent: `ALREADY_SENDING`. One that failed: retry it by the rule of step 3 above. One in doubt whose link changed is skipped.
3. None to retry: insert a new row and its link record in one transaction, and enqueue.

**`recoverInterrupted`**: any `sending` row this process is not sending becomes `in_doubt`; a link among them counts as taken. One whose delivery signal was already recorded becomes `sent`, with its attempt's time: the signal proves the buyer has it and may not come again. It runs when the runtime is created, before any send, and each time the app returns to the foreground.

**`settleDelivered`**: called by the inbox drain for `messageDelivery` entries, inside its batch transaction. An `in_doubt` row becomes `sent` with the time it has. A `sending` row records the signal, and its attempt then ends as sent whatever its result. Any other row is untouched. An id that is unknown is ignored.

**Changed: `createSyncWorker`.** After the messages, it records pending taken links of the session's company. Its next wake is the earliest of both queues.

**Changed: `drainInbox`.** Maps the new entry kind.

**Drafts.** An in-memory map by chat in the runtime, emptied when the identity is cleared.

### 5.3 Core

**`loadOrderLinkMessage`** (owner: `features/orders`)
- Input: `{ orderId }`. Access: `OrderAccess`.
- Dependencies: `findOrder`, `loadOrderReview`, `checkoutUrl`, each returning `Result`.
- Output: `ready { number, url, reviewDue }`, `cancelled { number }` or `store_link_required { number }`.
- Errors: `ORDER_NOT_FOUND`, `PERSISTENCE_UNAVAILABLE`, `INVALID_STORED_DATA`.
1. Read the order in the company. Missing or not enabled for checkout: `ORDER_NOT_FOUND`.
2. Cancelled: `cancelled`.
3. Build the link. No subdomain: `store_link_required`.
4. Only then read the review. `reviewDue` is `entry === "link" && toReview`, the condition the order detail uses.
The route adds the text with `orderSendMessage`, the company's name and its buyer language, as the aggregate route does through `withSendUrl`. The template stays in `presentation/`, and the buyer's number is not read.

It is a read: no write and no lock. The order and its review come from two snapshots. This is accepted: the window is a few milliseconds, the next tap checks again, and confirming a review compares its own snapshot.

**Changed: `registerMobileMessage`** (owner: `features/chats`). Accepts the person who sent the message. When it is not the session's user, `isCompanyUser(userId, companyId)` checks that the person belongs to the company. `features/users` owns it: a query in `user-repository.ts` that filters by the `companyId` it receives, exported from `users/composition.ts`, because that table is read without the company isolation. An unknown person never blocks the message: it is stored without the mark and a warning is logged.

## 6. Domain and typing

### 6.1 Native outcome

```ts
export type SendOutcome =
  | Readonly<{ kind: "accepted"; timestamp: number | null }>
  | Readonly<{ kind: "not_sent" }>
  | Readonly<{ kind: "refused"; code: number }>
  | Readonly<{ kind: "unconfirmed" }>;
```

New because the library only had errors, and three of these are not failures of the call. A failed call maps to `not_sent` for `MODULE_UNAVAILABLE`, `NOT_INITIALIZED` and `INVALID_INPUT`, and to `unconfirmed` for anything else, including an unreadable answer.

### 6.2 Send state (`domain/outgoing-message.ts`)

```ts
export type SendFailure = "not_connected" | "refused" | "in_doubt";
export type SendState =
  | Readonly<{ kind: "sending"; mayHaveArrived: boolean }>
  | Readonly<{ kind: "sent" }>
  | Readonly<{ kind: "failed"; failure: SendFailure }>;
```

`StoredMessage` and the last message of `ConversationSummary` gain `send: SendState`. New because `SyncState` describes registration in core, a different lifecycle. Received and older messages read as `sent`.

`finishAttempt(attempt, outcome)`, a pure function; `attempt` has `mayHaveArrived` and `delivered`:

| Outcome | First attempt, or earlier ones certainly did not leave | An earlier attempt may have arrived |
| --- | --- | --- |
| Delivery signal seen | `sent` | `sent` |
| `accepted` | `sent` | `sent` |
| `not_sent` | `not_connected` | `in_doubt` |
| `refused` | `refused` | `in_doubt` |
| `unconfirmed` | `in_doubt` | `in_doubt` |

Transitions: `sending → sent | failed`; `failed → sending`; `failed (in_doubt) → sent` by the delivery signal. `sent` is final.

### 6.3 Order link

```ts
export type OrderLinkMessage =
  | Readonly<{ kind: "ready"; number: number; url: string; text: string; reviewDue: boolean }>
  | Readonly<{ kind: "cancelled"; number: number }>
  | Readonly<{ kind: "store_link_required"; number: number }>;
```

This is what the app receives. Core's use case returns the same without `text`, which its route adds.

`OrderId`, `OrderNumber`, `UserId` and the message brands are the existing ones.

| Layer | Types and authority |
| --- | --- |
| Go | Whether the frame left and what WhatsApp answered |
| Mobile domain | The message's state and what a retry sends |
| Core | The order's link, its text, whether a review is due, and the message history |

## 7. Persistence

### 7.1 Phone, schema version 9

One upgrade in its own transaction, as the previous ones.

Columns added to `whatsapp_messages`:

| Column | Definition | Meaning |
| --- | --- | --- |
| `send_state` | `TEXT CHECK (send_state IN ('sending','sent','not_connected','refused','in_doubt'))`, nullable | Null: received, or not sent from Yoyos; reads as sent |
| `send_may_have_arrived` | `INTEGER NOT NULL DEFAULT 0` | Kept while a message in doubt is retried |
| `send_delivered` | `INTEGER NOT NULL DEFAULT 0` | The delivery signal came during an attempt |
| `sent_by_user_id` | `TEXT`, nullable | Who sent it from Yoyos |

New table `whatsapp_link_messages`; new because a link message has an order, a link and its own queue, which no other message has:

| Column | Definition |
| --- | --- |
| `message_id` | `TEXT PRIMARY KEY REFERENCES whatsapp_messages(id)` |
| `company_id`, `order_id`, `url` | `TEXT NOT NULL` |
| `order_number` | `INTEGER NOT NULL` |
| `taken_state` | `TEXT NOT NULL CHECK (taken_state IN ('none','pending','recorded','dropped'))` |
| `taken_action_id` | `TEXT`, not null when `taken_state` is not `none` (`CHECK`) |
| `attempts`, `next_attempt_at` | `INTEGER NOT NULL DEFAULT 0`, `INTEGER` |

Indexes: `(company_id, order_id)`, and a partial one on `(company_id, next_attempt_at)` where `taken_state = 'pending'`.

Store operations:

- **Insert outgoing.** `sync_state` is `pending`. `sent_at` is the later of the phone's time and the chat's latest dated message, so a slow phone clock does not place it above what the buyer already wrote. `arrival_seq` is the next one.
- **Start a retry.** `UPDATE … SET send_state = 'sending', send_may_have_arrived = (send_state = 'in_doubt'), send_delivered = 0, sent_at, arrival_seq WHERE id AND company_id AND send_state IN ('not_connected','refused','in_doubt')`. `sent_at` and `arrival_seq` follow the insert's rule. For a link that certainly did not leave, the same transaction replaces its text and `url`.
- **Finish an attempt.** Only from `sending`. `accepted` sets `sent_at` to WhatsApp's time when it has one, and in the same transaction raises to that time the earlier `sent_at` of the chat's other `sending` rows of the company: they wait behind it, so they stay after it. An accepted or in-doubt link sets `taken_state = 'pending'` with a new `taken_action_id`: each attempt that counts is a new action, because the seller took the link again.
- **Not sent messages stay out of sync.** `nextPending`, `nextRetryAt` and the `unsynced` count add `send_state IS NULL OR send_state = 'sent'`.

WhatsApp gives times in whole seconds. Two messages in the same second are ordered by `arrival_seq`, which follows the order of the attempts.

A row's `link_id` and `company_id` are those of the chat's latest message for the same account. No link is created or claimed by sending.

### 7.2 Core

`ChatMessage.sentFromAppByUserId String?`. Migration `add_message_sent_from_app`, generated with the Prisma CLI: one nullable column without default, no backfill, with a bounded lock wait. As `uploadedByUserId`, it has no foreign key. No new policy: the table is already isolated by company. `storedRowBase` reads it as `z.string().min(1).nullable()`.

The use of the feature is measured from this column: outgoing messages with and without it.

## 8. Contracts between applications

### 8.1 Native module and TypeScript

```ts
// Added to WhatsAppClient
supportsSending(): boolean;
newOutgoingMessage(input: { accountId: string; chatId: string }): Promise<Result<{ id: string; whatsappMessageId: string }, WhatsAppError>>;
sendText(input: { accountId: string; chatId: string; whatsappMessageId: string; text: string; timeoutMs: number }): Promise<Result<SendOutcome, WhatsAppError>>;
```

- Go exposes `NewOutgoingMessage(request)` and `(*ConnectionSession).SendText(request)`, JSON in and out with `contractVersion: 1`; an empty answer means an invalid request.
- `supportsSending` is true when the native module has the method. Swift does not have it, so iPhone answers false without a platform check.
- `connectionChanged` and `initialize` gain an optional `accountId`. It is optional because Swift does not send it; without it the number is unknown.
- New inbox kind, contract version 2: `{ kind: "messageDelivery", accountId, chatId, whatsappMessageIds }`, 1 to 500 ids. TypeScript that does not know the kind already skips it.
- There are no new error codes; the 19 public ones stay.

### 8.2 `POST /api/messages`

`message` gains an optional field; the version stays at 1:

```ts
sentFromApp: z.strictObject({ userId: z.string().min(1).max(128) }).optional()
```

Accepted only with `direction: "outgoing"` and text content; otherwise 400 `INVALID_INPUT`. The response does not change. Installed apps do not send it and keep working. A core that does not know the field answers 400 with the reason `UNKNOWN_FIELD`; for a message that carries it, `message-api.ts` returns that answer as `SERVICE_UNAVAILABLE`, so the sync worker retries it with its usual backoff. Any other 400 rejects the message, as today. The user id travels because the person who syncs may not be the one who sent it.

### 8.3 `GET /api/orders/:orderId/link-message`

New file `shared/contracts/order-link-message.ts`. Permission `orders.sell`, the one of the link today. `Cache-Control: no-store`.

```ts
export const orderLinkMessageResponseSchema = z.strictObject({
  version: z.literal(1),
  message: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("ready"), number: orderNumber, url: z.url(), text: z.string().min(1).max(4000), reviewDue: z.boolean() }),
    z.strictObject({ kind: z.literal("cancelled"), number: orderNumber }),
    z.strictObject({ kind: z.literal("store_link_required"), number: orderNumber }),
  ]),
});
```

Errors: 400 invalid id, 404 `ORDER_NOT_FOUND`, 503 `SERVICE_UNAVAILABLE`. In the app every error is `LINK_UNREADABLE`.

`POST /api/orders/:orderId/link-actions` does not change.

## 9. Events and cross-feature integration

A sent message is registered as any outgoing one and publishes the existing `message_created`. No new event. Sending never changes the order.

`features/orders` on mobile exposes `order-link-composition.ts` with the link-message read, `recordLinkAction`, the load of an order with its review, and the review modal. `src/composition/whatsapp-runtime.ts` passes the operations to the WhatsApp runtime; the chat screen imports only the modal. `features/orders` does not import `features/whatsapp`.

| Failure window | What happens | Effect for the user |
| --- | --- | --- |
| The row cannot be stored | Nothing is sent | The product's notice; the text returns to the box |
| App closed after storing, before the frame | `recoverInterrupted` marks it in doubt, although it did not leave | In doubt; a retry sends it |
| App closed after the frame | Same | In doubt; the buyer does not get it twice |
| Connection lost after the frame | `unconfirmed` | In doubt |
| Accepted, and the final write fails | Repeated once, then settled by recovery | In doubt, although it was sent |
| Sent, and core unreachable | The sync worker retries, as today | «Sin sincronizar», as today |
| Sent, and core does not know `sentFromApp` | The message stays pending and is retried | «Sin sincronizar» until core is updated |
| Link accepted, and core unreachable or the app closed | The taken link stays in the queue | Recorded later; a change read before it sends no notice (accepted in the product) |
| The delivery signal arrives with no JavaScript running | It waits in the inbox | Settled when the app opens |
| Sign-out while sending | The connection stops and the attempt ends as `not_sent` or `unconfirmed`; the row is updated by id | Its state is there on the next sign-in |

## 10. Mobile

| File | Change |
| --- | --- |
| `domain/outgoing-message.ts` (new) | States, `finishAttempt`, text limit |
| `domain/draft-text.ts` (new) | Add a question to the box: empty, with text, already there |
| `domain/stored-message.ts` | `send` in the message and in the conversation summary |
| `application/ports.ts` | Send operations of the store, gateway and order-link port |
| `application/send-message.ts` (new) | `sendText`, `retryMessage`, `recoverInterrupted`, queue and `runAttempt` |
| `application/send-order-link.ts` (new) | `sendOrderLink` and the link rules `retryMessage` uses |
| `application/drain-inbox.ts`, `message-changes.ts`, `reception-lifecycle.ts`, `sync-messages.ts` | Delivery signal; notify on send changes; connected account in the status; taken links |
| `infrastructure/local-database.ts`, `sqlite-message-store.ts` | Version 9 and the operations of 7.1 |
| `infrastructure/message-api.ts` | `sentFromApp` |
| `presentation/message-composer.tsx`, `connection-band.tsx`, `message-status.tsx` (new) | Box, band, and state with reason and **Reintentar** |
| `presentation/conversation-screen.tsx`, `message-bubble.tsx`, `conversation-row.tsx`, `chat-labels.ts`, `whatsapp-status.ts`, `translations.ts` | Assembly, preview of a failed message, sending availability, es and pt-BR texts |
| `presentation/order-strip.tsx`, `use-order-link.ts` (new) | The strip becomes a container: the pressable line and, below, **Enviar link** |
| `components/ui/question-box.tsx` | The action is a prop: copy, the default, or use |
| `composition.ts`, `src/composition/whatsapp-runtime.ts` | Wiring and drafts |

`sendingAvailability(status, chatAccountId)`, pure, returns the band and whether sending is blocked, in this order: not supported, not linked or other company, expired, disconnected, connecting or number unknown, other number, available.

The screen refreshes only the newest page after a change. When it has unsent messages in older pages, it reloads from the oldest of them with the existing `listFrom`, so a message settled by its signal does not stay as failed.

Taken-link queue:

| Situation | Decision |
| --- | --- |
| 204 | `recorded` |
| Network, 429, 5xx | Stay `pending`, with the backoff of `retryDelayMs` |
| 401, 403 or no company | Stop the run; stay `pending` |
| 400, 404 | `dropped`: it can never succeed |

## 11. Transactions and concurrency

1. **Encryption session.** One session lock covers every writer of an encryption session. It is taken before `Store.mu`, it is not reentrant, and nothing waits for the network while holding it.

   | Writer | What the lock covers |
   | --- | --- |
   | Sending a message (`encryptMessageForDevices`) | Devices and keys are fetched first, without the lock. Then, under it, the sessions are read again, the message is encrypted for each device and the sessions are stored. A session that appeared after the key fetch is kept and its fetched key is discarded. |
   | Messages to the seller's own devices (`preparePeerMessageNode`) | The encryption. They do not take whatsmeow's send lock. |
   | Answering a retry request | The encryption, after any key fetch |
   | Moving a session from phone number to LID (`migrateSessionStore`) | Its own call, in its three uses: send, receive and retry answer. None of them runs inside another holder. |
   | Decrypting (`DoDecryptionTxn`) | The whole transaction |

   Clearing an untrusted identity runs inside the encryption or the decryption and takes no lock of its own. Without this lock, a decryption between the read and the write would be overwritten and a key could be used twice.
2. **One send at a time.** The TypeScript queue gives the order; whatsmeow's own send lock is the second barrier.
3. **Native threads.** `sendText` runs on its own single-thread dispatcher. It can last 30 s and does not hold the runtime lock, so disconnecting, logging out and reading the inbox do not wait for it. Retiring the connection cancels it.
4. **Two taps on Reintentar.** The conditional update changes the row once; the second finds it `sending`.
5. **Two taps on Enviar link.** The button is disabled from the first tap, and the use case runs one link operation per order at a time. The transaction that inserts a link message checks that the order has none being sent.
6. **Signal against result.** Both write in local transactions. If the signal comes first, the result reads `send_delivered`; if the result comes first, the signal finds `in_doubt`.
7. **Duplicates.** The local `id` is the primary key, and core is unique by company, chat and `whatsappMessageId`. If history brings back a message sent from Yoyos, both ignore it.

## 12. Code organization

- **Library:** `go/internal/connection/send.go` (lease and transport), `go/internal/receive/` (receipts), `go/internal/protocolstore/` (session lock, inbox kind), `go/bridge/send.go`, `patches/send-text.patch`. `build-go.sh`, `test-go.sh` and `test-build-go-contract.sh` list the patch.
- **Android:** `WhatsAppModule.kt`, a `send` dispatcher and the connected account in `ConnectionRuntime`, which is in the same file.
- **Mobile:** section 10. The logic stays in TypeScript; Go decides only what the protocol knows.
- **Core orders:** `application/load-order-link-message.ts`, a route in `presentation/order-review-routes.ts`, wiring in `composition.ts`.
- **Core chats:** domain, schema, use case and repository of the registration, wired in `register-mobile-message.ts` and `store-mobile-message.ts` at the root of the feature.
- **Core users:** `isCompanyUser` in `user-repository.ts` and `composition.ts`.

New core names use the role («sent from app», «link message»), never the platform's name. `ChatMessage.whatsappMessageId` and similar existing names are not renamed here.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `message_send_finished` | debug, development builds | Mobile | `["outcome", "failure", "refusalCode", "durationMs", "retry", "link"]` |
| `message_sends_recovered` | debug, development builds | Mobile | `["count"]` |
| `message_delivery_settled` | debug, development builds | Mobile | `["count"]` |
| `taken_link_recorded` | debug, development builds | Mobile | `["result", "attempts"]` |
| `http_request_completed` with `operation: "load_link_message"` | info | Core | `["operation", "outcome", "orderNumber"]`; `outcome` uses the existing `loaded`, `cancelled`, `unavailable` (no store link or no order) and `technical_failure` |
| `mobile_message_sender_unknown` | warn | Core | `["companyId", "messageId"]` |

Never logged: the text, the number, the link, chat and account ids, protocol ids. Go logs none of them, and its errors carry only codes.

## 14. Tests

**Go** (`scripts/test-go.sh`)
- `test("a text to an individual chat is accepted with the server's time")`
- `test("groups, statuses, devices, bots and phone-number chats are refused before the network")`
- `test("a send without a connected generation did not leave")`
- `test("a send from an account other than the connected one did not leave")`
- `test("a failure before the frame is written did not leave")`
- `test("a disconnection, a timeout and a retired generation after the frame are unconfirmed")`
- `test("a frame is not written after the time limit")`
- `test("a resend uses the given identity")`
- `test("a message decrypted while another is encrypted for the same buyer keeps both session updates")`
- `test("a session that appears after the key fetch is kept")`
- `test("own-device messages, session moves and retry answers wait for the session lock")`
- `test("a failed key fetch does not mark the message as left")`
- `test("a retry request after a reconnection finds the sent message, and after logout it does not")`
- `test("a delivery receipt from the buyer is stored before it is acknowledged; own and group receipts are not")`
- `test("the connected event carries the account")`
- `test("no error or log carries the text or an id")`

**Mobile, module**
- `test("the client sends only text and exposes no list, media or upload method")` (replaces the one that forbids sending)
- `test("a native module without the method does not support sending")`
- `test("an unreadable native answer is unconfirmed")`

**Mobile, unit**
- `test("a failed retry of a message in doubt stays in doubt, also when it did not leave")`
- `test("a delivery signal during an attempt ends it as sent")`
- `test("messages leave in order and one failure does not stop the next")`
- `test("nothing is sent when the row cannot be stored")`
- `test("a phone linked by another company stores and sends nothing, on a new message and on a retry")`
- `test("two retries of the same message start one attempt")`
- `test("a link that did not leave is retried with the current text and link")`
- `test("a link in doubt is retried with the same text, and not at all when its link changed")`
- `test("sending the order link retries its failed message instead of creating another")`
- `test("a due review, a cancelled order and a missing store link send nothing")`
- `test("a taken link is recorded after core returns, once per action")`
- `test("a link that certainly did not leave records no action")`
- `test("a core that does not know the sender field leaves the message pending; any other invalid answer rejects it")`
- `test("availability blocks an expired, unlinked, other-company or other-number chat and allows connecting")`
- `test("a question is added below the text and never twice")`

**Mobile, SQLite integration**
- `test("version 8 upgrades to 9 and its messages read as sent")`
- `test("sending and failed messages are neither synced nor counted as unsynced")`
- `test("a retried message moves to the end of its chat and its chat to the top")`
- `test("a sending row left by a closed app becomes in doubt, and its link counts as taken")`
- `test("a late delivery signal settles only a message in doubt")`

**Mobile, screens**
- `test("the box empties when the message is stored and gets the text back when it is not")`
- `test("the draft of each chat survives leaving it and is lost on sign-out")`
- `test("a failed message shows its reason and Reintentar")`
- `test("a long text stays whole and cannot be sent")`
- `test("without native sending there is no box, the notice shows and the question is copied")`
- `test("Enviar link opens the review when it is due and sends once after confirming")`
- `test("a failed condition of Reintentar shows under its message")`
- `test("Enviar link has its own row and pressing it does not open the order")`
- `test("the list says No se envió or Sin confirmar for a failed latest message")`

**Core, unit and integration**
- `test("the link message does not need the buyer's number and uses the business's language")`
- `test("the link message reports a due review, a cancelled order and a missing store link")`
- `test("an order of another company is not found")`
- `test("a message sent from the app stores who sent it")`
- `test("a sender outside the company is stored without the mark")`
- `test("a body without the new field is registered as before")`
- `test("the new field is refused on incoming and image messages")`
- `test("a message sent from the app leaves the chat's order as it was")`
- `test("a recorded send of the link arms the change notice, and without it the change is silent")`
- `test("a Vendedor reads the link message and registers a sent message")`

No web E2E: the web does not change.

**Pending manual checks:** the proof and the final verification, on the phone.

## 15. Limits and checks during implementation

**Left out**

- **Re-encryption after the process ends (real risk).** If the buyer's phone cannot decrypt a message and asks for it after Yoyos was closed, it is not sent again, and the buyer keeps seeing WhatsApp's «waiting for this message» placeholder while the seller sees it as sent. Expected to be rare. Fixing it means storing sent content in the protocol storage.
- **iPhone.** Needs its module updated first.
- **Two linked installations.** Each knows only what it sent.
- **Renaming existing core columns** that carry the platform's name.

**To check when implementing**

- That the receipt handler runs for buyer receipts addressed by LID and by phone number; the stored mapping resolves the second.
- That a debug build with its own application id signs in: it keeps the `yoyos` scheme, which core trusts, and both apps declare it.
- The keyboard with Android's edge-to-edge layout and the bottom tabs, on the phone and not only in tests.
- That iOS still type-checks and its tests pass. It cannot be built or tried on this Linux host.
- The refusal codes seen in the proof. They stay opaque; none changes the behavior.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1:  T1 library, native module and proof screen
           │
         proof on the real phone, result recorded by the coordinator
           │
Wave 2:  T2 core contracts        T3 sending from the phone's database   (in parallel)
           │                        │
Wave 3:    │                      T4 answering in the chat
           └──────────┬─────────────┘
Wave 4:             T5 sending the order link
```

| Task | Expected lines, code and tests |
| --- | --- |
| T1 | 1,500 |
| T2 | 700 |
| T3 | 1,400 |
| T4 | 1,350 |
| T5 | 1,450 |

5 tasks, and why not fewer: T1 is alone because everything depends on its proof. T2 and T3 are different applications and run in parallel without sharing files. T3, T4 and T5 work on the same mobile feature, one after the other, and any two of them joined pass 1,500 lines. T1 is at the limit and stays whole, because the proof needs all of it.

### Test app

A debug build with `ANDROID_APPLICATION_ID=com.yoyos.mobile.proof`, read by `app.config.js` for the package and to name it «Yoyos prueba»; without the variable nothing changes. Its screens come from Metro.

- **Core:** this branch's, on this machine, as a separate Compose project, `yoyos-proof`, with its own database volume. The phone stays on the USB cable.
- **What is registered there:** the messages that the linked number receives, in the demo company of that local database, history included: real conversations of the business. The proof screen registers nothing.
- **Linking:** the founder scans a new QR with the business WhatsApp. The QR is also shown on Yoyos web of the local core, so it can be scanned from the computer's screen. It takes one of the number's linked-device places. It is linked once, for the proof and the final verification.

#### Local core without paid services

`apps/core/.env` has OpenAI, Claude and R2 keys, and Compose passes that file to `web` and `worker`. A plain `docker compose up` would send the number's real conversations to the paid reader and its photos to the development bucket. An `environment` entry wins over `env_file`, so an override empties them. The coordinator writes it to `.implement-task/proof.compose.yaml`, which Git ignores:

```yaml
x-no-paid-services: &no-paid-services
  OPENAI_API_KEY: ""
  CLAUDE_API_KEY: ""
  R2_ENDPOINT: ""
  R2_BUCKET: ""
  R2_ACCESS_KEY_ID: ""
  R2_SECRET_ACCESS_KEY: ""
  R2_PUBLIC_BASE_URL: ""
services:
  web:
    environment: *no-paid-services
  worker:
    environment: *no-paid-services
```

Every Compose command for this core, from the root of the worktree, uses the project and both files. The worktree's usual stack is stopped first with `docker compose stop`, because they share ports:

```sh
proof() { docker compose -p yoyos-proof -f compose.yaml -f .implement-task/proof.compose.yaml "$@"; }
proof up --build -d
proof exec -T web pnpm seed
```

**Check before linking the number**, and again after any restart of the containers:

```sh
for service in web worker; do
  proof exec -T "$service" sh -c '
    for name in OPENAI_API_KEY CLAUDE_API_KEY R2_ENDPOINT R2_BUCKET R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_PUBLIC_BASE_URL; do
      if [ -n "$(printenv "$name")" ]; then echo "$name SET"; bad=1; else echo "$name empty"; fi
    done; exit ${bad:-0}' || echo "STOP: do not link ($service)"
done
```

It prints names, never values. The number is linked only when both services show the seven names as empty and no `STOP` appears; a container that is not running also prints `STOP`. Without the keys texts are not read and photos cannot be uploaded: received photos stay as «Sin sincronizar» in the test app, which is expected.

#### Building, installing and adb

`apps/mobile/scripts/emulator.sh` is **never** used against the phone: it has `com.yoyos.mobile` fixed and, when an install fails, it uninstalls that package, which would erase the founder's app and its data. The test app is built and installed by hand:

```sh
export PROOF=com.yoyos.mobile.proof   # PHONE is the serial shown by adb devices
cd apps/mobile
ANDROID_APPLICATION_ID=$PROOF NODE_ENV=development pnpm exec expo prebuild --platform android --no-install
(cd android && ./gradlew assembleDebug)
"$ANDROID_HOME"/build-tools/36.0.0/aapt2 dump packagename android/app/build/outputs/apk/debug/app-debug.apk   # must print $PROOF
adb -s "$PHONE" install -r android/app/build/outputs/apk/debug/app-debug.apk
adb -s "$PHONE" reverse tcp:8081 tcp:8081
adb -s "$PHONE" reverse "tcp:$WEB_PORT" "tcp:$WEB_PORT"
```

Metro runs with `EXPO_PUBLIC_CORE_URL=http://localhost:$WEB_PORT` and, for the proof, `EXPO_PUBLIC_SEND_PROOF_PHONE`. Prebuild rewrites the scripts of `apps/mobile/package.json`; that change is undone and never committed. The generated `android/` folder is built again before the emulator is used.

Rules for the phone:

- Every `adb` command names the device with `-s "$PHONE"`, and every one that acts on an app names `com.yoyos.mobile.proof` and no other.
- No command uninstalls, clears or disables `com.yoyos.mobile`, `com.whatsapp` or `com.whatsapp.w4b`.
- If the package printed is not the test app's, nothing is installed. If the install fails, work stops and the coordinator is told; nothing is uninstalled to make it fit.

#### What the founder is told before approving

1. The recipient chat, and that up to eight different messages will be sent to it.
2. A new QR to scan with the business WhatsApp, which takes one linked-device place until the end.
3. **Production also receives the test messages.** The installed app stays linked to the same number, so it registers in the real company both the replies and the messages the test app sends. Its reader can read that chat and create or change an order there, as with any real conversation.
4. The business's real conversations stay in a local database on this machine until the end of the final verification.

#### At the end

After the final verification, or when the work is abandoned, in this order:

1. Unlink the number from the test app, and check in the business WhatsApp that the device is no longer in the list.
2. `adb -s "$PHONE" uninstall com.yoyos.mobile.proof`.
3. `proof down --volumes`, which deletes the containers, their logs and the database with the real conversations. It acts only on the `yoyos-proof` project; the worktree's usual database stays.
4. Check that `docker volume ls --filter name=yoyos-proof` lists nothing.

There are no photos to delete elsewhere, because that core could not upload any.

Installing over the installed app was the alternative for the proof. It avoids one link, but replaces the founder's app, uses production core and cannot serve the final verification, which needs version 9 and a core with this branch.

### T1. Send a text from the library and prove it on the phone

**Scope:** `newOutgoingMessage`, `sendText`, the patch with its hook and session lock, retry requests in memory, the delivery signal up to the client's inbox reading, the Android module, the client, the test app's id, and the proof screen. Correct `docs/whatsapp-go-library-architecture.md`, the module's `README.md` and `wa14.contract.test.ts`.

The proof screen exists only in a build with `EXPO_PUBLIC_SEND_PROOF_PHONE`, and it opens from a chat's header. It sends only when that chat's number is known and is the one in the variable; the value is set when building and is not committed. It has **Send new**, with a numbered text, and **Resend same**, and it lists each outcome with its time and each delivery signal. It keeps the last identity and text in secure storage, so it can resend after the app is closed. It writes nothing to the message database.

**Out of scope:** the connected account in the events (T3), the local database, the chat box, core, iOS. Sending any real message: the coordinator runs the proof.

**Acceptance criteria:**
1. The Go and module tests of section 14 pass, and `build-go.sh android` builds with the four patches.
2. A send to a group or with another account returns without using the network.
3. A build without the variable has no proof screen or route to it.
4. The test app installs beside the installed one and signs in to the local core; without the variable, the application id is still `com.yoyos.mobile`.
5. On a chat whose number is unknown or is not the one configured, the screen cannot send.

**Files:** modifies `go/bridge/connection.go`, `go/bridge/pure.go`, `go/internal/connection/{controller,whatsmeow}.go`, `go/internal/receive/receiver.go`, `go/internal/protocolstore/{store,inbox}.go`, `scripts/{build-go,test-go,test-build-go-contract}.sh`, `WhatsAppModule.kt` (with `ConnectionRuntime`), `README.md`, `docs/whatsapp-go-library-architecture.md`, `apps/mobile/app.config.js`, `client.ts`, `types.ts`, `wa14.contract.test.ts`, `contract-fixtures/inbox-v2`, `presentation/chat-header.tsx`; creates `patches/send-text.patch`, `go/bridge/send.go`, `go/internal/connection/send.go`, `presentation/send-proof-screen.tsx` and its route. Pattern: `go/internal/connection/media.go`.
**Review:** own — external integration, concurrency of the encryption state.
**Depends on:** nothing.
**Implementation notes:**
- Each inbox commit is one native transaction that encodes every record. Store one `messageDelivery` entry per receipt with all its ids, not one per id, and skip an id this process already stored, because delivered, read and played receipts repeat it.

### Proof on the real phone

Run by the coordinator after T1 is reviewed, with the [test app](#test-app), after the check of its core's keys passes and with the founder's explicit yes to [what they are told](#what-the-founder-is-told-before-approving). At most eight different messages; resends add none for the buyer.

«Buyer offline» means that their WhatsApp gets nothing, while the sender stays connected. If the recipient's WhatsApp is on the same phone, airplane mode would cut both: the founder closes it by hand with «Forzar detención» in the phone's settings, which deletes nothing, and opens it to bring it back. No `adb` command is used for it. WhatsApp Web of that number stays closed. Before resending, the seller's WhatsApp must show a single check.

| # | Messages | Action | What to observe | If it is not so |
| --- | --- | --- | --- | --- |
| 1 | 1 | Send new, buyer online | The buyer receives it **once**. The outcome is `accepted`; write down whether it brings WhatsApp's time and how long it took | Stop: there is no feature |
| 2 | — | Look at the seller's own WhatsApp | The message appears there **once**, in that chat | Report it; criterion 1 of the product is not met |
| 3 | — | Resend message 1 with the **same identity**, and again ten minutes later | The outcome and its time. The buyer still sees **one**, and so does the seller's WhatsApp | Two: stop, and the message in doubt is defined again |
| 4 | 2 | **Buyer offline.** Send new and wait for `accepted`. With the buyer still offline, Resend same twice. Then the buyer connects | All copies waited on WhatsApp's server; on connecting, the buyer sees **one**, readable, and stays at one after five minutes | Two, or one that cannot be read: stop, as in 3 |
| 5 | 3 | As 4, but between the first send and the resend, close the test app with the command of step 8 and reopen it | Same. It is the real case of a message in doubt with the buyer's phone off | Same |
| 6 | — | During 1, 4 and 5, the **delivery signal** | It reaches the sending phone after each delivery, and in 4 and 5 not before the buyer connects. Write down how long it takes | Any delivered message without its signal, or a signal without delivery: not reliable, and T3 leaves it out |
| 7 | 4 | Sender without connection (airplane mode), Send new; then connect, wait, and Resend same | `not_sent` at once; nothing arrives when the connection returns; the resend arrives once | Stop |
| 8 | 5 to 7 | Send new and, right after the tap, `adb -s "$PHONE" shell am force-stop com.yoyos.mobile.proof`; reopen and Resend same. Up to three times | The buyer has each message **once**, whether or not the first attempt had left | Two: stop |
| 9 | 8 | The buyer answers while a message goes out | The answer appears in the test app, and later messages are readable on both sides | Stop: encryption state |

The coordinator records each row's result, and the refusal codes seen, in the pull request. If any step stops the work, no later wave starts.

### T2. Core: who sent it, and the order's link message

**Scope:** `sentFromApp` in the contract, its migration and registration; `GET /api/orders/:orderId/link-message`. Correct `docs/access.md` and the core part of `docs/checkout.md`.
**Out of scope:** the app; any change to existing responses.
**Acceptance criteria:**
1. A message with `sentFromApp` of a Vendedor of the company is stored with that person; the same body without the field is stored as today.
2. A sender from another company does not block the message, which is stored without the mark.
3. For order #1042 of Kira Store without a buyer's number, the read returns the Spanish text with the current link; for a Brazilian business, the Portuguese one.
4. With something to review it returns `reviewDue: true`; cancelled and without a store link return their kinds; an order of another company returns 404.
5. The core tests of section 14 pass.

**Files:** modifies `shared/contracts/whatsapp-messages.ts`, `apps/core/prisma/schema.prisma`, `apps/core/src/features/chats/{domain/mobile-message,application/register-mobile-message,infrastructure/mobile-message-repository,presentation/mobile-message-schemas,presentation/mobile-message-routes,register-mobile-message,store-mobile-message}.ts`, `apps/core/src/features/users/{composition,infrastructure/user-repository}.ts`, `apps/core/src/shared/infrastructure/logger.ts`, `apps/core/src/features/orders/{composition,presentation/order-review-routes}.ts`; creates the migration, `shared/contracts/order-link-message.ts`, `apps/core/src/features/orders/application/load-order-link-message.ts`. Pattern: `application/record-link-action.ts` and its route.
**Review:** own — contract between app and core, migration, company isolation.
**Depends on:** the recorded proof.
**Implementation notes:**
- `loadOrderReview` also reads variants, product names and quotes. Call it only after the order is known to be neither cancelled nor without a store link, and without `allRows`.

### T3. Send a text from the phone's database

**Scope:** schema version 9 complete, including the link table; states and `finishAttempt`; the store operations; the queue, `sendText`, `retryMessage` for texts, `recoverInterrupted` and `settleDelivered`; the connected account from Go to `ReceptionStatus`; drafts in the runtime. If the proof found the delivery signal unreliable, remove it from Go and the client instead of using it.
**Out of scope:** any screen (T4); link messages, taken links and `sentFromApp` in the request (T5).
**Acceptance criteria:** with the real SQLite store and a fake native client:
1. A message sent without connection ends as `not_connected`, and a retry sends it once with the same identity.
2. A runtime created over a database with a `sending` row leaves it `in_doubt`, and a retry without connection keeps it so.
3. A message that failed at 10:00 and is accepted at 18:00 is the last of its chat, with WhatsApp's time.
4. Two retries at once make one native call.
5. A sending or failed message is never sent to `POST /api/messages`.
6. After linking the same number again, the connected account is known before any message arrives.
7. With the phone linked by another company, or not linked, `sendText` and `retryMessage` return `SENDING_UNAVAILABLE`, the native module is not called and no row changes.
8. The unit and SQLite tests of section 14 for texts pass.

**Files:** in `features/whatsapp`, modifies `domain/stored-message.ts`, `application/{ports,drain-inbox,message-changes,reception-lifecycle}.ts`, `infrastructure/{local-database,sqlite-message-store}.ts`, `composition.ts`; creates `domain/outgoing-message.ts`, `application/send-message.ts`. Also `src/composition/whatsapp-runtime.ts`, and in the module `go/bridge/connection.go`, `go/internal/connection/controller.go`, `WhatsAppModule.kt`, `client.ts`, `types.ts`. Pattern: `application/drain-inbox.ts` for the use case, `sqlite-message-store.ts` for the store.
**Review:** own — idempotency and concurrency of sending, company isolation, local migration.
**Depends on:** T1 and the recorded proof.
**Implementation notes:**
- Add a partial index on `whatsapp_messages (company_id)` where `send_state = 'sending'` in the version 9 upgrade: `recoverInterrupted` runs at every return to the foreground and would otherwise scan the table.
- Settle the ids of a `messageDelivery` entry with one statement per group of ids, filtered by `account_id`, `chat_id` and `whatsapp_message_id`, which the existing unique index serves; not one statement per id.
- Read the chat's latest dated message with the same `COALESCE(sent_at, …)` expression as `whatsapp_messages_chat_sort` and `LIMIT 1`, so the insert and the retry use that index inside their transaction.

### T4. Answer in the chat

**Scope:** the box with its drafts, the band, each message's state with **Reintentar**, **Usar pregunta**, the list preview, the iPhone notice, both languages. Remove the proof screen, its route and its variable; the test app's id stays for the final verification. Correct `docs/whatsapp.md`, `docs/message-to-order.md`, the landing FAQ and its fixture.
**Out of scope:** **Enviar link** (T5); changes to the send rules (T3).
**Acceptance criteria:** product criteria 3 to 9, 18 to 21 and 25, on the emulator or in screen tests, except their part about **Enviar link**, and:
1. On iPhone, by tests, the chat shows the notice and **Copiar pregunta**, without a box.
2. Nothing of the proof screen remains.
3. The screen tests of section 14 for texts pass.

**Files:** in `features/whatsapp`, modifies `presentation/{conversation-screen,message-bubble,conversation-row,chat-header}.tsx`, `presentation/{chat-labels,whatsapp-status,translations}.ts`; creates `domain/draft-text.ts`, `presentation/{message-composer,connection-band,message-status}.tsx`. Also `components/ui/question-box.tsx`, `landing/src/content/faq.ts`, `landing/src/lib/json-ld.fixture.json`; deletes `presentation/send-proof-screen.tsx` and its route. Pattern: `presentation/order-strip.tsx` and its test.
**Review:** final. It only shows and disables; the rules of sending, the company one included, are enforced and reviewed in T3.
**Depends on:** T3.
**Implementation notes:**
- `listFrom` takes a limit. When the oldest unsent message is further back than the pages already loaded, refresh only the loaded pages; do not load the chat back to it.

### T5. Send the order link from the chat

**Scope:** `sendOrderLink`, retry of link messages, the taken-link queue in the sync worker, the strip with its button and notices, the review over the chat, and `sentFromApp` in the registration. Correct `docs/order-review.md` and the mobile part of `docs/checkout.md`.
**Out of scope:** **Enviar enlace** of the order detail, which still opens WhatsApp.
**Acceptance criteria:** product criteria 10 to 17, 22 to 24, and the part about **Enviar link** of 18 and 19, and:
1. With core unreachable after WhatsApp accepts the link, the action is recorded once when core returns, also after reopening the app.
2. A retried link in doubt that is then accepted records a second action, and one that did not leave records none.
3. A message sent from the app reaches core with its sender, also when another person of the company syncs it.
4. Against a core that answers `UNKNOWN_FIELD`, the message stays pending, and it is registered once that core knows the field.

**Files:** modifies `application/{ports,send-message,sync-messages}.ts`, `infrastructure/{sqlite-message-store,message-api}.ts`, `presentation/{order-strip,conversation-screen,translations}`, `composition.ts`, `src/composition/whatsapp-runtime.ts`, `features/orders/infrastructure/order-api.ts`; creates `application/send-order-link.ts`, `presentation/use-order-link.ts`, `features/orders/order-link-composition.ts`. Pattern: the link flow of `order-detail-screen.tsx`.
**Review:** own — idempotency, contract between app and core.
**Depends on:** T2 and T4.

### Final verification

Before the merge, with the [test app](#test-app) built from the integrated branch and its local core with the migration applied. The check of the core's keys is repeated first. The branch is not deployed to production, and the installed app is not changed; it only registers the messages of its number, as it does during the proof. Only the chat the founder named receives messages.

- Product criteria 1 to 4, 10, 14, 17, 21, 22 and 23. For 22, the phone's font size is raised and the order is «Pago parcial».
- The order of the chat is prepared in the local database, as the E2E data is, because the reader has no keys there. Its link carries this machine's address, so the check is the message and not that the buyer opens it.
- For 17, the local core is stopped before sending and started afterwards.
- Criteria 6, 16 and 24 rest on tests: the notice needs the push service, which the test app does not have.
- Criterion 19 needs a second number and is done only if the founder provides it; otherwise its tests stand.
- The iPhone criterion stays unmet in this delivery.

Results go in the pull request. Then the [end steps](#at-the-end) are done.

Release after the merge: core first, then the app, built from `main`. That build moves the phone's database to version 9 for good, so a later fix is also built from `main`, never from an earlier commit.

## 17. Questions decided by the review gate

| Question | Answer | Who decided | Reason | Discarded |
| --- | --- | --- | --- | --- |
| Is a fourth patch to the library needed? | Yes, with the hook in the direct-message send and one lock for every writer of an encryption session | Reviewer | The library's errors do not say whether the frame left, and a decryption during a send can be overwritten; the library's own send lock does not cover receiving | No patch: every failure would be in doubt and the encryption state could break. A hook in the writer shared with queries: a key fetch would count as the message |
| Is it right that the hook marks slightly early? | Yes, documented as the safe side | Reviewer, accepted by the coordinator | It can only turn «did not leave» into a doubt, and a retry keeps the identity | Marking after the write: a write that ends in an error may still have left |
| Does the proof cover the likely duplicate? | It does with the resend while the buyer is offline and the first copy waits, also after closing the app | Reviewer | It is what a message in doubt looks like with the buyer's phone off, and the library removes no duplicates | Resending only to a buyer who already has the message |
| Where is the proof installed, and which core does it use? | A test app beside the installed one, with a local core, for the proof and the final verification | Asked for by the coordinator for the final check; extended to the proof by the design; approved by the reviewer | The installed app is never replaced or moved to version 9, and the final check runs before the merge | Installing over the installed app: one link less, but it replaces the founder's app and uses production core |
| How does the local core avoid paid services? | An override that empties the OpenAI, Claude and R2 variables, checked in the containers before linking | Reviewer, accepted by the coordinator | The worktree's environment file has real keys, and real conversations would reach them | A plain `docker compose up`. Editing `apps/core/.env`: it is shared with the usual work and easy to forget |
| What happens to the real conversations at the end? | The local database is deleted together with unlinking and uninstalling | Reviewer, accepted by the coordinator | They are the business's customers | Keeping the database for later checks |
| What if the app ships before core, or core is rolled back? | The message stays pending and is retried; core first stays as the order | Reviewer proposed two ways; the coordinator asked for the cheapest | One condition in the app, no second request, and nothing is lost | Registering it without the mark: it loses who sent it. Depending only on the order: a mistake rejects messages for good |
| Who enforces that a phone linked by another company cannot send? | The use cases of T3, with their test | Reviewer, accepted by the coordinator | The native module compares the account and not the company, and a screen is not a barrier | Only the screen function of T4 |
| Is T4 reviewed on its own? | No, `final` | Reviewer, on condition of the previous answer | It has only screens | `own`: a cost without a rule to protect |
| How many tasks? | Five, none above some 1,500 lines; T1 stays whole | Reviewer asked for the split; the design set it | The former T3 was some 2,500 to 3,000 lines, and the proof needs all of T1 | Four tasks. Splitting T1 |
| Can the order and its review be read in two snapshots? | Yes | Reviewer | A window of milliseconds in a read; confirming a review compares its own snapshot | One shared snapshot: more change for no visible effect |

The routine decisions of section 2 were confirmed without objection.

**Deferred with real risk**, both in [section 15](#15-limits-and-checks-during-implementation): a message is not encrypted again after the process ends, and answering from iPhone.
