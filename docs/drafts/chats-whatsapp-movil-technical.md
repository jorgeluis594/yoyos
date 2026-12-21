# WhatsApp conversations on mobile: technical design

**Status:** design closed, pending implementation (approved by the architecture review gate in round 1 on 2026-12-21; see [Questions decided by the review gate](#17-questions-decided-by-the-review-gate)). Based on `docs/drafts/chats-whatsapp-movil.md` (approved by the product gate on 2026-12-21). Base: branch `chats-whatsapp-movil` at `e8024cc2`.

## 1. Technical goal

Mobile reads conversations and messages from `yoyos-whatsapp.db` ordered and paged by send time. It labels each conversation with the customer name cached on the phone, then the phone's number, then the username. With a connection, it asks core for two read-only projections: the customer name of each conversation's contact, and the chat's order marks with its order in progress. Core answers both from data it already stores (`Contact.customerId` → `Customer.name`; `OrderMessage` + `OrderItemChange` + `Order`). Core needs no new table, migration, event or job. Mobile adds one local SQLite schema version (v7, a send-time index) and a second one (v8, the name cache).

```text
mobile (whatsapp feature)                                   core
  yoyos-whatsapp.db ── listConversations (send time) ─┐
                    ── listMessages (send-time cursor) │
  whatsapp_contact_names (v8) ◀── refreshContactNames ─┼── POST /api/contacts/names ── contacts: findContactNames ── customers: findCustomerNames
                                                       │
  chat screen ◀── loadChatOrders ──────────────────────┴── POST /api/messages/orders ── orders: findChatOrders (OrderMessage, OrderItemChange, Order)
       └── tap mark/strip ─▶ /whatsapp/chats/order/[id] (existing OrderDetailScreen, WhatsApp tab)
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Where data lives | Messages, number and username stay on the phone as today. Core supplies only the customer name and the order projections. Message content never goes to core in a new way. |
| Customer of a conversation | `Contact.customerId` of the contact identified by `(companyId, whatsappAccountId, whatsappLid)`. Never by comparing numbers. |
| «Creó» vs «Cambió» | Derived, not stored: a message's mark is `created` when it wrote the order's lowest `OrderItemChange.seq`, `changed` otherwise. Reason: `seq` is assigned per order under the order lock, and the creating message always writes the order's first item rows (`apply-chat-message` diffs the new order's items, at least one, against an empty order and saves them with `saveMessageChanges`); `OrderItemChange` rows are never deleted, so the lowest `seq` stays with the creating message after undo or supersession. `OrderMessage.createdAt` is not used because it is the application clock, not a value assigned under a lock. Deriving it covers existing orders with no migration or backfill. |
| Which messages get a mark | An `OrderMessage` with `undoneAt` null that has at least one `OrderItemChange` row for the same order and message. Any change kind counts, including `mentioned_price_set` (the same rows «Cambios por mensajes» lists). A row with only pending changes gets none. |
| Order in progress | The chat's order (`Order.chatId` = the chat) with `cancelled = false` and `completedAt` null, most recently created first (`createdAt DESC, number DESC`, index `Order(companyId, chatId, createdAt DESC)`). Payment status and balance come from `orderStateMachine.getPaymentSummary`, the same as the order list. |
| How core finds the chat | From the request's message ids: they must all belong to one chat (otherwise 400). Mobile sends the ids of the loaded incoming messages that core knows and whose `account_id` is the conversation's account (the account of its latest message), so a conversation that mixes two WhatsApp accounts of the company still maps to one core chat. Outgoing messages are skipped: `apply-chat-message` never marks them, and every chat order has an incoming message. No LID travels in this request. |
| Contracts | `shared/contracts/message-orders.ts` (`POST /api/messages/orders`) and `shared/contracts/contact-names.ts` (`POST /api/contacts/names`), version 1, strict Zod, `Cache-Control: no-store`. |
| Batch limits | Marks: 1 to 100 message ids per request (same limit as open questions). Names: 1 to 500 contacts per request. Initial values, adjustable in the contract. |
| Permissions | Any signed-in user of the company (`requireApiCompany`), the same as `POST /api/messages/questions` and the customer screens. Row-level isolation scopes every read. |
| Mobile name cache | New table `whatsapp_contact_names` in `yoyos-whatsapp.db` (SQLCipher), keyed by company, account and chat. A `null` name from core deletes the row. A contact core does not know leaves the row untouched. Sign-out deletes nothing. |
| Send-time order on the phone | Sort key `COALESCE(sent_at, 253402300800000)` (year 10000 in ms), then `arrival_seq`. Undated messages sort after every dated one, in arrival order. Expression index `whatsapp_messages_chat_sort (company_id, chat_id, COALESCE(sent_at, 253402300800000), arrival_seq)` in schema v7. |
| Paging cursor | `{ sortAt, arrivalSeq }` of the oldest shown message replaces `beforeArrivalSeq`. Page size stays 30. |
| List preview and time | Both come from the conversation's latest dated message. A conversation with only undated messages uses its newest by arrival and shows «Fecha desconocida». Ties go by the newest `arrival_seq`. |
| Marks and strip refresh | When the chat opens, when it regains focus (returning from an order, another tab or the background), when a new message of the chat is stored or synced, and every 30 s while the chat is focused and the app is active (named constant `chatOrdersRefreshMs = 30_000` in `presentation/use-chat-orders.ts`, initial value, adjustable in code; no environment variable). Only the answer to the latest request updates the screen. A failure keeps what is shown. |
| Name refresh | When the list loads with a session (all its conversations, in batches of 500) and when a chat opens (that conversation). |
| Order opened from the chat | New route `apps/mobile/src/app/(tabs)/whatsapp/chats/order/[id].tsx` renders the existing `OrderDetailScreen` inside `OrderResultProvider`. It follows the stock-movements precedent (`apps/mobile/src/app/products/stock-movements/order/[id].tsx`). |
| Chat list rendering | Inverted `FlatList` (data newest first, as the store returns it) with `maintainVisibleContentPosition`. New height from marks, strip and older pages never moves the message being read. |
| Phone format | `formatPhone` from `@mobile/features/customers/ui-composition`, the same text as the order views. |
| Deferred | Opening the order's delivery form from an order opened in the chat goes to the **Ventas** stack (`/orders/delivery`), as it does from stock movements today. It is the one exception to product criterion 33, recorded in the product draft's «Out of this version». Fixing it is not in this version. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Local message store | `apps/mobile/src/features/whatsapp/infrastructure/sqlite-message-store.ts` | `listConversations` groups by `chat_id` and orders by `MAX(arrival_seq)`. `listMessages` pages by `beforeArrivalSeq`, newest first. `listFromArrivalSeq` serves the notice search. |
| Local schema | `apps/mobile/src/features/whatsapp/infrastructure/local-database.ts` | v6: `whatsapp_messages`, `whatsapp_links`, `whatsapp_pending_identities`, `whatsapp_identity_mappings` (with `mapped_at` and index by chat), `whatsapp_contact_profiles`. Index `whatsapp_messages_chat (company_id, chat_id, arrival_seq)`. |
| Contact data on the phone | `sqlite-message-store.ts` `nextPending` | Reads the chat's latest mapped number and its username for sync only. Other reads return `contact: { phone: null, username: null }`. |
| Domain types | `apps/mobile/src/features/whatsapp/domain/stored-message.ts` | `ConversationSummary` has no account, contact data or name. `Page = { beforeArrivalSeq, limit }`. |
| Conversations screen | `apps/mobile/src/features/whatsapp/presentation/conversations-screen.tsx` | `ListRow` titled with `abbreviateLid`, and a date and time with `dateStyle: short`. |
| Chat screen | `apps/mobile/src/features/whatsapp/presentation/conversation-screen.tsx` | Non-inverted `FlatList` newest at top. «Recibido · fecha» under each bubble. Notice search, «Aviso», `QuestionBox`, **Cargar mensajes anteriores** at the end. |
| Notice search | `apps/mobile/src/features/whatsapp/application/locate-notice-message.ts` | Loads from the notice's `arrival_seq` to the newest, then older pages. |
| Open questions (pattern) | `use-open-questions.ts`, `infrastructure/message-questions-api.ts`; core `orders/presentation/message-question-routes.ts`, `application/find-open-questions.ts`; `shared/contracts/message-questions.ts` | Mobile posts up to 100 core message ids. Core answers per message. This is the pattern for the new marks endpoint. |
| Store change notifications | `application/message-changes.ts` | `messagesVersion` changes after a stored batch, a resolution, `markSynced` and `markRejected`. |
| Contact and customer | `apps/core/prisma/schema.prisma` `Contact`, `Customer` | `Contact` is unique by `(companyId, whatsappAccountId, whatsappLid)`, with `customerId`, `phone` and `username`. `Customer.name` is nullable (an empty contact customer). |
| Contacts feature | `apps/core/src/features/contacts/` | `composition.ts` exposes `moveContactToCustomer` and has no read of names. |
| Customers feature | `apps/core/src/features/customers/composition.ts` | Exposes `findCustomerForOrder` (one id) and has no batch name read. |
| Order ↔ message links | `OrderMessage` (PK `companyId, messageId`; index `companyId, orderId, createdAt`; `undoneAt`), `OrderItemChange` (unique `companyId, messageId, orderId, position`) | Written by `apply-chat-message` (`recordProcessedMessage`) in the message's transaction. No column says that the message created the order. |
| Chat orders | `Order.chatId`, `cancelled`, `completedAt`; index `(companyId, chatId, createdAt DESC)` | `findLatestChatOrderState` in `orders/infrastructure/order-repository.ts` reads the latest chat order. Manual orders have no `chatId`. |
| Order aggregates | `orders/infrastructure/order-repository.ts` `findOrderAggregatesByIds`; `domain/order-state-machine.ts` `getPaymentSummary` | Used by the order list projection (`presentation/order-json.ts`). |
| Payment wording | `shared/orders-payment.ts` `paymentProgress`; mobile `orders/presentation/translations.ts` (`orderListPaid`, `orderListPaymentPending`, `paymentPartialLeft`) | Same wording as the order list. |
| Order detail | `apps/mobile/src/features/orders/presentation/order-detail-screen.tsx` | Needs `OrderResultProvider`. It is already reused outside **Ventas** by `app/products/stock-movements/order/[id].tsx`. |
| Phone format | `apps/mobile/src/features/customers/domain/customer.ts` `formatPhone`, exported by `customers/ui-composition.ts` | «+51 987 000 114». A number it does not recognize is returned as given. |
| Route mounting | `apps/core/src/app.ts` | `/api/messages` mounts `messageQuestionRoutes`. `isFeatureRequest` lists `/api/messages/questions`. There is no `/api/contacts` mount. |
| Unmerged attempt | `~/yoyos-conversaciones` (uncommitted, not reviewed) | Partial list and chat changes and a `TopBar` extraction. It is not normative. T2 may read it and owes it nothing. |

## 4. Gaps this design closes

1. Conversations are ordered and paged by arrival, so a history batch can put old messages on the first page ([§10](#10-mobile)).
2. The list and the chat have no contact label: no number, username or name ([§10](#10-mobile), [§8](#8-contracts-between-applications)).
3. Core has no read of customer names by contact identity ([§5.1](#51-findcontactnames-contacts)).
4. Core has no read of a message's order mark or of a chat's order in progress ([§5.2](#52-findchatorders-orders)).
5. The chat layout is not a messaging layout: no inverted list, sides, day separators or in-bubble time ([§10](#10-mobile)).
6. The order detail cannot open on top of the chat inside the WhatsApp tab ([§10](#10-mobile)).

## 5. Use cases

### 5.1 `findContactNames` (contacts)

`apps/core/src/features/contacts/application/find-contact-names.ts`.

```ts
export type ContactIdentity = Readonly<{ accountId: WhatsAppAccountId; chatId: WhatsAppChatId }>;
export type FindContactNamesInput = Readonly<{ contacts: readonly ContactIdentity[] }>;
export type ContactName = ContactIdentity & Readonly<{ customerName: string | null }>;
export type FindContactNamesError = Readonly<{ code: "INVALID_INPUT" | "PERSISTENCE_UNAVAILABLE"; message: string }>;
export type FindContactNamesDependencies = Readonly<{
  /** The company's contacts among these identities with their customer link; unknown identities are absent. */
  findContacts: (contacts: readonly ContactIdentity[]) => Promise<Result<readonly (ContactIdentity & Readonly<{ customerId: CustomerId | null }>)[], FindContactNamesError>>;
  /** Current names by customer id; a nameless customer maps to null, a missing one is absent. */
  findCustomerNames: (ids: readonly CustomerId[]) => Promise<Result<ReadonlyMap<CustomerId, string | null>, FindContactNamesError>>;
}>;
export async function findContactNames(input: FindContactNamesInput, deps: FindContactNamesDependencies): Promise<Result<readonly ContactName[], FindContactNamesError>>
```

- Access: the company comes from the tenant transaction of the request (`withTenantIsolation`), as in `findOpenQuestions`. There is no other access parameter.
- Flow: (1) 1 to 500 unique identities, else `INVALID_INPUT`. (2) `findContacts` in one query on the unique index. (3) `findCustomerNames` for the distinct non-null customer ids, in one query. (4) Return one entry per known contact. `customerName` is the customer's name, or `null` without a customer or with a nameless customer.
- `WhatsAppAccountId` and `WhatsAppChatId` are the existing brands of `chats/domain/mobile-message.ts`; no new type is created.

### 5.2 `findChatOrders` (orders)

`apps/core/src/features/orders/application/find-chat-orders.ts`.

```ts
export type OrderMarkKind = "created" | "changed";
export type OrderMark = Readonly<{ messageId: ChatMessageId; kind: OrderMarkKind; orderId: OrderId; number: OrderNumber }>;
export type OrderInProgress = Readonly<{ order: OrderAggregate; payment: PaymentSummary }>;
export type ChatOrders = Readonly<{ marks: readonly OrderMark[]; orderInProgress: OrderInProgress | null }>;
export type FindChatOrdersError = Readonly<{ code: "INVALID_INPUT" | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
export type FindChatOrdersDependencies = Readonly<{
  /** Existing: the chat of each known message, by primary key. */
  findMessageChats: (messageIds: readonly ChatMessageId[]) => Promise<Result<ReadonlyMap<ChatMessageId, ChatId>, FindChatOrdersError>>;
  /** Marks of these messages: OrderMessage not undone with at least one OrderItemChange; `created` when the message wrote the order's lowest OrderItemChange.seq. */
  findOrderMarks: (messageIds: readonly ChatMessageId[]) => Promise<Result<readonly OrderMark[], FindChatOrdersError>>;
  /** The chat's most recently created order neither cancelled nor completed, or null. */
  findOrderInProgress: (chatId: ChatId) => Promise<Result<OrderAggregate | null, FindChatOrdersError>>;
}>;
export async function findChatOrders(messageIds: readonly ChatMessageId[], deps: FindChatOrdersDependencies): Promise<Result<ChatOrders, FindChatOrdersError>>
```

- Flow: (1) 1 to 100 unique ids, else `INVALID_INPUT`. (2) `findMessageChats`. No known message gives `{ marks: [], orderInProgress: null }`. Messages of two or more chats give `INVALID_INPUT`. (3) `findOrderMarks(ids)` and `findOrderInProgress(chatId)`, both inside the request's tenant transaction. (4) `orderStateMachine.getPaymentSummary(order)`. A failure is `INVALID_STORED_DATA`. (5) Return `{ marks, orderInProgress }`.
- `findOrderMarks` is one SQL query over `OrderMessage m` with `m.messageId = ANY(ids) AND m.undoneAt IS NULL AND EXISTS (OrderItemChange c WHERE c.messageId = m.messageId AND c.orderId = m.orderId)`, joined with `Order` for `number`. `kind` is `created` when `m.messageId = (SELECT c.messageId FROM OrderItemChange c WHERE c.orderId = m.orderId ORDER BY c.seq LIMIT 1)` (seek on the unique `(companyId, orderId, seq)`). Undone and superseded rows count, so undoing the creating message leaves the next message «Cambió». Every change kind counts, including `mentioned_price_set` (review gate, question 1).
- `findOrderInProgress` runs `SELECT id … WHERE chatId = $1 AND NOT cancelled AND completedAt IS NULL ORDER BY createdAt DESC, number DESC LIMIT 1`, then `findOrderAggregatesByIds([id])`.
- Pure part: none beyond `getPaymentSummary`. The mark rule is a persistence query, and its meaning is pinned by integration tests ([§14](#14-tests)).

### 5.3 `findCustomerNames` (customers, capability)

`customers/composition.ts` exports `findCustomerNames(ids: readonly CustomerId[]): Promise<Result<ReadonlyMap<CustomerId, string | null>, …>>`, a single `findMany` in `customers/infrastructure`. Reason: contacts must not read the customers table.

### 5.4 Mobile operations (whatsapp feature)

| Operation | File | Input → output |
| --- | --- | --- |
| `listConversations` (changed) | `infrastructure/sqlite-message-store.ts` | `companyId` → `ConversationSummary[]` in send-time order with `accountId`, `contact { phone, username }`, `customerName`. |
| `listMessages` (changed) | same | `companyId, chatId, Page { before: SortCursor \| null, limit }` → newest first by sort key. |
| `listFrom` (replaces `listFromArrivalSeq`) | same | `companyId, chatId, from: SortCursor, limit` → messages from the cursor (inclusive) to the newest. |
| `findConversationContact` (new) | same | `companyId, chatId` → `{ accountId, contact, customerName }` of the chat, for the chat header. |
| `saveContactNames` (new, T3) | same | `companyId, names: { accountId, chatId, customerName: string \| null }[]` → one local transaction: upsert names, delete the `null` ones. |
| `refreshContactNames` (new, T3) | `application/refresh-contact-names.ts` | `session, conversations: { accountId, chatId }[]` → calls the names API in batches of 500. It saves each answer only if the session generation did not change. Returns `Result<void, TransportError \| StoreError>`. |
| `loadChatOrders` (new, T3) | `application/load-chat-orders.ts` | `coreMessageIds` of loaded incoming synced messages whose `accountId` is the conversation's account (newest first) → calls the marks API in batches of 100 → `{ marks: Map<coreMessageId, OrderMark>, orderInProgress }`, with `orderInProgress` from the first batch (newest messages). |
| `locateNoticeMessage` (changed) | `application/locate-notice-message.ts` | Same contract, with sort cursors instead of `arrival_seq`. |

## 6. Domain and typing

| Type | Where | Why it is new |
| --- | --- | --- |
| `SortCursor = Readonly<{ sortAt: number; arrivalSeq: number }>` | mobile `domain/stored-message.ts` | The paging position by send time. `arrivalSeq` alone no longer orders the chat. |
| `Page = Readonly<{ before: SortCursor \| null; limit: number }>` | same (replaces the current `Page`) | Same concept, new cursor. |
| `sortCursorOf(message: StoredMessage): SortCursor` | same, pure | One place maps `sentAt === null` to the undated sentinel. |
| `ConversationSummary` + `accountId`, `contact: ContactData`, `customerName: string \| null` | same | The list needs the label data. `ContactData` already exists in `domain/identity.ts`. |
| `ContactLabel = { kind: "name"; name; secondary: string \| null } \| { kind: "phone"; phone; username: string \| null } \| { kind: "username"; username } \| { kind: "identifier"; text }` and `contactLabelOf(input): ContactLabel` | mobile `domain/contact-label.ts`, pure | The label rule (name → number → username → abbreviated LID) has four variants with different secondary lines. A nameless customer is `customerName: null` (core sends `null` for it). |
| `OrderMark`, `ChatOrders` | mobile `domain/chat-orders.ts` | The screen model of marks and strip: `{ kind, orderId, number }` and `{ id, number, total: Money, paymentStatus, balanceDue: Money }`. They use core's names (`Order` → `id`, `number`). |
| `OrderMarkKind`, `OrderMark`, `ChatOrders`, `OrderInProgress` | core `orders/application/find-chat-orders.ts` | Read model of the use case. Core has no existing type for it. |
| `ContactIdentity`, `ContactName` | core `contacts/application/find-contact-names.ts` | Read model. `ContactIdentity` names the existing unique key. |

Presentation helpers (pure, tested as units): `presentation/chat-dates.ts` with `listTimeLabel(sentAt, now, locale)` («12:52», «Ayer», weekday within 7 days, «10 dic», «10 dic 2025») and `daySeparatorLabel(sentAt, now, locale)` («Hoy», «Ayer», «14 dic», «14 dic 2025»), plus the screen-reader forms («14 de diciembre de 2025»). They use the phone's time zone through `Intl`. `messagePreview(summary)` returns «Tú: …», image icon with caption or «Imagen».

## 7. Persistence

**Core:** no schema change and no migration. The reads use existing indexes: `Contact @@unique([companyId, whatsappAccountId, whatsappLid])`, `OrderMessage @@id([companyId, messageId])`, `OrderItemChange @@unique([companyId, messageId, orderId, position])` and `@@unique([companyId, orderId, seq])`, `Order @@index([companyId, chatId, createdAt DESC])`, `Customer` PK. All reads run inside `withTenantIsolation` (RLS forced).

**Mobile `yoyos-whatsapp.db`:**

- **v7 (T2):** `CREATE INDEX whatsapp_messages_chat_sort ON whatsapp_messages (company_id, chat_id, COALESCE(sent_at, 253402300800000), arrival_seq); PRAGMA user_version = 7;`. Queries must write the exact same expression so SQLite uses the index. The old `whatsapp_messages_chat` stays, because sync and other reads still use it.
- **v8 (T3):** `CREATE TABLE whatsapp_contact_names (company_id TEXT NOT NULL, account_id TEXT NOT NULL, chat_id TEXT NOT NULL, name TEXT NOT NULL CHECK (length(name) > 0), updated_at INTEGER NOT NULL, PRIMARY KEY (company_id, account_id, chat_id)); PRAGMA user_version = 8;`.
- `migrateWhatsAppDatabase` accepts versions 0 to 8, one `upgrade` per version, as today.
- Conversations still group by `chat_id`. The list takes `accountId` from the conversation's latest message, which is the account core knows the contact by.
- `listConversations` query shape: per `chat_id`, the latest dated message (`MAX(sent_at)` among dated messages, ties by `MAX(arrival_seq)`), or the newest by arrival when none is dated. It joins the latest mapping (`whatsapp_identity_mappings` by `account_id, chat_id`, `mapped_at DESC`) for the number, `whatsapp_contact_profiles` for the username and (v8) `whatsapp_contact_names` filtered by `company_id` for the name. Order: dated before undated, then `sent_at DESC`, then the message's `arrival_seq DESC`. 500 conversations must load in one query (check in T2, [§15](#15-limits-and-checks-during-implementation)).

## 8. Contracts between applications

### `shared/contracts/message-orders.ts` (new)

```ts
/** `POST /api/messages/orders`: 200, 400, 503. Every id must belong to the same chat. */
export const chatOrdersRequestSchema = z.strictObject({ version: z.literal(1), messageIds: z.array(z.uuid()).min(1).max(100) });
export const chatOrdersResponseSchema = z.strictObject({
  version: z.literal(1),
  marks: z.array(z.strictObject({ messageId: z.uuid(), kind: z.enum(["created", "changed"]), order: z.strictObject({ id: z.uuid(), number: z.number().int().safe().min(1001) }) })),
  orderInProgress: z.strictObject({ id: z.uuid(), number: z.number().int().safe().min(1001), total: moneySchema, paymentStatus: z.enum(["pending", "paid"]), balanceDue: moneySchema }).nullable(),
});
```

`moneySchema` comes from `shared/contracts/money.ts`. Errors: 400 `INVALID_INPUT` (shape, or ids of more than one chat), 503 `SERVICE_UNAVAILABLE`, 500 `INTERNAL_ERROR` when the response fails its own schema (logged), and 401/403 from the existing middleware. The route lives in `orders/presentation/message-order-routes.ts`, mounted on `/api/messages` next to `messageQuestionRoutes`.

### `shared/contracts/contact-names.ts` (new)

```ts
const lidSchema = /* the LID schema of whatsapp-messages.ts, exported from there */;
/** `POST /api/contacts/names`: 200, 400, 503. Contacts core does not know are absent from the answer. */
export const contactNamesRequestSchema = z.strictObject({ version: z.literal(1), contacts: z.array(z.strictObject({ accountId: lidSchema, chatId: lidSchema })).min(1).max(500) });
export const contactNamesResponseSchema = z.strictObject({
  version: z.literal(1),
  contacts: z.array(z.strictObject({ accountId: lidSchema, chatId: lidSchema, customerName: z.string().min(1).nullable() })),
});
```

Errors: 400 `INVALID_INPUT`, 503 `SERVICE_UNAVAILABLE`, 500 on an invalid response. The route is `contacts/presentation/contact-name-routes.ts`, mounted at `/api/contacts` with `no-store`. `/api/contacts` and `/api/messages/orders` join `isFeatureRequest` in `app.ts`, so invalid JSON answers 400 `INVALID_INPUT`. An empty-string customer name is mapped to `null` by the use case: the contract never sends `""`.

**What each side validates:** core parses the request with the schema, de-duplicates ids, and validates its own response before sending. Mobile parses the response with the same schema. Invalid data is `INVALID_RESPONSE` (an existing `TransportError` code) and is treated as a failed refresh. No existing contract changes.

## 9. Events and cross-feature integration

No new event or job. The marks reflect what `apply-chat-message` and `undo-message-changes` already write, and the next refresh picks them up (at most 30 s while the chat is open, or at once on focus). Cross-feature capabilities: `contacts` → `customers.findCustomerNames` (new export). `orders` reuses its own `findMessageChats` (already reads `ChatMessage` for open questions). On mobile, `whatsapp` imports `formatPhone` from `customers/ui-composition.ts`, `paymentProgress` from `@shared/orders-payment`, and the order route file imports the orders screen, as the stock-movements route does.

## 10. Mobile

| Layer | File | Change | Task |
| --- | --- | --- | --- |
| domain | `domain/stored-message.ts` | `SortCursor`, new `Page`, `sortCursorOf`. `ConversationSummary` gains `accountId`, `contact`, `customerName`. | T2 |
| domain | `domain/contact-label.ts` (+ test) | `ContactLabel`, `contactLabelOf`. | T2 |
| domain | `domain/chat-orders.ts` | `OrderMark`, `ChatOrders`. | T3 |
| application | `application/ports.ts` | `MessageStore`: `listMessages(…, Page)`, `listFrom`, `findConversationContact`; T3 adds `saveContactNames`. | T2, T3 |
| application | `application/locate-notice-message.ts` (+ test) | Sort cursors instead of `arrival_seq`. | T2 |
| application | `application/refresh-contact-names.ts`, `application/load-chat-orders.ts` (+ tests) | New ([§5.4](#54-mobile-operations-whatsapp-feature)). | T3 |
| infrastructure | `infrastructure/local-database.ts` (+ tests) | v7 index (T2), v8 names table (T3). | T2, T3 |
| infrastructure | `infrastructure/sqlite-message-store.ts` (+ integration test) | Send-time queries, contact data in the list, header contact (T2). Names join and `saveContactNames` (T3). | T2, T3 |
| infrastructure | `infrastructure/contact-names-api.ts`, `infrastructure/chat-orders-api.ts` (+ tests) | New HTTP adapters, same shape as `message-questions-api.ts`. | T3 |
| composition | `composition.ts` | Exposes `refreshContactNames` and `loadChatOrders`. | T3 |
| presentation | `presentation/chat-labels.ts` | Keeps `abbreviateLid`. Adds the text forms of `ContactLabel` (row, header, screen-reader). | T2 |
| presentation | `presentation/chat-dates.ts` (+ test) | Time and separator labels ([§6](#6-domain-and-typing)). | T2 |
| presentation | `presentation/conversations-screen.tsx` (+ test), `presentation/conversation-row.tsx` (new) | Row with label, number or username, time, preview, «Sin sincronizar», one screen-reader element. The list keeps its position on reload. T3 triggers the name refresh on load. | T2, T3 |
| presentation | `presentation/conversation-screen.tsx` (+ test), `presentation/message-bubble.tsx`, `presentation/day-separator.tsx`, `presentation/chat-header.tsx` (new) | Inverted list, sides, in-bubble time, separators, header, notice and question boxes kept, **Cargar mensajes anteriores** at the top. | T2 |
| presentation | `presentation/order-mark.tsx`, `presentation/order-strip.tsx`, `presentation/use-chat-orders.ts` (new) | Marks under incoming bubbles (before `QuestionBox`) and the fixed strip under the header. The hook implements the refresh triggers, latest-request-wins and keep-on-failure. | T3 |
| presentation | `presentation/translations.ts` | New es and pt-BR keys. No hardcoded user-facing string. | T2, T3 |
| routes | `app/(tabs)/whatsapp/chats/order/[id].tsx` (new) | `<OrderResultProvider><OrderDetailScreen /></OrderResultProvider>`. Marks and strip push `/whatsapp/chats/order/[id]`. | T3 |

Rules:

| Situation | Decision |
| --- | --- |
| Name refresh fails (offline, 401, 503, invalid response) | Nothing is saved or deleted. The list keeps the cached names. No error is shown. |
| Name answer arrives after sign-out or a company change | It is dropped: the session generation is compared before `saveContactNames`. |
| Core says `customerName: null` | The local row is deleted, and the label falls back to number, username, identifier. |
| Contact absent from the answer (not synced yet) | The local row is untouched. |
| Marks request fails | What is on screen stays. The next trigger retries. Unlike `useOpenQuestions`, a failure never clears. |
| Two refreshes overlap | A request counter: only the answer to the latest request is applied. |
| No loaded incoming message of the conversation's account is synced | No request. No marks and no strip. |
| More than 100 synced loaded messages | Batches of 100, newest first. The strip comes from the first batch. A failed batch keeps that batch's previous marks. |
| New message while at the bottom | It shows at the bottom (inverted list at offset 0). While reading older messages, `maintainVisibleContentPosition` keeps the position. |
| Store change while the chat is open | The newest page is merged in place, as `mergeLatest` does today, with the send-time order. |

## 11. Transactions and concurrency

There are no writes in core. Each read endpoint runs its queries in the request's tenant transaction, so marks and the strip come from one snapshot per request under the default isolation. A message being applied concurrently shows in the next refresh. On mobile, `saveContactNames` is one SQLite transaction (upserts and deletes together). Screen state ignores late answers by request counter and session generation. There is no lock or idempotency concern: every operation is a read or an overwrite with the last answer.

## 12. Code organization

```text
shared/contracts/message-orders.ts                       new (T1)
shared/contracts/contact-names.ts                        new (T1)
shared/contracts/whatsapp-messages.ts                    export lidSchema (T1)
apps/core/src/features/orders/application/find-chat-orders.ts (+ .test.ts)            new (T1)
apps/core/src/features/orders/infrastructure/chat-order-repository.ts (+ .integration.test.ts)  new (T1): findOrderMarks, findOrderInProgress
apps/core/src/features/orders/presentation/message-order-routes.ts (+ .test.ts, .integration.test.ts)  new (T1)
apps/core/src/features/orders/composition.ts             add orders.findChatOrders (T1)
apps/core/src/features/contacts/application/find-contact-names.ts (+ .test.ts)        new (T1)
apps/core/src/features/contacts/infrastructure/contact-repository.ts (+ integration test)  add findContacts (T1)
apps/core/src/features/contacts/presentation/contact-name-routes.ts (+ tests)          new (T1)
apps/core/src/features/contacts/composition.ts           add findContactNames (T1)
apps/core/src/features/customers/composition.ts, infrastructure/customer-repository.ts  add findCustomerNames (T1)
apps/core/src/app.ts                                     mount /api/contacts, isFeatureRequest + no-store (T1)
apps/mobile/src/features/whatsapp/…                      see §10 (T2, T3)
apps/mobile/src/app/(tabs)/whatsapp/chats/order/[id].tsx new (T3)
```

Exposed capabilities: `orders.findChatOrders`, `contacts.findContactNames`, `customers.findCustomerNames`.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `chat_orders_read` | debug | `message-order-routes.ts` after success | `["messageCount", "markCount", "hasOrderInProgress", "durationMs"]` |
| `unable_to_read_chat_orders` | error | `chat-order-repository.ts` on a database failure | `["stage", "errorCode", "err"]`, where `stage` is `marks` or `order_in_progress` |
| `chat_orders_response_invalid` | error | `message-order-routes.ts` | `["errorCode"]` |
| `contact_names_read` | debug | `contact-name-routes.ts` after success | `["requested", "found", "durationMs"]` |
| `unable_to_read_contact_names` | error | `contact-repository.ts`, `customer-repository.ts` | `["stage", "errorCode", "err"]`, where `stage` is `contacts` or `customers` |
| `contact_names_response_invalid` | error | `contact-name-routes.ts` | `["errorCode"]` |
| `chat_orders_refresh_failed` | debug (mobile `debug`) | `use-chat-orders.ts` | `{ errorCode }` |
| `contact_names_refresh_failed` | debug (mobile `debug`) | `refresh-contact-names.ts` | `{ errorCode, batchSize }` |

Never logged, on either side: customer names, numbers, usernames, LIDs, message text, message or order ids in mobile debug events, or amounts.

## 14. Tests

### Core unit

- `test("finds no marks and no order in progress when no id is a known message")`
- `test("rejects message ids that belong to two chats")`
- `test("rejects more than 100 message ids")`
- `test("returns the payment summary of the order in progress")`
- `test("reports invalid stored data when the order's payment summary cannot be computed")`
- `test("returns one name per known contact and null for a contact without customer")`
- `test("returns null for a contact whose customer has no name")`
- `test("rejects more than 500 contacts")`
- `test("answers 400 INVALID_INPUT for an unknown field in the chat orders request")`
- `test("answers 503 when the chat orders read is unavailable")`

### Core integration (real database)

- `test("marks the message that created a chat order as created and a later item change as changed")`
- `test("gives no mark to a message that only touched a pending")`
- `test("drops the mark of an undone message and keeps the creating message's mark")`
- `test("marks the next message as changed when the creating message was undone")`
- `test("keeps marks of completed and cancelled orders")`
- `test("returns the most recently created order in progress when the chat has two")`
- `test("returns no order in progress when the chat's orders are completed or cancelled")`
- `test("keeps a paid but not completed order in progress")`
- `test("marks a message that only set a mentioned price as changed")`
- `test("marks the message that wrote the order's lowest item change seq as created after a later message superseded its rows")`
- `test("never returns a manual order of the same customer as in progress")`
- `test("never returns another company's marks, order or contact names")`
- `test("finds a contact's customer name by account and chat LID, never by number")`
- `test("POST /api/messages/orders answers marks and the order in progress with no-store")`
- `test("POST /api/contacts/names answers 401 without a session")`

### Mobile unit and integration (Jest, real SQLite through node-sqlite)

- `test("orders conversations by the send time of their latest dated message, not by arrival")`
- `test("a conversation whose messages all lack a date goes last")`
- `test("an undated latest message does not set the row's time or position")`
- `test("conversations with the same time keep their arrival order")`
- `test("the first chat page holds the newest messages by send time even when history arrived last")`
- `test("loading older messages never returns a message newer than the oldest shown")`
- `test("undated messages sit after every dated message in arrival order")`
- `test("migrates a v6 database to v8 keeping messages, mappings and profiles")`
- `test("saving names deletes the name core reports as null and keeps contacts core did not answer")`
- `test("never lists a name saved for another company")`
- `test("locates a notice's message by its send-time position")`
- `test("labels a contact by customer name with its number beside it")`, `…by number with username under it`, `…by username alone`, `…by abbreviated identifier when nothing is known`
- `test("list times read 12:52, Ayer, the weekday, 10 dic and 10 dic 2025")`
- `test("day separators read Hoy, Ayer, 14 dic and 14 dic 2025 and expand for the screen reader")`
- `test("a refresh answer for an old request does not replace the newer one")`
- `test("a failed marks refresh keeps the marks already shown")`
- `test("a name answer received after the session changed is not saved")`
- `test("the strip reads Pago parcial · falta S/ 60.00 for a partial payment")`
- `test("tapping a mark opens the order over the chat in the WhatsApp tab")`
- `test("marks refresh every 30 seconds while the chat is focused and stop when it loses focus")`
- `test("the row is read as one element: name, number, time, preview, unsynced")`
- `test("the chat opens on the newest message at the bottom with incoming bubbles on the left")`

### Web E2E

None: the web has no conversations screen.

### Manual checks on the Android emulator (`orca emulator attach pixel35`)

- A chat opened at the bottom keeps «Gracias!» visible when the strip and marks arrive (criterion 24).
- A chat opened from a notice keeps the notice's message in place when marks above it arrive (criterion 25).
- Reading older messages while a 30 s refresh adds a mark above: the top message does not move (criterion 26).
- **Cargar mensajes anteriores** keeps the message being read in place (criterion 28).
- From the strip, register a full payment and return: «Pagado», same position, WhatsApp tab selected, **Ventas** untouched (criteria 32 and 33).
- Offline open: cached names, no marks, no strip, no error (criterion 17).
- TalkBack reads the row and the separators as defined (criterion 35).
- Light and dark themes against `resumen.png` and `resumen-pedidos.png`.

## 15. Limits and checks during implementation

- `maintainVisibleContentPosition` on an inverted `FlatList` must be confirmed on Android with the RN version in `apps/mobile/package.json`. If it does not hold the position when marks add height, measure before and after and correct the offset in `onContentSizeChange`. Check it on the emulator before closing T2 (the store and layout) and again in T3 (marks).
- Check that SQLite uses `whatsapp_messages_chat_sort` (`EXPLAIN QUERY PLAN` in the store's integration test) and that the list query answers for 500 conversations and 20,000 messages within the current list time.
- A history message dated inside an older range already loaded appears only after reopening the chat. The open chat merges only the newest page. Accepted.
- A chat whose loaded messages are all unsynced shows no strip until one syncs. Accepted: that is the offline case.
- Orders opened from the chat send their delivery form to the **Ventas** stack ([§2](#2-decisions), deferred, not a data risk); recorded as the exception to criterion 33 in the product draft's «Out of this version».
- iOS: the Swift module is unchanged. The screens are shared, and only Android is tested on device.
- No deferred item with risk of loss, duplication or blocking.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1:  T1 (core reads + contracts)   ∥   T2 (mobile local order, list and chat layout)
Wave 2:  T3 (mobile names, marks, strip, order route)   ← T1, T2
```

The plan has 3 tasks, and none can be dropped. Estimates (code and tests): T1 about 900 lines, T2 about 1,400 to 1,700, T3 about 1,100. T1 and T2 are in different apps and share no file, so they run in parallel. T2 and T3 touch the same files and are kept apart by size alone: together they would be about 2,600 lines, well above the 1,500 of Step 9.2. Folding T1 into T3 would remove the parallel wave. No blocker task: the contracts have one consumer (T3), so they go in T1. If T2 goes over 1,700 lines while being built, it is split by flow: T2a store and list (v7, queries, notice location, label, dates, row), then T2b chat layout (inverted list, bubble, separator, header).

### T1. Core: chat orders and contact names reads

**Scope:** contracts `message-orders.ts` and `contact-names.ts` (and the `lidSchema` export they need), use cases `findChatOrders` and `findContactNames`, capability `customers.findCustomerNames`, repositories, routes `POST /api/messages/orders` and `POST /api/contacts/names`, mounting in `app.ts`, logs of [§13](#13-observability), core tests of [§14](#14-tests).
**Out of scope:** any mobile change, any schema or migration, any change to `apply-chat-message` or the undo.
**Acceptance criteria:**
1. Order #1048 was created by message A and changed by B. A third message C only created a pending. Then `POST /api/messages/orders {A,B,C}` → A `created #1048`, B `changed #1048`, no entry for C.
2. After undoing B, the same request → only A.
3. #1042 is paid and not delivered, and #1048 was created later with nothing paid (S/ 124.00). Then `orderInProgress` is #1048 with `paymentStatus: "pending"`, `balanceDue` 124.00, `total` 124.00.
4. After #1048 is completed → `orderInProgress` is #1042. After both are completed → `null`, and A's mark stays.
5. Ids of two different chats → 400 `INVALID_INPUT`. Unknown ids only → 200 with empty marks and `null`.
6. Lucía's contact is linked to «Lucía Paredes», and another contact with the same number is linked to an empty customer. Then `POST /api/contacts/names` → «Lucía Paredes» for the first and `null` for the second. An unknown identity is absent.
7. A session of company B gets nothing of company A in either endpoint.
**Tests:** the core unit and integration titles of [§14](#14-tests).
**Files:** creates `shared/contracts/message-orders.ts`, `shared/contracts/contact-names.ts`, `apps/core/src/features/orders/application/find-chat-orders.ts`, `orders/infrastructure/chat-order-repository.ts`, `orders/presentation/message-order-routes.ts`, `contacts/application/find-contact-names.ts`, `contacts/presentation/contact-name-routes.ts` (with tests); modifies `shared/contracts/whatsapp-messages.ts` (export `lidSchema` only), `orders/composition.ts`, `contacts/composition.ts`, `contacts/infrastructure/contact-repository.ts`, `customers/composition.ts`, `customers/infrastructure/customer-repository.ts`, `apps/core/src/app.ts`; pattern to follow: `orders/application/find-open-questions.ts` and `orders/presentation/message-question-routes.ts`.
**Review:** own. It adds a contract between core and mobile and reads under company isolation.
**Depends on:** nothing.
**Implementation notes:**
- Every raw query states `"companyId" = ${companyId}` (from `getCompanyId()`) on each table it reads, besides RLS, so the planner uses the company-leading indexes: `OrderMessage` PK for `messageId = ANY(...)`, `OrderItemChange (companyId, messageId, orderId, position)` for the `EXISTS`, `OrderItemChange (companyId, orderId, seq)` for the lowest-`seq` subquery that decides `created` (correlated on `c."companyId" = m."companyId" AND c."orderId" = m."orderId"`), and `Order (companyId, chatId, createdAt DESC)` for the order in progress.
- `findContacts` is one statement that joins `unnest(${accountIds}::text[], ${lids}::text[])` on the `Contact` unique key and selects only `whatsappAccountId`, `whatsappLid` and `customerId`; not a Prisma `OR` of up to 500 conditions. `findCustomerNames` selects only `id` and `name` with `id = ANY(...)`.
- `findOrderInProgress` selects only `id` with `LIMIT 1` and loads a single aggregate; never load the chat's orders to pick one in memory.
- A 500-contact request is about 35 KB with real LIDs, under the existing 100 kb JSON limit on `/api`; no limit change is needed.

### T2. Mobile: send-time order, contact labels, list and chat layout

**Scope:** local schema v7 (sort index). `listConversations` and `listMessages` by send time with the new cursor, plus `listFrom` and `findConversationContact`. The list summary carries `accountId`, number and username (`customerName` is always `null` until T3). `locateNoticeMessage` on cursors. `contactLabelOf`, `chat-dates.ts`, previews. The new list row and the chat layout: inverted list, sides, in-bubble time, day separators, «Fecha desconocida», header with label, **Cargar mensajes anteriores** at the top, notice and question boxes kept, position kept on reload and back. Translations es and pt-BR. Mobile tests of [§14](#14-tests) that do not involve core.
**Out of scope:** calls to core, the names table, marks, strip, order route, refresh timers.
**Acceptance criteria:** product criteria 2, 4, 7, 8, 9, 23, 27, 29, 30, 31, 34, 35 (with the number and username from the phone), 36, and 22 without marks. Criteria 3 and 5 are verified through `contactLabelOf` and the row with a customer name passed in (T3 verifies them in the real flow). Plus: a v6 database with 3 chats opens as v7 with every message kept.
**Tests:** the mobile titles of [§14](#14-tests) about order, paging, migration to v7, labels, dates, the row and the chat layout.
**Files:** modifies `apps/mobile/src/features/whatsapp/domain/stored-message.ts`, `application/ports.ts`, `application/locate-notice-message.ts`, `infrastructure/local-database.ts`, `infrastructure/sqlite-message-store.ts`, `presentation/chat-labels.ts`, `presentation/conversations-screen.tsx`, `presentation/conversation-screen.tsx`, `presentation/translations.ts` and their tests; creates `domain/contact-label.ts`, `presentation/chat-dates.ts`, `presentation/conversation-row.tsx`, `presentation/message-bubble.tsx`, `presentation/day-separator.tsx`, `presentation/chat-header.tsx` (with tests); pattern to follow: `sqlite-message-store.ts` `nextPending` (contact join) and the mocks in `.impeccable/mocks/whatsapp-conversaciones/`.
**Review:** final. Local reads and layout: no money, no core contract, no data migration (the v7 change only adds an index).
**Depends on:** nothing.
**Implementation notes:**
- `listConversations` stays one statement: group the company's messages by `chat_id` (count, unsynced, `MAX(arrival_seq)`), and pick each chat's latest dated message with a correlated subquery `WHERE company_id = ? AND chat_id = s.chat_id AND COALESCE(sent_at, 253402300800000) < 253402300800000 ORDER BY COALESCE(sent_at, 253402300800000) DESC, arrival_seq DESC LIMIT 1`, falling back to the row of `MAX(arrival_seq)` when it is null. Each lookup is then a seek on `whatsapp_messages_chat_sort`, not a scan of the chat. Number and username are correlated lookups on `whatsapp_identity_mappings_chat` and the profiles PK, as in `nextPending`. No per-conversation query in a TypeScript loop.
- `listMessages` and `listFrom` write the keyset condition with the same expression as the index. If `EXPLAIN QUERY PLAN` shows a scan for the row value `(COALESCE(sent_at, 253402300800000), arrival_seq) < (?, ?)`, write it as `expr < ? OR (expr = ? AND arrival_seq < ?)`.

### T3. Mobile: customer names, order marks, order strip and the order over the chat

**Scope:** local schema v8 (`whatsapp_contact_names`), `saveContactNames` and the names join in the list and header. Adapters `contact-names-api.ts` and `chat-orders-api.ts`, `refreshContactNames`, `loadChatOrders`, `use-chat-orders.ts` with every trigger of [§2](#2-decisions) and the rules of [§10](#10-mobile). `order-mark.tsx` and `order-strip.tsx`, the route `app/(tabs)/whatsapp/chats/order/[id].tsx`, the named constant `chatOrdersRefreshMs` (30 s), translations, and the remaining mobile tests of [§14](#14-tests).
**Out of scope:** core changes (T1). Delivery-form navigation from the order opened in the chat.
**Acceptance criteria:** product criteria 1, 3, 5, 6, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 24, 25, 26, 28, 32, 33. Criterion 33 holds except for the delivery form, which still opens in **Ventas** (product «Out of this version»). Plus: a names answer that arrives after sign-out is not saved, a failed 30 s refresh keeps the strip, and in a conversation whose messages came through two WhatsApp accounts only the ids of the latest message's account are sent.
**Tests:** the mobile titles of [§14](#14-tests) about names, marks, strip, refresh and the order route. Also the manual checks of [§14](#14-tests) on the emulator.
**Files:** modifies `apps/mobile/src/features/whatsapp/application/ports.ts`, `composition.ts`, `infrastructure/local-database.ts`, `infrastructure/sqlite-message-store.ts`, `presentation/conversations-screen.tsx`, `presentation/conversation-screen.tsx`, `presentation/translations.ts` and their tests; creates `domain/chat-orders.ts`, `application/refresh-contact-names.ts`, `application/load-chat-orders.ts`, `infrastructure/contact-names-api.ts`, `infrastructure/chat-orders-api.ts`, `presentation/use-chat-orders.ts`, `presentation/order-mark.tsx`, `presentation/order-strip.tsx`, `apps/mobile/src/app/(tabs)/whatsapp/chats/order/[id].tsx` (with tests); pattern to follow: `infrastructure/message-questions-api.ts`, `presentation/use-open-questions.ts` and `app/products/stock-movements/order/[id].tsx`.
**Review:** own. It consumes the new core contract, keeps a company-isolated local cache of customer names, and has to drop late answers when requests overlap.
**Depends on:** T1, T2.
**Implementation notes:**
- Status bar (approved mocks, missing from the first version of this plan; added by the coordinator): its icons are dark in the light theme and light in the dark theme. Set it once in `apps/mobile/src/app/_layout.tsx` from the color scheme, and check that no other screen loses contrast.
- Emulator: T2 did not run its device check. Confirm that the inverted list holds the reading position when a message arrives, when older messages load, and when marks and the strip appear (`autoscrollToTopThreshold` 10).
- Names: trigger the list refresh when the list mounts and when it regains focus, not on every `listConversations` reload. The list reloads on each `messagesVersion` change, which happens after every stored batch and every `markSynced`. During a history sync, that would send a 500-contact request for each synced message.
- Marks: a store change triggers a refresh only when the set of loaded core ids changes (the `key` pattern of `useOpenQuestions`). Keep at most one marks request in flight per chat. Triggers that arrive while one is in flight collapse into a single follow-up. The request counter still decides which answer is applied.
- Marks: send only the ids of incoming synced messages, as `coreIdsOf` does. `apply-chat-message` skips outgoing messages, so they never carry a mark, and every chat order has an incoming message, so incoming ids identify the chat just as well. This fits twice as many marked messages in each batch of 100.
- `saveContactNames` runs one prepared upsert and one prepared delete, executed per row inside the single transaction. Do not open one transaction per name. The names join in the list and the header is a `LEFT JOIN` on the table's primary key `(company_id, account_id, chat_id)` with the session's `company_id`.

### Final verification

The manual checks of [§14](#14-tests) on the Android emulator, with captures of the list and chat in light and dark next to the approved mocks. The results go in the pull request description.

## 17. Questions decided by the review gate

| Question | Answer | Decided by | Reason | Discarded alternatives |
| --- | --- | --- | --- | --- |
| Should an item change that only set a mentioned price («a 35 soles») give «Cambió el pedido #N»? | Yes: every `OrderItemChange` kind counts, including `mentioned_price_set`. | Review gate (design reviewer), 2026-12-21 | It is an `OrderItemChange` row that changes the item and the total the strip shows, it is listed in «Cambios por mensajes» and **Deshacer** reverts it; no `kind` filter to maintain. | Only added, removed, quantity and variant changes (a price-only message would show no mark while the order detail lists its change). |
| Is the refresh interval an environment variable? | No: a named constant (30 s) in the mobile code. | Coordinator, 2026-12-21 | Keep scope simple: no composition read and no `.env.example` entry. | `EXPO_PUBLIC_CHAT_ORDERS_REFRESH_SECONDS` read in `src/composition/whatsapp.ts`. |
| How does T2 verify product criteria 3 and 5 without names from core? | Through `contactLabelOf` and the row with a name passed in; T3 verifies them in the real flow. | Review gate (design reviewer), accepted by the coordinator, 2026-12-21 | Names arrive only in T3. | Leaving both criteria in T2 unverifiable end to end. |
| Which data says that a message created the order? | The message that wrote the order's lowest `OrderItemChange.seq`. | Review gate (design reviewer), accepted by the coordinator, 2026-12-21; confirmed in `apply-chat-message.ts` | `seq` is assigned under the order lock, the creating message always writes the first item rows, and rows are never deleted. | Earliest `OrderMessage.createdAt` (application clock, correct only because chat messages run one at a time); a stored flag (migration and backfill). |
| What does mobile send when a conversation mixes two WhatsApp accounts of the company? | Only the ids of messages whose account is the conversation's account (that of its latest message). | Review gate (design reviewer), accepted by the coordinator, 2026-12-21 | Otherwise the request mixes two core chats, gets 400 and the conversation never shows marks or strip. | Accepting the case with no marks; grouping conversations by account and chat. |
| Why are T2 and T3 two tasks, and how large are they? | By size alone, with estimates T1 ~900, T2 ~1,400–1,700, T3 ~1,100 lines; T2 splits by flow if it goes over. | Review gate (design reviewer), accepted by the coordinator, 2026-12-21 | The earlier reason (serializing core work) was wrong: T1 runs in parallel either way. | One mobile task of about 2,600 lines. |
| Is there a test pinning the price-only mark? | Yes: `marks a message that only set a mentioned price as changed`. | Review gate (design reviewer), accepted by the coordinator, 2026-12-21 | So a later `kind` filter cannot drop it silently. | No dedicated test. |
| Where is the delivery-form exception recorded? | In this design (§2, §15, T3) and in the product draft's «Out of this version», as the one exception to criterion 33. | Review gate (design reviewer), accepted by the coordinator, 2026-12-21 | So the final verification does not report criterion 33 as failed. | Fixing the navigation in this version; recording it only in the pull request. |

Routine decisions accepted by the review gate together with the rest of the document:

- Core adds no table, column, migration, event or job. «Creó» vs «Cambió» is derived from the order's lowest `OrderItemChange.seq`.
- Two new contracts, `POST /api/messages/orders` (1–100 message ids of one chat) and `POST /api/contacts/names` (1–500 contacts by account and chat LID), version 1, `no-store`, open to any signed-in user of the company.
- The marks request identifies the chat by incoming message ids of the conversation's account. No LID travels in it.
- The order in progress is the chat's most recently created order neither cancelled nor completed, with the order list's payment summary.
- Mobile schema v7 adds a send-time index (`COALESCE(sent_at, year 10000)`, then arrival). v8 adds `whatsapp_contact_names`, scoped by company, never deleted at sign-out, and a row is deleted when core reports no name.
- List preview and time come from the latest dated message. Ties go by arrival.
- Marks and strip refresh on open, focus, new chat message and every 30 s while focused (named constant). The latest answer wins, and a failure keeps what is shown.
- Names refresh when the list mounts or regains focus (batches of 500) and when a chat opens. A late answer after a session change is dropped.
- The order opens on a new route inside the WhatsApp stack that reuses `OrderDetailScreen`. Its delivery form still opens in **Ventas** (deferred, as in stock movements).
- The chat uses an inverted `FlatList` with `maintainVisibleContentPosition`.
- Three tasks: T1 ∥ T2, then T3. T1 and T3 get their own review, and T2 is final.

## 18. Deferred items

- Delivery form opened from an order shown over the chat goes to **Ventas**. Improvement only: no loss, duplication or blocking.
- A history message dated inside an older range already loaded appears only after reopening the chat. Improvement only.
