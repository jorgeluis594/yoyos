# Receiving WhatsApp through the official connection: technical design

**Status:** design closed, pending implementation, 31/12/2026. The review gate approved it; the founder confirms [its decisions](#questions-decided-by-the-review-gate) in the final pull request. Based on [the product definition](whatsapp-oficial-de-meta-recibir-mensaje.md). Base: branch `whatsapp-oficial-de-meta-recibir-mensaje`, commit `bb5913672`.

## 1. Technical goal

A signed notice from Meta becomes a `ChatMessage` of the right business and chat before core answers `200`; from `message_created` onward it follows the path of a phone message. The two ways of a number (phone by QR, provider) share contacts, chats and messages: a person is one contact and a message is one row, whichever way arrives first. The app knows which number is connected and does not link it again.

```text
Meta ─▶ POST /messaging-channel/notices (web) ─▶ prove ▶ parse ▶ holder of the number ▶ store per person (one transaction)
          text  ─▶ release the chat ─▶ message_created ─▶ apply-chat-message (as today) ─▶ notice to everyone who attends
          photo ─▶ message_photo_due ─▶ worker: bring, store, settle ─▶ release the chat
connect ─▶ historyRequestDueAt ─▶ minute job: ask contacts and history ─▶ Meta sends history notices ─▶ store, never publish
App ─▶ PUT linked number ─▶ { free | connected_here | connected_elsewhere }
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Where a message is stored | In the notice request, before answering. No table or queue holds raw notices: a queue would keep the text of messages that must be discarded, and Meta already retries for 7 days on `503` |
| Photo | The row is stored at once without its image; a worker job brings it. This replaces the recorded chat v1 decision that images finish inside the webhook: retries and the 2-minute wait need a job, and the job system now exists |
| Order within a chat | One operation, `releaseChatMessages`, decides what may be read now, whichever way brought the message; `POST /api/messages` also goes through it. It always publishes the whole releasable prefix in order, so concurrent callers cannot invert it |
| Wait for a photo | 120 s from the photo's `receivedAt` (initial value, adjustable, `CHAT_PHOTO_WAIT_SECONDS`), ended by a delayed event |
| Same text by two ways | 60 s (initial value, adjustable, `CHAT_COPY_WINDOW_SECONDS`) |
| Same photo by two ways | SHA-256 of the stored bytes, calculated by core for every image. The hash Meta sends is not used: its encoding is not documented |
| Way of a message | `uploadedByUserId` null means the provider brought it. No extra column |
| Person of the provider | Two columns on `Contact`, scoped to the store number they wrote to, because the phone's contacts are per number too |
| Number of a linked phone | New table `LinkedStoreNumber`, owned by `contacts`, reported by the app on every connection |
| A number that changes business | `MessagingNumberMark` remembers when each business stopped holding a number, so a message goes to whoever held the number when it was sent |
| Notice while connecting | The same table marks that a business is connecting a number; until the connection is saved, its notices get `503` and Meta repeats them |
| History request | Minute job over columns of `MessagingConnection`. No event: a lost event would leave the request unmade |
| Number check | It is also the report of the number: one call, one contract |
| App without this version | Core answers `503 SERVICE_UNAVAILABLE` for the held message: it is the only answer today's app retries without losing the message or stopping the others |
| Push of a provider message | `data.target` is always `order`; core resolves on tap whether it is an order or the customer message. An app without this version still shows and opens order notices |
| Order without seller | `sellerId` null, allowed when the order comes from a chat |
| Switches | None beyond the existing `official_whatsapp` and `whatsapp_history` |
| iOS | Receives the same contract; production and the trials are Android only |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Notice address, signature, cuts | `apps/core/src/features/messaging-connection/{presentation/notice-routes,infrastructure/meta/notices}.ts` | Reused; only `account_update` is read |
| Connection, holders by account | `…/infrastructure/messaging-connection-repository.ts`, model `MessagingConnection` | One row per company, new id per connection. No search by number or by the provider's number id |
| Sealed access | `…/infrastructure/access-seal.ts` | Only seals. `openToken` exists in `src/shared/infrastructure/token-seal.ts` |
| Provider port and fake server | `…/application/messaging-provider.ts`, `…/infrastructure/meta/{meta-messaging-provider,fake-meta-server}.ts` | No media, contacts or history operations |
| Phone message | `apps/core/src/features/chats/`: `register-mobile-message.ts`, `store-mobile-message.ts`, `infrastructure/{mobile-message-repository,mobile-message-dispatch}.ts` | Unique `(companyId, chatId, whatsappMessageId)`; `uploadedByUserId` and the image are required; a lost publication recovers only with another POST |
| Contact | `apps/core/src/features/contacts/infrastructure/contact-repository.ts` | Identity `(companyId, whatsappAccountId, whatsappLid)`, both required |
| Reading | `orders/application/{apply-chat-message,chat-message-handler,chat-message-policy,record-failed-chat-message}.ts` | Strict FIFO per chat, 8 retries, dead letter records `failed` |
| Seller of a chat order | `orders/domain/{chat-order,order-state-machine}.ts`, `CHECK "Order_seller_present"` | Seller or catalog required |
| Notice | `orders/infrastructure/chat-message-notice-repository.ts`, `notifications/application/send-chat-message-notice.ts` | One session, one device, one claim per message |
| Tapped notice | `GET /api/seller-notices/:messageId`, `shared/contracts/seller-notices.ts`, `apps/mobile/src/composition/notice-opener.tsx` | Order, or the chat in the phone's local store |
| Event bus | `src/shared/events/` | Publishes at once; no delay option |
| Images | `src/shared/images/` | Bytes stored as received; no content hash |
| Linked phone | `apps/mobile/modules/whatsapp/`, `apps/mobile/src/features/whatsapp/` | `connectionChanged` gives only the LID; local schema v10 |
| Sync answers | `apps/mobile/src/features/whatsapp/domain/sync-policy.ts` | 5xx retries that message with a backoff of up to 300 s and goes on; 403 stops everything; 400 and 413 reject |
| Automatic replies | `automatic-replies/infrastructure/not-connected-reply-sender.ts` | Always `not_connected`; stays as it is |

## 4. Gaps this design closes

1. Message, echo, history and contact notices are ignored (5.1, 5.6).
2. No search of the business by the provider's number id, nor of a number across businesses (7).
3. A contact cannot exist without a LID, nor hold the provider's person identifier (5.2, 7).
4. Nobody knows the number of the linked phone (5.7, 10).
5. A message cannot exist without an uploader or a photo without its image (6, 7).
6. The same message by two ways makes two rows (5.3).
7. Nothing makes a text wait for a photo, nor brings a photo (5.4, 5.5).
8. The access cannot be opened, and the worker does not have its key (5.5, 15).
9. Nobody asks for contacts and history (5.6).
10. A chat order requires a seller (5.8).
11. A notice requires a session, reaches one phone, and opens a chat only that phone has (5.9, 5.10).
12. The app does not know the connection and links any number (5.7, 10).
13. Nothing remembers who held a number before, nor that a number is being connected (5.1, 5.11).

## 5. Use cases

Errors are `Result`; `PERSISTENCE_UNAVAILABLE` is common to all and not repeated.

### 5.1 `receiveProviderNotice` (messaging-connection, new)

- **Input:** `ProviderDelivery` (6), already proven and parsed. **Access:** none; the signature is the authority.
- **Deps:** `findNumberHolding(externalNumberId)` (holders and marks), `isFeatureOn`, `findFeatureSwitchedOnAt`, `registerProviderMessages` (chats), `markSyncAnswered(connectionId, kind)`, `withTenant`, `log`.
- **Output:** `{ stored, duplicates, dropped }`. Any failure, or a number being connected, makes the route answer `503`.

1. Group by `externalNumberId` and person; order each group by `sentAt`, keeping the order of the delivery on a tie.
2. Read the rows and the marks of that number id in **one SQL statement**, so both come from the same snapshot: `saveConnection` replaces the mark with the row in one transaction, and the notice always sees one of the two. Choose the business with `holderAt` (6). The endings of a number are the `disconnectedAt` of its cut rows and its `ended` marks.
   - **New message.** The earliest ending at or after `sentAt` says who held the number then: it goes to that business if it still has a row of the number (cut, or connected again), and is dropped if not. Without such an ending, it goes to the connected business. Without one, it is dropped.
   - **History.** It belongs to the connected business only. What was sent at or before the last ending of **another** business is dropped, also inside the hour of the change.
   - **Nobody connected and a `connecting` mark less than 10 minutes old** (initial value, adjustable): the message without a holder is not dropped; the answer is `503`, and Meta's repetition finds the connection saved. A failed attempt removes the mark, so later repetitions are dropped with `200`.
   - `official_whatsapp` off in the chosen business: dropped.
3. For history, keep `sentAt ≥ connectedAt − 1 h`; if `whatsapp_history` was on at `connectedAt`, keep `sentAt ≥ connectedAt − 30 × 24 h`. The rest is dropped before any write.
4. Call `registerProviderMessages` per person inside that company. A failed group does not stop the others.
5. A history notice, also a declined one, marks `historyRequestedAt`; a contacts notice marks `contactsRequestedAt` and is not read further.

The route processes new messages before history when a delivery brings both. The other groups of a delivery that ends in `503` are stored; their repetition is a duplicate.

### 5.2 `resolveProviderContact` and `ensureWhatsAppContact` (contacts)

`resolveProviderContact({ storePhone, externalUserId, phone, username })`, new, inside the caller's transaction:

1. Find by `(externalStorePhone, externalUserId)`. Found: record phone and username; return it.
2. With `phone`: take the advisory lock `store_contact:{company}:{storePhone}:{phone}`, repeat step 1, and read the contacts of that store number with that phone. A contact is of a store number when its account is reported with that number in `LinkedStoreNumber` or its `externalStorePhone` is that number.
3. Exactly one, with a LID and without `externalUserId`: set both external columns on it. That is the join.
4. Otherwise insert a contact with only the external identity (`ON CONFLICT DO NOTHING`, then read).

`ensureWhatsAppContact`, changed: it also receives the reported phone. Found by LID: as today. Not found, with a phone and a reported store number: same lock and read; exactly one contact, with external identity and without LID, receives the LID. Otherwise insert as today. Nothing here merges two contacts that exist.

### 5.3 `registerProviderMessages` (chats, new) and `registerMobileMessage` (changed)

- **Input:** `{ storePhone, person, messages: readonly ProviderMessage[], history: boolean }` in the company's context. **Output:** counts of stored and duplicate.
- Transaction, at most 100 messages each (initial value, adjustable): contact → chat → `lockContact` → for each message `storeMessageCopy` → first incoming time.
- After the commit: `message_photo_due` for each stored or found row whose photo is `pending`; then, if not history, `releaseChatMessages({ chatId })`.

`storeMessageCopy(input, chatId)`, shared by both ways, under the contact lock:

| Step | Found | Result |
| --- | --- | --- |
| 1. Identifier equals `whatsappMessageId` or `pairedMessageId` | Same message | `duplicate` |
| 2. Content: an unpaired row of the **other** way, same direction, both with `sentAt` at most 60 s apart; text equal, or photo with equal caption and equal `contentHash`. The nearest in time | Same message | Its `pairedMessageId` becomes this identifier; `duplicate` |
| 3. None | — | Insert |

In 1 and 2, a history row met by a new copy becomes new: `fromHistory = false`, `receivedAt`, uploader and session of the new copy. A photo of the provider still being brought has no hash and is compared in 5.4. Text and captions are compared exactly. `receivedAt` is taken under the contact lock.

**The phone's copy of a provider row**, once matched:

| The provider row | What the same transaction does | After the commit |
| --- | --- | --- |
| Photo `pending`, matched by identifier | The row takes the phone's `imageId`, clears `photoState` and is paired. It keeps its place in the chat | Release: the photo is read with the phone's image, then the texts that waited for it |
| History photo `pending`, and the copy is new | The same, and the row becomes new with the `receivedAt`, uploader and session of the phone | Release |
| History photo `pending`, and the copy is history | Takes the image; stays history | Nothing is published |
| Photo `unavailable` | Takes the image and is paired | Release. If its event has not been read, it is read with the image; if `failed` is already recorded, it stays, and the image is only seen in the chat |
| Text held behind a photo | Paired; keeps its place | Release: it is still held, and it goes out after the photo or when the wait ends |
| History text, and the copy is new | Becomes new | Release: it waits for an earlier photo like any other |

The phone's copy of a `pending` photo with **another** identifier cannot be compared yet, so it is stored as its own row and waits behind the pending one; 5.4 joins them.

`registerMobileMessage` keeps its contract and its answers. Before storing, it applies the hold of 5.7. It no longer publishes by itself: when the message is new it calls `releaseChatMessages({ chatId, messageId })`, also for a duplicate. A message left waiting is answered `201` or `200`, because its row and its delayed event are already saved; if either publication fails, `503` as today.

### 5.4 `bringMessagePhoto` (chats, new; worker)

- **Input:** `{ companyId, chatId, messageId, mediaId }`. **Deps:** `fetchPhoto(mediaId)` (messaging-connection), `storeCompanyImage`, `settlePhoto`, `releaseChatMessages`.

1. Row gone or not `pending`, also because the phone's copy gave it the image: release the chat and end.
2. Bring the bytes and store the image. Permanent: `PHOTO_GONE`, `CONNECTION_ENDED`, `INVALID_IMAGE`, `IMAGE_TOO_LARGE`. Everything else is retried.
3. `settlePhoto`, one transaction under the contact lock, reads the row again:
   - No longer `pending`: nothing changes.
   - The same photo by the phone exists (rule 2 of 5.3): it is paired, becomes new if it was history and this one is new, and the pending row is deleted. If the phone's row is not published yet, it takes the earlier `receivedAt` of the two, so a text that came after the photo still goes after it.
   - Otherwise: set `imageId` and clear `photoState`.

   In the first two cases the image just stored is deleted after the commit.
4. Permanent failure, or retries exhausted (dead letter), under the same lock and only if the row is still `pending`: new → `photoState = 'unavailable'`; history → the row is deleted, because an old photo enters neither with nor without its caption.
5. Release the chat.

Whether the row is history is read from the row, not from the event: the phone may have made it new meanwhile.

A row that is deleted was never published, so no order, outcome or trace points to it.

### 5.5 `releaseChatMessages` (chats, new)

Input: `{ chatId, messageId? }`. Reads the new messages of the chat without `eventDispatchedAt`, of **both ways**, received in the last 7 days (the time Meta repeats a delivery), plus `messageId` whatever its age. The limit keeps an old phone message whose publication was lost from reaching an order long after. They are ordered by `(receivedAt, sentAt, id)`, applies `releasableMessages` (6), publishes each `message_created` and marks it, as `registerMobileMessage` does today. If something is left waiting for a photo, it publishes `held_messages_due` for the moment the wait ends. Called by the notice request, by `POST /api/messages`, by `bringMessagePhoto` and by the handler of `held_messages_due`.

`receivedAt` grows by at least 1 ms from one message of a delivery to the next, so the order of the delivery is kept. A chat without photos of the provider being brought publishes at once, as today.

A message whose publication is refused for good (`INVALID_EVENT`, `INVALID_STORED_DATA`) is logged and skipped, and the newer ones of the chat go on; only the request that brought that same message answers with its error, as today, and a notice from Meta answers `200`. With the bus or the database unavailable, the release stops there and answers `503`, so the order is kept.

A message affects the order once: a matched copy never has a second row, the event id is the message id, and `applyChatMessage` ends when the outcome exists.

### 5.6 `requestMessageHistory` (messaging-connection, new; minute job)

1. A database function lists the connected rows with `historyRequestDueAt ≤ now`.
2. In each company, one `UPDATE … RETURNING` claims the row by moving `historyRequestDueAt` ahead by the time since `connectedAt`, at least 1 minute and at most 15. Two workers cannot ask at once, and a worker that dies after claiming leaves the row due again.
3. Ask for the contacts if `contactsRequestedAt` is null, then for the history. Accepted, or refused because it was already requested: mark its date. Both marked: `historyRequestDueAt = null`.
4. Past `connectedAt + 24 h` without both: `historyRequestDueAt = null` and an error log. The connection does not change.

`saveConnection` sets `historyRequestDueAt = connectedAt` and clears the other two dates, also when connecting again. Feature off: the row is skipped and stays due.

`markSyncAnswered(connectionId, kind)` is the write of step 3, also used by 5.1: it sets the date if it is null and clears `historyRequestDueAt` when both are set.

### 5.7 `reportLinkedNumber`, `readNumberConnection` and `holdsPhoneMessage` (messaging-connection, new)

- `reportLinkedNumber({ accountId, phoneNumber }, access)`: finds who has that number connected, always saves the pair in the reporting company, and answers `free`, `connected_here` or `connected_elsewhere`. It works without the feature, because another business may have the number and because the number must be known before connecting. With `connected_elsewhere` the account also counts as reported, so what its phone already received keeps uploading (section 10); the other business is not named.
- `readNumberConnection(access)`: `none`, `connected` or `cut`, with the number. `none` with the feature off.
- `holdsPhoneMessage({ accountId, sentAt })`: true when the company is connected with the feature on, the account never reported its number, and `sentAt` is null or later than `connectedAt`.

### 5.8 `applyChatMessage` and `buildPendingOrder` (orders, changed)

- `ChatSourceMessage` carries `uploadedByUserId: UserId | null` and `type`. The order takes that value as seller. `resolvePending` keeps the person who resolves.
- An `image` without `imageId` returns the permanent error `PHOTO_UNAVAILABLE` before reading. The existing handler records `failed` and publishes the notice «No pudimos revisar un mensaje».
- `buildPendingOrder` accepts a null seller; `paymentSummary` accepts it when the order has `fromCatalog` or `chatId`.

### 5.9 `sendChatMessageNotice` (notifications, changed)

`claimNotice` returns the recipients instead of a session:

- `session`: as today.
- `attending`: every device with an unexpired session whose user belongs to the company, has active access and a role with `chats.attend`. The roles come from `role-permissions.ts`, never compared by name.

Each locale is described once and all devices are sent in parallel. A device with a retryable failure gets one more attempt in the same run. The claim is released only if **no** device received it or may have received it; otherwise it stays, so no phone gets it twice. `findUnclaimedNotices` of automatic replies also accepts messages without uploader.

### 5.10 `findSellerNoticeTarget` (orders, changed) and `findCustomerMessage` (orders, new)

- For a provider message, a target that today is `message` becomes the open order of the chat at the time of the tap, or `customer_message` without one.
- `findCustomerMessage(messageId)`: name of the customer, number and username of the contact, `sentAt`, `text` or `photo`, and the latest order of the chat, also closed. `CUSTOMER_MESSAGE_NOT_FOUND` for a missing message, one of another company or one of the phone. It never returns the text.

### 5.11 `connectMessagingNumber` and `disconnectMessagingNumber` (messaging-connection, changed)

- Connecting writes the `connecting` mark first, before exchanging the code, so it exists before Meta is asked to send notices. `saveConnection` removes it in its transaction; any failure removes it too. A process that dies leaves a mark that stops counting after 10 minutes. If the mark cannot be written, connecting fails with `PERSISTENCE_UNAVAILABLE` before calling Meta.
- Whenever a business stops holding a number, the same transaction writes an `ended` mark: **Desconectar** (now), and `saveConnection` when it replaces a row (its `disconnectedAt`, or now if it was connected). A cut keeps its row, which already has the date.

## 6. Domain and typing

```ts
/** Meta's identifiers stay opaque strings; none is logged. */
export type ProviderPerson = Readonly<{ externalUserId: ExternalUserId; phone: PhoneNumber | null; username: ContactUsername | null }>;
export type ProviderMessage = Readonly<{
  externalMessageId: ProtocolMessageId;
  direction: "incoming" | "outgoing";
  sentAt: Date;
  content: Readonly<{ type: "text"; text: string }> | Readonly<{ type: "image"; mediaId: string; caption: string | null }>;
}>;
export type NumberMark = Readonly<{ companyId: CompanyId; kind: "connecting" | "ended"; at: Date }>;
export type ProviderMessageGroup = Readonly<{ externalNumberId: string; person: ProviderPerson; history: boolean; messages: readonly ProviderMessage[] }>;
export type ProviderDelivery = Readonly<{
  groups: readonly ProviderMessageGroup[];
  answeredSyncs: readonly Readonly<{ externalNumberId: string; kind: "contacts" | "history"; declined: boolean }>[];
}>;

/** null: text, or a photo whose image is stored. */
export type PhotoState = "pending" | "unavailable" | null;

export type NumberConnection =
  | Readonly<{ status: "none" }>
  | Readonly<{ status: "connected" | "cut"; phoneNumber: PhoneNumber }>;
export type LinkedNumberResult = "free" | "connected_here" | "connected_elsewhere";

export type NoticeRecipients = Readonly<{ kind: "session"; sessionId: string }> | Readonly<{ kind: "attending" }>;
```

Contracts between tasks, fixed in T0 and run in the company's context:

```ts
/** Port of chats, implemented by messaging-connection. */
export type FetchPhoto = (mediaId: string, signal: AbortSignal) => Promise<Result<DownloadedImage, FetchPhotoError>>;
export type FetchPhotoError = Readonly<{
  code: "PHOTO_GONE" | "CONNECTION_ENDED" | "IMAGE_TOO_LARGE"
    | "PROVIDER_UNAVAILABLE" | "PROVIDER_REJECTED" | "PROVIDER_INVALID_RESPONSE" | "PROVIDER_UNCONFIGURED"
    | "TOKEN_SEAL_UNAVAILABLE" | "PERSISTENCE_UNAVAILABLE";
  message: string;
  providerErrorCode?: string;
}>;
/** Capability of chats, used by messaging-connection. */
export type RegisterProviderMessages = (input: Readonly<{ storePhone: PhoneNumber; person: ProviderPerson; history: boolean; messages: readonly ProviderMessage[] }>) =>
  Promise<Result<Readonly<{ stored: number; duplicates: number }>, Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "EVENT_BUS_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>>>;
/** true when this call set the date. */
export type MarkSyncAnswered = (connectionId: MessagingConnectionId, kind: "contacts" | "history") => Promise<Result<boolean, PersistenceError>>;
```

| `FetchPhotoError` | When | Treatment |
| --- | --- | --- |
| `PHOTO_GONE` | `404` for the photo, or for its download with a freshly read address | Permanent |
| `CONNECTION_ENDED` | The business has no connected row, so no access | Permanent |
| `IMAGE_TOO_LARGE` | The download passes the image limit of core and is stopped | Permanent |
| The rest | Network, time out, any other refusal, missing configuration, database | Retried; the dead letter ends it |

`INVALID_IMAGE` and `IMAGE_TOO_LARGE` of `storeCompanyImage` are also permanent.

| Type or rule | Why it exists |
| --- | --- |
| `ExternalUserId` | Branded and parsed (1 to 200 characters, no spaces): it must not be confused with a LID or a number |
| `NumberMark`, `holderAt(rows, marks, message, now)` | Pure rule of 5.1: `store` in a business, `drop` or `retry` |
| `ProviderDelivery` | What leaves `infrastructure/meta/`; no Meta field name passes it |
| `releasableMessages(messages, now, waitMs)` | Pure: a message is releasable when its photo is not `pending` and no earlier photo of the list is still `pending` within its wait |
| `isSameMessage(stored, incoming, windowMs)` | Pure: rule 2 of 5.3, used by both ways and by `settlePhoto` |
| `historyWindowStart(connectedAt, accepted)` | Pure: 1 hour or 30 × 24 hours |
| `NoticeRecipients` | A provider message has no session |

| State of a provider photo | Goes to | When |
| --- | --- | --- |
| `pending` | image stored | Brought, or given by the phone's copy with the same identifier |
| `unavailable` | image stored | Given later by the phone's copy with the same identifier |
| `pending` | `unavailable` | Cannot be brought, new message |
| `pending` | row deleted | Paired with the phone's own row of the same file, or history that cannot be brought |

`StoreOutcome.message` is reduced to what its callers use (`id`, `companyId`, `chatId`, `direction`, `sentAt`, `receivedAt`, `fromHistory`, `eventDispatchedAt`), because a row matched across ways has no phone identity to map.

## 7. Persistence

Migrations created as [the migrations skill](../../.agents/skills/database-migrations/SKILL.md) says: one short transaction per existing table, each in its own file, so none holds the lock of a table while waiting for another; `receive_messages_through_provider` with the new tables and functions; the indexes; and `validate_receive_messages_constraints`. No data is deleted or rewritten; existing rows satisfy every new constraint.

| Table | Change |
| --- | --- |
| `Contact` | `whatsappAccountId` and `whatsappLid` nullable, both or neither. New `externalStorePhone VARCHAR(16)`, `externalUserId VARCHAR(200)`, both or neither. `CHECK`: at least one identity. Unique `(companyId, externalStorePhone, externalUserId)`. Index `(companyId, phone)` |
| `ChatMessage` | `uploadedByUserId` nullable. New `pairedMessageId TEXT`, `photoState VARCHAR(20)`. `ChatMessage_content_check`: an image has `imageId` or a `photoState` of `pending` or `unavailable`, never both; a text has neither. Partial unique `(companyId, chatId, pairedMessageId)` where not null. Partial index `(companyId, chatId, receivedAt)` where `eventDispatchedAt IS NULL AND NOT fromHistory` |
| `Image` | New `contentHash VARCHAR(64)` nullable, SHA-256 in hexadecimal, written by `uploadImage` for every new image. Earlier images stay null and are never equal to another |
| `MessagingConnection` | New `contactsRequestedAt`, `historyRequestedAt`, `historyRequestDueAt`, all `TIMESTAMPTZ(3)` nullable. Index `externalNumberId`. Partial index `historyRequestDueAt` where not null |
| `LinkedStoreNumber` (new) | `companyId`, `whatsappAccountId VARCHAR(128)`, `phoneNumber VARCHAR(16)`, `reportedAt`. Key `(companyId, whatsappAccountId)`. Row isolation as `MessagingConnection`. Added to `companyTables` of account deletion |
| `MessagingNumberMark` (new) | `id`, `companyId`, `externalNumberId VARCHAR(64)`, `kind VARCHAR(20)` (`connecting` or `ended`), `at TIMESTAMPTZ(3)`. Partial unique `(companyId)` where `connecting`. Index `(externalNumberId, at)`. Row isolation as `MessagingConnection`. Added to `companyTables`. It holds no phone number or access; `ended` marks are kept while the business exists |
| `Order` | `Order_seller_present` becomes `sellerId IS NOT NULL OR fromCatalog OR chatId IS NOT NULL` |

`externalId` of a provider message holds the same identifier as `whatsappMessageId`.

`SECURITY DEFINER` functions, with the pattern and grants of `find_connected_messaging_accounts`; each returns only what is listed. The first two are `STABLE` and are called in the same statement (5.1):

| Function | Returns |
| --- | --- |
| `find_messaging_number_holders(external_number text)` | `companyId`, `connectionId`, `status`, `connectedAt`, `disconnectedAt`, `phoneNumber` of the rows with that number id |
| `find_messaging_number_marks(external_number text)` | `companyId`, `kind`, `at` |
| `find_connected_number_company(phone text)` | `companyId` of the connected row with that number |
| `list_due_history_requests(due timestamptz)` | `companyId`, `connectionId` |

Zod parses every row read, including `photoState` and the open access.

## 8. Contracts between applications

New `shared/contracts/messaging-connection.ts`, permission `chats.attend`, `Cache-Control: no-store`:

```ts
/** GET /api/messaging-connection */
export const messagingConnectionResponseSchema = z.strictObject({
  version: z.literal(1),
  connection: z.discriminatedUnion("status", [
    z.strictObject({ status: z.literal("none") }),
    z.strictObject({ status: z.literal("connected"), phoneNumber: internationalPhone }),
    z.strictObject({ status: z.literal("cut"), phoneNumber: internationalPhone }),
  ]),
});

/** PUT /api/messaging-connection/linked-number */
export const reportLinkedNumberRequestSchema = z.strictObject({ version: z.literal(1), accountId: whatsAppAccountId, phoneNumber: internationalPhone });
export const reportLinkedNumberResponseSchema = z.strictObject({ version: z.literal(1), result: z.enum(["free", "connected_here", "connected_elsewhere"]) });
```

Changes in `shared/contracts/seller-notices.ts`:

- `sellerNoticeTargetResponseSchema` adds `{ kind: "customer_message" }`. The push `data` does not change.
- New `GET /api/seller-notices/:messageId/customer-message`: `{ version: 1, buyer: { name, phone, username }, sentAt, content: "text" | "photo", latestOrder: { id, number } | null }`, the three buyer fields nullable.

| Answer | Case |
| --- | --- |
| `400 INVALID_INPUT` | Body or id not valid |
| `403` | Without `chats.attend` |
| `404 CUSTOMER_MESSAGE_NOT_FOUND` | «Este mensaje ya no está disponible.» |
| `503 SERVICE_UNAVAILABLE` | Database not available; also `POST /api/messages` of a held message, whose contract does not change |

An app without this version that taps a notice with target `customer_message` shows its existing «could not open» alert.

## 9. Events and cross-feature integration

| Event | Payload | Published by | Handler and policy |
| --- | --- | --- | --- |
| `message_created` (existing) | Unchanged | Only `releaseChatMessages`, for both ways | Unchanged |
| `message_photo_due` | `{ companyId, chatId, messageId, mediaId, history }`, event id = message id | `registerProviderMessages`, after the commit | `bring-message-photo`: concurrency 16, at most 4 per `companyId` and `history`, so history never takes the place of new photos; 20 retries from 5 s, exponential, at most 900 s (about 3 hours); 60 s per attempt; dead letter ends the photo as impossible |
| `held_messages_due` | `{ companyId, chatId }` | `releaseChatMessages`, delayed until the wait ends | `release-held-messages`: calls `releaseChatMessages`; 8 retries |

The bus gains one optional argument, `publish(name, payload, metadata, { delaySeconds })`, passed to pg-boss as `startAfter`. Nothing else of the bus changes.

`src/composition/event-handlers.ts` joins chats with `fetchPhoto` of messaging-connection; `src/app.ts` gives chats `holdsPhoneMessage`. Neither feature imports the other's internals: messaging-connection uses the `chats` entry point, and chats receives functions.

| Failure window | What happens | Effect for the user |
| --- | --- | --- |
| Core fails before the commit | `503`; Meta sends it again | The message arrives later |
| Commit done, publication fails | `503`; the repeated delivery finds the row and publishes again with the same event id | The same |
| Published, `200` lost | The repeated delivery is `duplicate`; a second `message_created` finds the outcome and ends | None |
| A notice arrives while its number is being connected | The `connecting` mark makes the answer `503`; Meta's repetition finds the connection | The message arrives later and creates its order |
| The phone's message is stored and stays waiting for a photo | Its delayed event is saved before answering; if that fails, `503` and the phone repeats | It is read after the photo |
| An older message of the chat can never be published | It is logged and skipped; the newer ones are published | None for the newer ones |
| Two callers release the same chat | Both publish the same prefix in the same order | None |
| The worker is stopped | Jobs wait in the database | Orders appear when it returns |
| A photo is brought and the job dies before settling | The retry brings it again; an image without a message remains | None |
| Meta cannot be reached for more than about 3 hours | The photo ends as impossible | «No pudimos revisar un mensaje» |
| The connection is cut with a photo still to bring | No access left: `CONNECTION_ENDED` | The same |

## 10. Mobile

| File | Change |
| --- | --- |
| `modules/whatsapp/go/internal/connection/{whatsmeow,controller}.go`, `go/bridge/connection.go`, Kotlin and Swift modules, `client.ts`, `types.ts` | `connectionChanged` and `initialize` add an optional `phoneNumber` (`+` and digits) next to `accountId`, from the linked device's own identity. The artifacts are regenerated |
| `domain/number-check.ts` (new) | Pure: result of the check, feature on or off and link checked or not → `keep`, `unlink` with its message, or `retry_later` |
| `domain/screen-state.ts` (new) | Pure: link, number of the last link, connection and feature → the rows of the product's table |
| `application/check-linked-number.ts` (new) | Reports the number on each `connected` and applies the decision |
| `application/reception-lifecycle.ts` | Does not drain the inbox while the active link is unchecked, and holds its QR until the inbox is emptied |
| `application/link-account.ts` | Unlinking an unchecked link empties the inbox before ending it; a checked one reads it completely first |
| `infrastructure/messaging-connection-api.ts` (new) | The two calls of section 8 |
| `infrastructure/{local-database,sqlite-link-store}.ts` | Schema v11 |
| `presentation/{whatsapp-link-screen,whatsapp-provider,whatsapp-status,connection-band,conversation-screen}.tsx`, translations | States of the screen, band `provider_number` with `blocked: true` and no action, notices prompt and banner with «Conectado con Meta»; es and pt-BR |
| `features/notifications/` and `src/composition/notice-opener.tsx` | `resolveOrder` becomes `resolveTarget`: an order or `customer_message` |
| `src/app/customer-message/[messageId].tsx`, `features/orders/presentation/customer-message-screen.tsx` (new) | «Mensaje de un cliente», with components of the design system |

**Local schema v11.** `whatsapp_links` adds `phone_number TEXT` and `number_checked_at INTEGER`; existing links take `started_at` as checked, since they were linked before the check existed. New table `whatsapp_account_numbers (account_id PRIMARY KEY, phone_number)`, to know the number of a chat whose link ended.

**New link.** Connected → check → only then drain. An app that dies in between checks first when it returns, because the link is still unchecked. Without `phoneNumber` from the module, the check counts as failed. When it must be undone: log out, read and delete the inbox until it is empty, end the link. Reason to empty it: what the rejected number left would be stored under the next number linked. If that is interrupted, the QR of the unchecked link waits until the inbox is emptied; a failure keeps it hidden and the next QR tries again. If the number cannot be unlinked, the screen shows why reception stopped and offers to reconnect.

**Checked link.** The number is reported on each connection. `connected_here` and `connected_elsewhere` unlink and say why, after reading the whole inbox; what was received keeps uploading. A failure changes nothing and is tried on the next connection. A successful report wakes the sync, so what core was holding leaves at once.

A checked link ends, by hand or by rejection, only after its inbox is read completely: batches repeat while there is more, a failed identity resolution does not stop it, and a failed read, save or delete keeps the link.

The number report is given up after 15 s and counts as a failed check.

The connection is read when the screen opens and when returning to the app, only with `official_whatsapp` in the access; it lives in memory.

| Sync situation | Decision |
| --- | --- |
| Core holds the message (`503`) | Stays pending with backoff; the others go on. Same code in the app of today and in the new one |
| History held | As today with a failing server: history stops until its retry |
| Number reported | Wake the sync |

## 11. Transactions and concurrency

Storing, both ways:

1. Transaction with the company's isolation.
2. Contact: by its own identity; if absent and with a number, advisory lock of store number and buyer number, read again, join or insert.
3. Chat, then `SELECT … FOR UPDATE` of the contact.
4. `storeMessageCopy` for each message; first incoming time.
5. Commit. Publications go after it.

| Simultaneous operations | Guarantee |
| --- | --- |
| Phone and provider bring a new person at once | The advisory lock makes the second one see the first |
| Two first messages of a person without a number | The unique external identity leaves one contact |
| Both copies of a message at once | The contact lock makes the second one compare with the first |
| The phone's photo arrives while the provider's is being brought | With another identifier, both rows exist for a moment. The phone's waits behind the pending one, and `settlePhoto` leaves only the phone's, in the place of the first. After 2 minutes the phone's is read, and the other is deleted without being published |
| The phone's copy, with the same identifier, arrives while the worker brings the photo | The row takes the phone's image under the lock; the worker finds it is no longer `pending` and deletes its own image. One row, one event |
| The phone's copy of a held text arrives | One row; only the release publishes it, after the photo |
| Storing and reading the same contact | `applyChatMessage` takes the same row lock; the order is always advisory lock, then contact, so they cannot deadlock |
| Desconectar while a delivery is stored | The delivery that already found its holder is stored: it was sent before |
| Two businesses pass a number while late messages arrive | The dates of the marks decide, not the moment of the delivery |
| Two jobs request history | The claim of 5.6 lets one through |
| Two claims of a notice | As today, `FOR UPDATE` of the outcome |

No external call happens inside a transaction.

## 12. Code organization

- **messaging-connection:** `domain/{provider-delivery,number-holder,history-window,number-connection}.ts`; `application/{receive-provider-notice,request-message-history,report-linked-number,read-number-connection,holds-phone-message}.ts`; `infrastructure/access-seal.ts` adds `openAccess`; `infrastructure/meta/{message-notices,message-mapping}.ts` new, `meta-messaging-provider.ts` adds `fetchPhoto`, `requestContacts`, `requestHistory`; `presentation/number-routes.ts` new.
- **chats:** `domain/{provider-message,message-copy,release}.ts`; `application/{fetch-photo,register-provider-messages,bring-message-photo,release-chat-messages}.ts`; `infrastructure/message-copy-repository.ts`; `register-provider-messages.ts` for the wiring.
- **contacts:** `application/resolve-provider-contact.ts`; `infrastructure/linked-store-number-repository.ts`.
- **orders, notifications, shared/images, shared/events:** the changes of 5.8 to 5.10, 7 and 9 in their existing files; `orders/application/find-customer-message.ts` new.

`Meta` appears only in `infrastructure/meta/`, `META_*`, composition, tests and user texts. No country appears in types, tables, events or logs.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `provider_messages_stored` | info | After each group | `["companyId","chatId","history","stored","duplicates","photos","oldestDelayMs"]` |
| `provider_messages_dropped` | info | Notice request | `["reason","count"]`, reason `no_holder`, `held_by_another_business`, `feature_off`, `outside_window`, `unsupported_type` |
| `messaging_notice_invalid` (existing) | error | Notice request | `["invalidCount","field"]` |
| `provider_messages_retry_requested` | info | Notice request, number being connected | `["count"]` |
| `provider_messages_store_failed` | error | Notice request | `["companyId","history","errorCode"]` |
| `provider_contact_joined` | info | Either way | `["companyId","contactId","way"]` |
| `message_copy_paired` | info | Either way | `["companyId","messageId","by","deltaMs"]`, by `identifier`, `text`, `photo` |
| `message_photo_stored`, `message_photo_retry`, `message_photo_failed` | info, warn, error | Worker | `["companyId","messageId","history","attempt","errorCode","durationMs"]` |
| `held_messages_released` | info | Worker | `["companyId","chatId","count"]` |
| `message_release_skipped` | error | Notice request, `POST /api/messages`, worker | `["companyId","chatId","messageId","errorCode"]` |
| `message_history_requested`, `message_history_declined` | info | Worker, notice request | `["companyId","connectionId","elapsedMs"]` |
| `message_history_request_failed` | warn; error when the 24 hours end | Worker | `["companyId","connectionId","kind","errorCode","providerErrorCode"]` |
| `mobile_message_held` | info | `POST /api/messages` | `["companyId"]` |
| `linked_number_reported` | info | Number route | `["companyId","result"]` |
| `notifications_notice_sent` (existing) | info | Worker | adds `["devices","failedDevices"]` |

`oldestDelayMs`, between sending and storing, is the measure of the product's hypothesis. Never logged: texts, captions, numbers, usernames, LIDs, the provider's identifiers of people, messages or media, the access, media addresses or notice bodies.

## 14. Tests

**Core, unit**

- `test("a text and a photo of a message notice become provider messages")`
- `test("an echo becomes an outgoing message to its recipient")`
- `test("audio, reaction, edit, deletion and group messages are ignored without an error")`
- `test("one unreadable message does not drop the others of its delivery")`
- `test("history in parts out of order gives the same messages")`
- `test("a declined history is read as answered")`
- `test("without acceptance only the hour before the connection is kept")`
- `test("with acceptance 29 days enter and 31 days do not")`
- `test("a text waits for an earlier photo and is released after two minutes")`
- `test("equal texts 60 seconds apart by two ways are the same message and 61 are not")`
- `test("two photos without caption are the same only with the same file")`
- `test("a chat order without a person has no seller")`
- `test("a notice reaches every phone once and is not released after one delivery")`
- `test("the history request ends with an error after 24 hours")`
- `test("a message belongs to the business that held the number when it was sent")`
- `test("history from the time of another business is dropped")`

**Core, integration**

- `test("a provider person joins the only phone contact with that number")`
- `test("two contacts with the number, an unreported store number or a different person give a separate contact")`
- `test("a late phone message enters the chat the provider created")`
- `test("both ways storing the same person at once leave one contact")`
- `test("a message repeated three times is stored and published once")`
- `test("uno más written twice stays two messages")`
- `test("a history copy that arrives as new is published once")`
- `test("a repeated phone upload of a paired message is a duplicate")`
- `test("a photo that is the phone's file leaves one message")`
- `test("a phone copy gives its image to the pending photo and the order changes once")`
- `test("a phone copy gives its image to a pending history photo and it is read as new")`
- `test("a phone copy of a held text does not go before the photo")`
- `test("a phone photo with another identifier keeps the place of the pending one")`
- `test("a worker that finishes after the phone's copy leaves one image and one event")`
- `test("a phone text waits for a provider photo and is answered as stored")`
- `test("a chat without pending photos publishes a phone message at once")`
- `test("a message that can never be published does not stop the newer ones of its chat")`
- `test("a photo that cannot be brought is announced and its text is not read")`
- `test("each business receives only the messages of its number")`
- `test("a text sent before a cut is stored and one sent after is not")`
- `test("a late message of a business that disconnected does not enter the next one")`
- `test("a notice while the number is being connected answers 503 and its repetition is stored")`
- `test("a failed connection stops asking for repetitions")`
- `test("connecting leaves no mark when it ends, and disconnecting or changing the number leaves its date")`
- `test("two workers request the history once")`
- `test("a worker restarted after the claim requests the history again")`
- `test("a history notice ends the request")`
- `test("a store failure answers 503 and the repeated delivery completes it")`
- `test("an unreported number is held after the connection and accepted before it")`
- `test("a number connected in another business is reported without its name")`
- `test("a history request Meta says was already made counts as done")`
- `test("warehouse keepers and other businesses get no notice")`
- `test("the notice opens the open order and otherwise the customer message")`
- `test("deleting a business deletes its linked numbers and number marks")`

**Mobile**

- `test("a new link is not drained until its number is checked")`
- `test("a connected number is unlinked, its inbox emptied and the reason shown")`
- `test("a failed check stops the link only with the feature on")`
- `test("a link checked before the update stays when the check fails")`
- `test("each row of the WhatsApp screen table shows its text and action")`
- `test("the chat of the connected number blocks sending and keeps the draft")`
- `test("the customer message shows who wrote, when and the latest order")`
- `test("a customer message that no longer exists says so")`
- Go: `connected event carries the own number of the linked device`

**Web E2E:** `test("a text and a photo received through Meta build one order without a seller")`, with the fake Meta server.

Manual checks: section [Final verification](#final-verification) and the product's table «Before the first client».

## 15. Limits and checks during implementation

**Accepted limits**

- A phone photo uploaded before this version has no hash: if Meta brings it again, it appears twice.
- When some phones of a team received a notice and one failed twice, that one does not get it. Repeating would notify the others twice.
- If the phone's photo has another identifier and Meta's copy can never be brought, the phone's is read and the other still gives «No pudimos revisar un mensaje»: nothing proves that they are the same.
- A message that Meta delivers between the end of its window and the request that finishes the connection finds neither connection nor mark. It only happens if the account was already subscribed, and lasts what the browser takes to send the request.
- When one way stored only the second of two equal messages and the other brings them in separate deliveries, or in separate groups of 100, the first joins that stored row by its content and the second finds it by its identifier: one of the two does not enter. It follows from step 2 of 5.3.
- A held message of an old app is asked again up to every 5 minutes.
- After the 24 hours Yoyos only logs the error of the history request; the business must connect again.

**Checked in Meta's pages on 31/12/2026, not tried**

- Contacts and history are requested with `POST /{number id}/smb_app_data` and `sync_type` `smb_app_state_sync` or `history`; a photo is `GET /{media id}` followed by a download with the access, whose address lasts 5 minutes.
- «Synchronization errors» of the error codes page: `2593107`, the request was already made (once for contacts, once for history), which the adapter answers as success; `2593108`, outside the 24 hours, which stays a failure.

**To check while implementing**

| Check | If it is not so |
| --- | --- |
| With an own number: what Meta answers for a photo it no longer has. Only `404` means gone; the Graph API may answer `400`, code 100, subcode 33 (not confirmed for media) | The photo is retried for about 3 hours before the seller is told; that answer is mapped to gone too |
| A later history photo of an outgoing message says who the other person is (the page shows `from` but no thread) | Those photos cannot be placed and do not enter; it is said in `docs/whatsapp.md` |
| How a group message is marked (no page read says it; onboarding excludes groups). Assumption: a `group_id` field | The trial with a group decides; without a mark nothing else tells it apart |
| How long Meta waits for the answer | Each group of 100 is committed apart, so a repeated delivery continues where it was |
| The mobile module returns the photo's bytes untouched, and the device's own identity carries the number | The photo is compared by nothing else and would count twice; the number check fails and the QR is not linked |
| `startAfter` works in the installed pg-boss (the bus already accepts a dead letter without an ordering key) | The wait would end with a minute job, up to 60 s later |
| The worker receives `MESSAGING_CONNECTION_TOKEN_KEY`, `META_API_URL`, `META_API_VERSION` and `META_TIMEOUT_MS`. `compose.prod.yaml` lists none of them, for web either. The app secret is not needed there | Editing `compose.prod.yaml` needs the user's explicit request; the variables are set in Coolify |
| A download sends the access only to `https`, or to the origin of `META_API_URL` | Rule of the adapter, not a check |

**Deferred with real risk:** nobody gets a push when Meta cuts the connection, so orders stop unnoticed until someone opens a screen. The product recommends its own task before the second client.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1   T0 schema and contracts
Wave 2   T1 one chat for two ways │ T2 orders and notices │ T3 what Yoyos asks Meta, and the number │ T4 app: linking and screen
Wave 3   T5 receive from Meta (after T1, T2 and T3)
```

6 tasks. Not fewer: T0 frees four tasks that run at once; T1 (chats, contacts), T2 (orders, notifications and its small app screen), T3 (messaging-connection, outgoing) and T4 (app, native module) are different areas, of about 1,000 to 1,500 lines each except T1, which is expected to pass 1,500: splitting it would put two tasks in the same files of `chats`; T5 works in T3's feature but needs T1, and together they would pass 2,500 lines. Estimates include tests.

Shared files touched by more than one task of wave 2, with additions only: `contacts/index.ts` (T1, T3) and the mobile translations (T2, T4). T4 uses the contracts of T0 with a fake; it is tried against core in the final verification.

### T0. Schema and shared contracts

**Scope:** the migration and functions of section 7, `prisma/schema.prisma`, `companyTables`, the contracts of section 8, and the types of section 6 that two tasks share: provider messages and deliveries, `FetchPhoto` with its errors, `RegisterProviderMessages`, `MarkSyncAnswered`, `NumberMark`, `NoticeRecipients` and `NumberConnection`. Existing readers compile with the nullable columns and answer `INVALID_STORED_DATA` for a null they do not handle yet.
**Out of scope:** any new behavior or route.
**Acceptance criteria:**
1. A database with contacts, messages, orders and a connection migrates without losing or changing a row.
2. A contact without any identity, an image without file or state, and an order without seller, catalog or chat are refused by the database.
3. With company A's context, B's `LinkedStoreNumber` and `MessagingNumberMark` rows are not visible.
4. The existing test suites pass unchanged, except for types.
**Tests:** `deleting a business deletes its linked numbers and number marks`, plus constraint and isolation tests of the migration.
**Files:** modifies `apps/core/prisma/schema.prisma`, `account-deletion/infrastructure/company-tables.ts`, `shared/contracts/seller-notices.ts`, `chats/infrastructure/mobile-message-repository.ts`, `apps/core/evals/lib/production.ts`; creates the migration, `shared/contracts/messaging-connection.ts`, `chats/domain/provider-message.ts`, `chats/application/{fetch-photo,register-provider-messages}.ts` (types only), `messaging-connection/domain/{provider-delivery,number-connection}.ts`, `messaging-connection/application/mark-sync-answered.ts` (type only). Pattern: `prisma/migrations/20261231023532_add_messaging_connection/migration.sql`.
**Review:** own — isolation, constraints on existing tables, web and mobile contract.
**Depends on:** nothing.
**Implementation notes:** `NoticeRecipients` goes in `orders/domain/seller-notice.ts`; indexes on the existing `ChatMessage`, `Contact` and `MessagingConnection` are built `CONCURRENTLY`, each in its own re-runnable migration file ([persistence.md](../persistence.md)); constraints on existing tables are added `NOT VALID` and validated in a separate statement outside the transaction that adds them, with a bounded `lock_timeout`.

### T1. One chat for two ways

**Scope:** 5.2, 5.3, 5.4 and 5.5; `contentHash` in `uploadImage`; the delay of the event bus; the events `message_photo_due` and `held_messages_due` with their handlers and policies, exported and with `fetchPhoto` as a port.
**Out of scope:** Meta's format, the notice route, the real `fetchPhoto` and registering the handlers (T5), holding old apps.
**Acceptance criteria:**
1. Carla has Pedido #1042 by the phone, whose number is reported; a provider group with her number stores «agrega una gorra» in the same chat.
2. With two contacts of that number, or an unreported store number, a separate chat is created.
3. «quiero 2 gorras» as new by the phone and as history by the provider with another identifier, 3 s apart: one row, one `message_created`.
4. «uno más» twice in 10 s by the provider: two rows, two events.
5. A photo and then «en M»: the text is published after the photo; if the photo takes more than 2 minutes, the text goes first.
6. Two different photos without caption 5 s apart, one by each way: two rows. The same file: one.
7. A photo that cannot be brought: new, stays `unavailable` and is published; history, disappears.
8. The provider's photo of the Gorra trucker is `pending` with «en M» held behind it, and the phone uploads that photo with the same identifier: the photo is published at once with the phone's image and then the text; the worker changes nothing afterwards.
9. The same with another identifier: one row remains, before «en M», with one event.
10. A `pending` history photo that the phone uploads as new is published once, with the phone's image.
11. The phone's copy of the held «en M» is answered `200` and the text still goes after the photo.
12. In a business that only uses the QR, an older message whose event is refused for good is logged, and the next one of the chat is published and answered as today.
**Tests:** the unit titles of waiting and same message; the integration titles from `a provider person joins…` to `a photo that cannot be brought…`, except the ones listed in T5.
**Files:** modifies `chats/{store-mobile-message,register-mobile-message,composition,index}.ts`, `chats/infrastructure/{mobile-message-repository,mobile-message-dispatch,event-payloads}.ts`, `chats/application/{register-mobile-message,store-mobile-message,events}.ts`, `chats/domain/mobile-message.ts`, `contacts/{index,composition}.ts`, `contacts/domain/contact.ts`, `contacts/application/ensure-whatsapp-contact.ts`, `contacts/infrastructure/contact-repository.ts`, `shared/images/application/images.ts`, `shared/images/infrastructure/image-repository.ts`, `shared/events/{application/contracts,infrastructure/pg-boss-provider}.ts`; creates the chats and contacts files of section 12, except `linked-store-number-repository.ts`. Pattern: `chats/application/store-mobile-message.ts`.
**Review:** own — concurrency, idempotency.
**Depends on:** T0.
**Implementation notes:** inside the contact lock, read the rows that match the identifiers of the whole group and the candidates of its time window in one query each, not per message; insert in batch where the pairing allows it. No event is published and no image is stored or deleted while the lock is held.

### T2. Orders without a seller and notices to the team

**Scope:** 5.8, 5.9 and 5.10 in core; in the app, `resolveTarget` and the screen «Mensaje de un cliente».
**Out of scope:** the WhatsApp screen and linking (T4); new notice texts.
**Acceptance criteria:**
1. A message without uploader creates an order in the main branch, «Desde WhatsApp», without a seller; it can be paid and closed.
2. Resolving its unrecognized product by a person leaves that person as seller of the order it creates.
3. Kira Store with an administrator, a seller and a warehouse keeper: one notice on each phone of the first two, none on the third and none in another store.
4. Of two phones, one fails: the other gets the notice once.
5. A phone message keeps notifying only the session that registered it.
6. The notice of an unrecognized photo without an order opens «Carla Ríos · +51 988 111 222», the time and «foto»; with Pedido #1042 paid, it adds **Ver pedido #1042**.
7. A photo marked `unavailable` gives «No pudimos revisar un mensaje» and costs no AI call.
**Tests:** the unit titles of seller and notice; the integration titles of notices; the mobile titles of the customer message.
**Files:** modifies `orders/domain/{chat-order,order-state-machine,seller-notice,chat-message-outcome}.ts`, `orders/application/{apply-chat-message,chat-source-message,find-seller-notice-target}.ts`, `orders/infrastructure/chat-message-notice-repository.ts`, `orders/presentation/seller-notice-routes.ts`, `orders/composition.ts`, `chats/infrastructure/order-source-message-repository.ts`, `notifications/{application/send-chat-message-notice,infrastructure/push-device-repository,composition}.ts`, `automatic-replies/infrastructure/reply-repository.ts`, mobile `composition/notice-opener.tsx`, `features/notifications/{application/open-notice,infrastructure/seller-notice-api}.ts`; creates `orders/application/find-customer-message.ts` and the two app files of section 10. Pattern: `orders/application/find-seller-notice-target.ts`.
**Review:** own — orders, who receives a notice, web and mobile contract.
**Depends on:** T0.

### T3. What Yoyos asks Meta, and the number of the phone

**Scope:** `openAccess`; `fetchPhoto`, `requestContacts` and `requestHistory` in the adapter and in the fake server; 5.6 with its minute job and `markSyncAnswered`; the marks of 5.11; 5.7 with its routes and the hold in `POST /api/messages`; variables of the worker in `compose.yaml` and `.env.example`.
**Out of scope:** reading message notices; `compose.prod.yaml`.
**Acceptance criteria:**
1. After connecting, the fake server receives the contacts and history requests, once each, without anyone asking.
2. The first history request fails and the next succeeds within 24 hours; after 24 hours of failures there is one error and the number is still «Conectado».
3. The number of Kira Store reported by Kira gives `connected_here`; by another store, `connected_elsewhere` without saying whose; another number, `free`.
4. Connected, an account that never reported its number uploads a message sent after the connection: `503` and no row. One sent before: stored. After reporting: stored.
5. A warehouse keeper gets `403` in both routes.
6. The access appears in no log, also when the download fails.
7. Two workers at the same minute send one request; one that dies after claiming leaves it to the next minute.
8. Connecting leaves the `connecting` mark before the first call to Meta, and none after success or failure. **Desconectar**, and connecting another number, leave an `ended` mark with its date.
**Tests:** the unit title of the history request; the integration titles of unreported number, of another business, of the two workers, of the restarted worker and of the marks (`connecting leaves no mark…`).
**Files:** modifies `messaging-connection/{composition,application/messaging-provider,application/connect-messaging-number,application/disconnect-messaging-number,infrastructure/access-seal,infrastructure/messaging-connection-repository}.ts`, `…/infrastructure/meta/{meta-messaging-provider,meta-mapping,fake-meta-server}.ts`, `chats/presentation/mobile-message-routes.ts`, `composition/scheduled-jobs.ts`, `app.ts`, `compose.yaml`, `apps/core/.env.example`; creates the request, number and hold files of section 12 and `contacts/infrastructure/linked-store-number-repository.ts`. Pattern: `messaging-connection/application/cut-messaging-connection.ts` and `republishDueRepliesJob`.
**Review:** own — external integration, access, isolation between businesses, contract.
**Depends on:** T0.
**Implementation notes:** the hold of `POST /api/messages` takes the feature from the session access already loaded and ends there when it is off; otherwise one query reads the connection and the account's reported number together.

### T4. App: linking, WhatsApp screen and chat band

**Scope:** section 10 except the notices and «Mensaje de un cliente»: native module, schema v11, number check, screen, band and translations.
**Out of scope:** showing Meta's chats; new behavior in iOS beyond the shared contract.
**Acceptance criteria:**
1. Scanning with the connected number: the app unlinks by itself, says «Este número ya recibe por Meta. No hace falta vincularlo.» and uploads nothing. Then another number is linked and none of the first one's messages appear.
2. Scanning with a different number links it as today.
3. Without an answer to the check: with the feature, it is not linked and asks to try again; without it, it is linked.
4. The app is closed between the scan and the check: on opening it checks before draining.
5. After connecting, the screen says «Conectado con Meta» with the number, without **Volver a vincular**; a phone with an expired session of another number shows **Volver a vincular**.
6. After a cut, it says so and that an administrator can connect it again.
7. In a chat of the connected number, **Enviar**, **Enviar link** and **Reintentar** are blocked and the draft stays.
8. Updating with a live link keeps it and its messages.
9. A business without the feature sees its screen without loading or errors of this version.
**Tests:** the mobile titles of linking, screen and band; the Go one.
**Files:** those of section 10. Pattern: `features/whatsapp/application/reception-lifecycle.ts` and `presentation/whatsapp-status.ts`.
**Review:** own — web and mobile contract, local data migration, messages that could be lost.
**Depends on:** T0.

### T5. Receive from Meta

**Scope:** 5.1; reading messages, echoes, history and contact notices; the route; registering the handlers of T1 with the real `fetchPhoto`; the E2E; and the permanent documents (`whatsapp.md`, `message-to-order.md`, `orders.md`, `notifications.md`, `domain.md`), including the obsolete conditions of «Before the first client».
**Out of scope:** sending; enabling automatic replies.
**Acceptance criteria:**
1. «quiero el polo básico negro en M» to a connected number, without the app: an order with 1 × Polo básico · Negro · M and no seller.
2. The Gorra trucker's photo with «2 de estas»: two units.
3. «¿en qué talla?» written by the seller enters as outgoing; the buyer's «M» completes the product.
4. The same delivery three times: one message and one change.
5. An audio, a reaction, a document and a group message: nothing stored, no notice, `200`.
6. Two stores connected: each message only in its own store. Wrong signature: `403` and nothing stored.
7. Without `whatsapp_history`, history of 40 minutes before the connection is stored and of 2 hours before is not; with it, 29 days yes and 31 no. None creates an order, customer, pending or notice.
8. After **Desconectar** nothing enters; after a cut, a text sent before it does.
   A number passes from store A to store B: a message sent while A held it and delivered later enters A if it was cut, enters nowhere if A pressed **Desconectar**, and never enters B, neither as history.
9. The database fails once: `503`, and the repeated delivery leaves the message once.
10. A message notified between the subscription and the saving of the connection gets `503`; repeated, it is stored and creates its order.
11. With the number connected, «Respuestas automáticas» still says «Aún no disponible».
**Tests:** the unit titles of notices and history window; the integration titles of business, change of business, cut, connecting, `503`, repeated message and history notice; the E2E.
**Files:** modifies `messaging-connection/{composition,presentation/notice-routes,infrastructure/messaging-connection-repository,infrastructure/meta/notices,infrastructure/meta/fake-meta-server}.ts`, `composition/event-handlers.ts`; creates `application/receive-provider-notice.ts`, `domain/{history-window,number-holder}.ts`, `infrastructure/meta/{message-notices,message-mapping}.ts`, `tests/e2e/receive-official-messages.spec.ts`. Pattern: `infrastructure/meta/notices.ts` and `tests/e2e/messaging-connection.spec.ts`.
**Review:** own — external integration, isolation, idempotency.
**Depends on:** T1, T2, T3.
**Implementation notes:** find the holder and its features once per number id and delivery, not per person (the choice by `sentAt` is made in memory). Store the groups of a delivery one after another, not all at once, so a large history notice does not take every database connection.

### Final verification

1. With T4's app on the Android emulator and core with the fake server: criteria 16 to 19, 22, 24, 25, 30 and 31 of the product.
2. With Meta's test number, a text and a photo.
3. With Yoyos's own number, done by people: the product's «Before the first client» table. The feature stays off for every business until it passes. Before it, the four notice types are subscribed in the Meta app and the worker has its variables.

Results go in the pull request description.

## 17. Open items

- **Waiting for the founder:** permission to edit `compose.prod.yaml`, which declares none of Meta's variables for web or worker (section 15). No task includes it. Without them the worker cannot bring photos or ask for the history, so the feature is not switched on for anyone.
- **Deferred with real risk:** the push when Meta cuts the connection (section 15).

## Questions decided by the review gate

To be confirmed by the founder in the final pull request. All were proposed by this design, accepted by the design reviewer and approved by the coordinator.

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| 1. Where is a photo brought? | In a worker job. It replaces the recorded chat v1 rule that images finish inside the webhook | Design reviewer, approved by the coordinator | Retries and the 2-minute wait need a job, and the job system now exists | Inside the notice request: it cannot retry for hours |
| 2. Is Meta's raw notice stored? | Never; a message that Meta could not deliver in 7 days is lost | Design reviewer, approved by the coordinator | It would keep texts that must be discarded, and Meta already repeats | A table or queue of raw notices |
| 3. How long is a photo tried? | About 3 hours | Design reviewer, approved by the coordinator | It covers a passing failure of Meta and still tells the seller the same day | Giving up at the first failure: loses the photo. Trying without end: nobody learns of it |
| 4. How is Meta's person recognized? | Per store number: a store that connects a different number starts new chats with its buyers | Design reviewer, approved by the coordinator | The phone's contacts are per number too | One person per business: joins chats of different numbers |
| 5. Which images get a hash? | Every new image, product photos included; not the earlier ones | Design reviewer, approved by the coordinator | The cost is negligible and there is one path to store images | Only chat photos: a second path. Meta's own hash: its encoding is not documented |
| 6. Which businesses report the phone's number? | All, also without the feature | Design reviewer, approved by the coordinator | The number must be known before connecting | Only with the feature on: it would be known too late |
| 7. Is a notice repeated on a phone that failed twice? | Not if it arrived at another phone | Design reviewer, approved by the coordinator | Repeating would notify the others twice | Repeating the whole notice |
| 8. What happens to a photo not yet brought when the connection is cut? | «No pudimos revisar un mensaje» | Design reviewer, approved by the coordinator | The access is gone, and the seller must know | Dropping it in silence |
| 9. Does the worker receive the key that opens the access? | Yes. Until now only web had it. It is never logged | Design reviewer, approved by the coordinator | It brings the photos and asks for the history | Doing that work in web: loses the retries of the worker |
| 10. What happens to a later history photo sent by the store if Meta does not say to whom? | It does not enter | Design reviewer, approved by the coordinator | A guess could put it in another buyer's chat | Placing it by its time |
| 11. Which business gets a message of a number that changed hands? | The one that held the number when it was sent. Yoyos keeps the identifier Meta gives the number and the date each business stopped holding it, also after **Desconectar**; not the phone number nor the access | Design reviewer, approved by the coordinator | Each business receives only what is of its number, and **Desconectar** deletes the row that knew it | Comparing only with the date of the connection: drops late messages that must enter and does not recognize a number left by another business |
| 12. Does history from the time of another business enter? | No, also when both businesses have the same owner | Design reviewer, approved by the coordinator | Businesses are isolated, whoever owns them | An exception for the same owner |
| 13. What is answered to a notice of a number being connected? | `503` for at most 10 minutes, so that Meta repeats it | Design reviewer, approved by the coordinator | Messages that arrive during the change are not lost | `503` for every unknown number: Meta would repeat for days the notices of every disconnected number |
| 14. Does a phone message wait for an earlier photo from Meta? | Yes, at most 2 minutes. In a chat without one nothing changes | Design reviewer, approved by the coordinator | It is the product's rule, applied to both ways | Publishing it at once: the text would be read before its photo |
