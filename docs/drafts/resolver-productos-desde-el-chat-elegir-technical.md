# Resolving products from the chat: technical design

**Status:** design closed, pending implementation. Based on `docs/drafts/resolver-productos-desde-el-chat-elegir.md`. Approved by the design review gate in round 3 (26/12/2026). Base: `5926167b1` (branch `resolver-productos-desde-el-chat-elegir`; `origin/main` at `54d8fb0fd`).

## 1. Technical goal

A seller ends a chat pending from the mobile app with the same effect as a buyer message that gives the missing data. A photo or text that core does not recognize also leaves a pending. Every choice of a seller is one stored record: it is the idempotency key, the row of «Cambios por mensajes», the unit of undo and what recognizes a late answer. The order detail of the app adds one product at a time through the existing `editOrder`.

```text
buyer message ──> applyChatMessage ──> ChatPendings (variant | product) + UnrecognizedPending
                        ▲                     │ read            │ add / decline / ask
                        │ late answers        ▼                 ▼
                        └───────────── PendingResolution <── resolvePending (seller)
                                              │ resolutionId
                                              ▼
                            Order + OrderItemChange ──> review, «Cambios por mensajes», undo
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Unrecognized product | A third `PendingSubject` in the domain, stored in its own table, `UnrecognizedPending`. The repository joins both sources into one set, so life, limit and transitions are those of any pending. |
| Deploy and rollback | Nothing new is written where the previous core version reads with a strict schema: neither the `ChatPendings` JSON, the snapshots of `OrderMessage`, the message outcomes nor the photo memory. New data goes to new tables and nullable columns. One deploy, no flag and no manual step (section 7). |
| Record of a choice | New table `PendingResolution`, one row per product added or declined by a person. `Preguntar` creates no resolution. |
| Changes of a choice | `OrderItemChange` rows with a nullable `resolutionId`. `messageId` stays the buyer's source message. |
| Identity of a change | The domain reads one `ChangeSourceId`: `COALESCE("resolutionId", "messageId")`. Review and undo treat a choice as one more source, so the web and the undo endpoint work without changes. |
| Review | The changes of a choice are stored with verdict `kept`, so no «to review» filter changes. They supersede nothing: an earlier «Con duda» of a message keeps asking for review. |
| Never twice | The client creates the `resolutionId`. A partial unique index allows one live resolution per pending. The contact lock serializes sellers and messages. |
| Conflict | The client sends the pending's `revision` (its `lastChangedAt`) and `seen` (open order and its highest change `seq`). `seen` is used only for an unrecognized pending. |
| Late answers | A pure rule over the words of the text, the live resolutions and the catalog, evaluated under the lock. The reader's prompts do not change, so no paid evaluation is needed. |
| Price, promotion, new order | The same code as chat messages, extracted to one shared step. |
| Add from the detail | `editOrder` accepts `items` as an addition. It is resolved to final lines under the order lock and carries no revision. |
| Never twice from the detail | One `additionId` per opening of the sheet, created before the first tap and stored in `OrderItem.lastAdditionId` (section 10). |
| Hidden products | Refused in core by both ways of adding, through `findOfferedVariants`; not only filtered in the search. |
| Contracts | New endpoints, one new header and a new view of the catalog. No response an installed app receives changes. |
| Permissions | None new. Chat endpoints require `chats.attend`; add, decline and undo also require `orders.sell`. |
| Events, jobs, flags | None new. |
| PR 717 | Built on `main` with the main warehouse. The app already says which place it asks about, so task T5 changes only core. |

The questions the review gate decided, for the founder to confirm, are in section 17.

## 3. Verified current state

Core paths are relative to `apps/core/src/features/orders/`; mobile paths to `apps/mobile/src/features/`.

| Piece | Location | State |
| --- | --- | --- |
| Pendings | `domain/chat-pendings.ts`, `domain/pending-transitions.ts` | One JSON row per chat, two subjects, at most 10. `lastChangedAt` changes on every advance and quantity change. |
| Message transaction | `application/apply-chat-message.ts` (`applyInTransaction`) | Locks contact, order and pendings, in that order. Pricing, discounts and saving are private helpers. |
| Applying actions | `domain/chat-order.ts` (`applyChatActions`) | Adds, creates the order and handles the remembered «listo». The item limit is a parameter. |
| Unrecognized | `application/apply-chat-message.ts` (`missPlan`, `fixedPhoto`), `domain/reader/check-requests.ts` | A `not_identified` outcome; `silent` while the catalog cannot be searched. It leaves no pending. |
| Changes and undo | `domain/message-changes.ts`, `application/undo-message-changes.ts`, `infrastructure/message-change-repository.ts` | Keyed by message. Undo is idempotent through `undoneAt` and does not restore the remembered «listo». |
| Review | `application/load-order-review.ts`, `domain/order-review.ts`, `infrastructure/order-review-repository.ts` | «To review» is `verdict IS NULL`, not superseded and without `reviewId`. |
| Chat reads | `presentation/message-order-routes.ts`, `presentation/message-question-routes.ts` | Up to 100 message ids of one chat. |
| Order edit | `application/edit-order.ts`, `application/apply-items-edit.ts`, `presentation/order-items-routes.ts` | Final list of lines with a revision. A line without `discount` keeps its own. |
| Sale catalog | `apps/core/src/features/products/infrastructure/order-stock.ts` | `searchSaleCatalog` includes hidden products and has no photo. `findOfferedVariants` excludes hidden ones. |
| Client capabilities | `apps/core/src/shared/presentation/` (`readsDiscounts`, `readsDispatch`) | Header pattern that keeps the shapes of installed apps. |
| Conversation | `whatsapp/presentation/conversation-screen.tsx`, `use-chat-orders.ts`, `order-strip.tsx` | Question boxes, marks, strip with **Enviar link**. |
| Picker | `orders/presentation/product-picker-sheet.tsx` | Used only by `new-order-screen.tsx`. |
| Doubtful saves | `orders/application/in-doubt.ts` (`repeatWhileInDoubt`) | Repeats the same request; reused as it is. |
| Bottom menu | `apps/mobile/src/components/app-tabs.tsx` | `NativeTabs` of `expo-router` 57.0.22 declares `hidden` for the whole bar (checked in its types, not on a device). |

## 4. Gaps this design closes

1. An unrecognized request leaves nothing that can be resolved (sections 5.1 and 6).
2. Only a buyer message can end a pending (5.3 and 5.4).
3. A change needs a message as its author, and one message has a single undo (6 and 7).
4. The app cannot read the pendings of a chat with their options (5.2 and 8).
5. A late answer can change what the seller chose (5.1 and 6).
6. The app cannot add a product to an existing order without sending every line (5.7).
7. The catalog and the detail have no photos and cannot leave out hidden products (8).
8. A review point does not say which message it comes from (8).

## 5. Use cases

All belong to `orders`. `access` is `SellingAccess` (company and person from the session). Dependencies already in `applyChatMessage`, `undoMessageChanges` or `editOrder` keep their signatures.

### 5.1 `applyChatMessage` (modified)

1. **Leaves an unrecognized pending.** Each applied `not_identified` with `silent: false` also creates one, with the stated quantity (1 without one, capped at 9999), no price and no words of the buyer. A photo leaves at most one. The message's outcomes are exactly today's: the new row points to its message, and the screenshot case receives the id of the pending from the applied result.
2. **Late answers.** With the state locked, it reads the live resolutions of the chat. `lateAnswerOf` (section 6) may replace the decided actions:
   - `value_only`: nothing changes. The outcome is today's `variant_only`, or the existing silent `no_intent` when the order already has those values of that product.
   - `repeat`: nothing changes, the outcome is `no_intent`, and the resolution gets `repeatedAt`.
   - `none`: today's rules.
3. **Replaces an asked one.** If the message adds a new product or creates a pending, the unrecognized pending with the latest `asked.at` is marked with `answeredByMessageId`, provided an outgoing message of the chat has `receivedAt` after `asked.at` and not after the buyer message's. Both dates are core's clock. Before the mark, it joins the order the message has or creates, like any pending without an order. The mark changes neither `lastChangedAt` nor the ask. From then on it is not a product to resolve: no read, count, limit or later message takes it into account.
4. **What the order records.** An unrecognized pending never makes a message «point changed», so it does not link the message to the order or arm «Pedido #N cambió». It never enters `OrderMessage.pendingsBefore/After`; what a message replaced is known by `answeredByMessageId`, for as long as section 7 keeps the row.
5. **What the reader sees.** Unrecognized pendings are left out of the reading context, so the prompts receive what they receive today.

### 5.2 `loadChatPendings` (new)

**Input** `{ messageIds }` (1 to 100, one chat). **Output** the alive pendings, the oldest one with everything needed to resolve it, and the resolutions of those messages. **Errors** `INVALID_INPUT`, `PERSISTENCE_UNAVAILABLE`, `INVALID_STORED_DATA`.

1. Finds the chat with `findMessageChats`. No known message gives an empty answer.
2. In one read snapshot, reads the order target, the pendings and the resolutions, and applies `pendingLife`. It writes nothing.
3. Orders the pendings by the time of their source message, then by id. The first is `current`.
4. Reads the offered products of `current` with photo, stock and prices. A doubtful one keeps the candidates still offered; with none, or with a variant pending whose product is not offered, the kind is `unavailable`.
5. Renders the question: for an unrecognized pending, the one stored in the message's outcome if there is one, otherwise by its source; for the others, `questionOfPending`. The language is that of the stored question, or that of the company's country.
6. For each resolution not undone, computes undo: `undoability` when its order is the open one; for a declined one, whether its pendings would still be alive; otherwise `none`.

### 5.3 `resolvePending` (new): add or decline

```ts
type ResolvePendingInput = Readonly<{
  resolutionId: PendingResolutionId; messageId: ChatMessageId; pendingId: ChatPendingId; revision: Date;
  choice:
    | Readonly<{ kind: "add"; variantId: VariantId; quantity: PositiveInteger; seen: SeenChanges | null }>
    | Readonly<{ kind: "decline" }>;
}>;
type SeenChanges = Readonly<{ orderId: OrderId; seq: number }>;

type ResolvePendingError =
  | Readonly<{ code: "MESSAGE_NOT_FOUND" | "PENDING_RESOLVED" | "PENDING_CHANGED" | "QUANTITY_ABOVE_LIMIT"; message: string }>
  | Readonly<{ code: "ORDER_CLOSED"; message: string; orderNumber: OrderNumber }>
  | Readonly<{ code: "VARIANT_NOT_FOUND"; message: string; variantId: VariantId }>
  | PersistenceError | InvalidStoredData | OrderDomainError;
```

1. Finds the chat and contact of the message in the company. Locks contact, open order and pendings, of both sources.
2. If `resolutionId` exists for this pending and kind, returns success and writes nothing. For another pending, `PENDING_RESOLVED`.
3. Applies `pendingLife`. A pending that ended with its order gives `ORDER_CLOSED`; an absent or expired one, `PENDING_RESOLVED`.
4. A different `revision` gives `PENDING_CHANGED`. For an unrecognized pending, so does a message change (not undone) that added or raised the chosen variant in the open order after `seen`. When the open order is not `seen.orderId`, all its message changes count.
5. **Decline:** `declinePending`; saves pendings and resolution. The order is not touched.
6. **Add:** reads the variant with `findOfferedVariants` (`VARIANT_NOT_FOUND`), applies the action `resolve_pending` with the limit of 9999, and creates the order when there is none open, with the person as seller.
7. Prices, settles discounts and saves with the same step as a message (`writeChatOrder`, section 12).
8. Saves the resolution and its change rows with decision `applied` and verdict `kept`, then `recordCaseResolution`, as a buyer's completion does.
9. The remembered «listo» ends without outcome or notice when no recognized pending is left; its previous value stays in the resolution.

`Order.sellerActedAt` is not written: choosing a product does not answer other open questions of the chat.

### 5.4 `askAboutPending` (new)

**Input** `{ askId, messageId, pendingId, revision, productId: ProductId | null }`. **Output** the rendered question. **Errors** those of `resolvePending` that apply, and `PRODUCT_NOT_FOUND`.

1. Locks as in 5.3. If the last `ask` of the pending has this `askId` and its time equals the pending's `lastChangedAt`, returns the question without writing.
2. Same life and `revision` checks as 5.3.
3. With a product (offered, or `PRODUCT_NOT_FOUND`), the subject becomes that product, and the known values it does not offer are dropped. `null` is valid only for an unrecognized pending.
4. Writes the ask and `lastChangedAt` with the same time. Without a product, the ask stays in the `UnrecognizedPending` row. With one, the pending keeps its id and moves to the `ChatPendings` JSON with today's shape (the `UnrecognizedPending` row, if any, is deleted), and the ask goes to `ChatPendings.lastAsk`.

`lastAsk` holds one ask per chat. If another one replaced it before the retry, the retry receives `PENDING_CHANGED` and the seller sees the current state; nothing is written twice.

The **Preguntar** that saves nothing uses the question already in `current` and makes no request.

### 5.5 `undoResolution` (new)

**Input** `{ resolutionId }`. **Errors** `RESOLUTION_NOT_FOUND`, `UNDO_REFUSED` with today's reasons. An added one delegates to `undoMessageChanges` with its order and its id as source. A declined one locks contact, order and pendings, restores the pendings with `undoPendings` if they would be alive (otherwise `order_moved_on`), and marks `undoneAt`. A repeat returns success.

### 5.6 `undoMessageChanges` and `loadOrderReview` (modified)

- `messageId` becomes `sourceId: ChangeSourceId`. `findMessageChanges` looks in `OrderMessage` and then in `PendingResolution`. The rest of the use case is the same.
- When the source is a message, undo reads the row with that `answeredByMessageId` under the lock and applies `pendingLife` to it as if it had no mark. If it is alive, undo clears the mark and the pending returns as it was, with its earlier life and its ask; the limit of 10 follows today's rule of an undo. If its life ended, undo goes on without it.
- When the source is a resolution, undo also restores `readyRemembered` and marks the resolution.
- `loadOrderReview` adds one row per resolution that added a product, with its id in the `messageId` field of the response.
- `pointsOfOrder`, the row texts and the list badges ignore unrecognized pendings.
- `findOpenQuestions` keeps today's rule with one addition for the unrecognized pendings of the message:
  - If the message named a pending, its question stays while that pending or an unrecognized one the message left is alive.
  - If it left only unrecognized ones, today's rule still closes it (a later request of the buyer, or the seller acting on a named order). A live resolution also closes it when none of them is alive. A resolution never opens a question again.

  So an installed app stops asking about a photo already resolved and keeps asking when one of two products is still to be resolved.

### 5.7 `editOrder` (modified) and `readOrderItemPhotos` (new)

- `items` becomes `{ base, lines, orderDiscount? } | { add: { additionId, variantId, quantity } }`. With `add`, after taking the order lock:
  1. If any line has that `lastAdditionId`, it answers the current order and writes nothing, whatever the rest of the request says.
  2. Checks the state locks and reads the variant with `findOfferedVariants`.
  3. Builds the final lines: the stored ones plus the new or increased one, up to 9999.
  4. Continues as any edit. Prices, balance, free delivery and stock events are today's.
  5. Saves `additionId` as the `lastAdditionId` of the added or increased line, in the same transaction.
- `readOrderItemPhotos({ orderId })` returns the photo of each variant of the order: the variant's, or the product's first one. Hidden and inactive products are included.

## 6. Domain and typing

```ts
type PendingSubject = /* variant | product, unchanged */
  | Readonly<{ kind: "unrecognized"; source: "photo" | "text"; asked: PendingAsk | null }>;
/** Set by «Preguntar» that saves. Its id makes the retry idempotent; its time decides which one a message replaces. */
type PendingAsk = Readonly<{ id: AskId; pendingId: ChatPendingId; at: Date }>;

type ChangeSourceId = ChatMessageId | PendingResolutionId;

type PendingResolution = Readonly<{
  id: PendingResolutionId; chatId: ChatId; messageId: ChatMessageId; pendingId: ChatPendingId;
  userId: UserId; createdAt: Date; undoneAt: Date | null; readyBefore: boolean;
  pendingsBefore: readonly ChatPending[]; pendingsAfter: readonly ChatPending[];
  result:
    | Readonly<{ kind: "added"; orderId: OrderId; createdOrder: boolean; item: ResolvedItem; discountsBefore: DiscountsBefore | null; repeatedAt: Date | null }>
    | Readonly<{ kind: "declined"; orderId: OrderId | null; productIds: readonly ProductId[] }>;
}>;
type ResolvedItem = Readonly<{ productId: ProductId; variantId: VariantId; productName: string; variantAttributes: KnownValues; quantity: PositiveInteger }>;
```

| New type | Why it exists |
| --- | --- |
| `PendingResolution` | Nothing records what a person decided about a pending; a message can have several. |
| `ChangeSourceId` | A change has two possible authors, and undo compares authors. |
| `PendingAsk` | «Asked» survives between requests and makes them repeatable. |
| `SeenChanges` | An unrecognized pending does not change when the buyer adds the variant by name. |
| `LateAnswer` | Closes the three results of the rule. |

`pendingSchema`, `pendingsSnapshotSchema` and the outcomes schema keep today's shape for what is stored where it is stored today. The types separate it: `StoredChatPending` excludes the unrecognized subject and is the only one those writers accept, so a mistake does not compile. The snapshots of `PendingResolution` use a schema with the three subjects. Functions that list the products of a pending return none for `unrecognized`. The photo memory never points to one.

**`lateAnswerOf(text, resolutions, products, alive, orderItems, decided): LateAnswer`** (pure, `domain/late-answer.ts`)

A resolution counts while it is not undone and its order is the chat's open one; one without an order counts for the lifetime of a pending. Words are compared without case or accents and split on anything that is not a letter or digit, keeping one-letter words. No word lists of any language are used.

1. `value_only`: every word belongs to attribute names or values of one product added or declined, and the values fit one of its variants. It does not apply while a `variant` or `product` pending is alive, because the value goes to that one.
2. `repeat`: only for an added product with `repeatedAt` null, whose variant is still in the order, and no alive pending of the same product. Every word belongs to its name or to attribute names and values, at least one to its name, and no value differs from the variant added. The full name must be present, or the decided actions must touch only that product.
3. With several candidates, the most recent resolution wins; for `value_only`, one the order already satisfies wins first.

«otro», «quiero», a number that is not a value of the product, and any other word fall to today's rules by construction.

| Layer | Types and authority |
| --- | --- |
| Contract | Strings and numbers validated with Zod; `revision` is an ISO date the client returns unchanged |
| Application | Branded ids; company and person from the session, never from the body |
| Domain | `ChatPending`, `PendingResolution`, `LateAnswer` |
| Rows | JSON columns parsed with their snapshot schema and `discountsBeforeSchema`; a mismatch is `INVALID_STORED_DATA` |

## 7. Persistence

One additive migration, `add_pending_resolutions`, generated with the Prisma CLI and owned by T1.

**`UnrecognizedPending`**

| Column | Type | Rule |
| --- | --- | --- |
| `companyId`, `id` | uuid | Primary key; `companyId` with the tenant default |
| `chatId`, `messageId` | uuid | Composite FKs with `companyId`, Cascade |
| `source` | enum `photo`, `text` | |
| `quantity` | integer | `CHECK` between 1 and 9999 |
| `orderId`, `attachedAt` | nullable | Both or neither (`CHECK`); composite FK to `Order`, Cascade |
| `lastChangedAt`, `createdAt` | timestamptz(3) | |
| `askId`, `askedAt` | nullable | Both or neither (`CHECK`) |
| `answeredByMessageId` | uuid, nullable | The message that took its place. With it, the row is no longer a product to resolve and is kept only so that undoing that message can return it |

Index on `(companyId, chatId)`. `findChatPendings` and `findChatPendingsForUpdate` return the joined set without the answered rows, and `saveChatPendings` writes each pending in its place. The limit of 10 is applied to the joined set when a pending is created, never when reading.

**How long a row is kept**

| Row | Kept until |
| --- | --- |
| To resolve | It is resolved, declined, ended by the limit, or its life ends |
| Answered (`answeredByMessageId` set) | The life it already had ends: its order stops being open for messages or, without an order, 7 days pass from `lastChangedAt`. The mark neither extends nor shortens it |

An undo of the message needs its order open, so an answered row that joined that order lasts as long as the undo can return it. The message transaction that marks a row never deletes it. Later message transactions of the chat read the answered rows under the lock, apply `pendingLife` as if they had no mark, and delete only those whose life ended. Until then a row past its life does no harm: undo applies the same check before returning it.

**`PendingResolution`**

| Column | Type | Rule |
| --- | --- | --- |
| `companyId`, `id` | uuid | Primary key; `companyId` with the tenant default |
| `chatId`, `messageId` | uuid | Composite FKs with `companyId`; chat Cascade, message Restrict |
| `pendingId` | uuid | No FK: pendings live in JSON |
| `kind` | enum `added`, `declined` | |
| `orderId` | uuid, nullable | Composite FK, Cascade |
| `createdOrder` | boolean, default false | |
| `item` | jsonb, nullable | `ResolvedItem` |
| `productIds` | uuid[] | Products of a declined pending, so a buyer message does not read the snapshots |
| `pendingsBefore`, `pendingsAfter` | jsonb | |
| `readyBefore` | boolean | |
| `discountsBefore` | jsonb, nullable | |
| `userId`, `createdAt` | text, timestamptz(3) | Who and when; composite FK to `User`, Restrict |
| `repeatedAt`, `undoneAt` | nullable | Who undid it goes in the log |

- `CHECK`: `added` has `orderId` and `item`; `declined` has neither `item` nor `createdOrder`.
- Partial unique index on `(companyId, pendingId) WHERE "undoneAt" IS NULL`.
- Indexes on `(companyId, chatId, createdAt)`, `(companyId, messageId)` and `(companyId, orderId)`.
- RLS enabled and forced with the company policy, in the same transaction, on both new tables.

**Existing tables**

- `OrderItemChange.resolutionId`: nullable uuid, composite FK to `PendingResolution` with Cascade, partial index where it is not null. `position` of a choice is the next free one for that message and order, so the current unique key stays.
- `ChatPendings.lastAsk`: nullable jsonb, a `PendingAsk`.
- `OrderItem.lastAdditionId`: nullable uuid, without index; it is read from the locked order.

The nullable columns have no default and rewrite no rows. The new foreign key is added `NOT VALID` and validated in a second statement. No existing data changes.

**SQL that must tell sources apart**

| Query | Change |
| --- | --- |
| `findMessageChanges`, `setUndoneVerdicts`, `releaseSupersededChanges`, supersede update | Filter by the source: `COALESCE("resolutionId", "messageId")` |
| `findLaterChanges` and the later changes of the review | An undone message leaves out only its rows without `resolutionId`; an undone resolution, only its own. A live choice made from an undone message still counts |
| `findOrderChanges` (rows) | Adds the resolutions of the order to the same limited, date-ordered list; a message's rows, its `EXISTS` and its count take only changes without `resolutionId` |
| `findOrderMarks` | A message's mark ignores rows with `resolutionId`; the lowest `seq` is still computed over all rows |
| `message_change_verdict_counts`, `screenshot_case_counts` | Replaced in the migration to ignore rows with `resolutionId`: a seller's choice is not a verdict on the reader |

**The previous core version**

It reads and writes the same database during the rolling deploy and after a rollback. The migration runs before either version uses it.

| Previous core | Result |
| --- | --- |
| Reads a chat with unrecognized pendings | It sees only the JSON, with today's shape. The message is read, applied and saved as before this feature |
| Saves or deletes the `ChatPendings` row | The unrecognized ones are in another table and stay. If it deletes the row, `lastAsk` is lost, which only turns a retry into «changed» |
| Reads outcomes, photo memory, order messages and reviews | Only shapes it knows |
| Reads an order with choices | It ignores `resolutionId`; the changes are ordinary rows with verdict `kept` |
| Does not recognize an unrecognized request | It gives today's notice and leaves no pending, as before this feature |
| Late answers and replacing an asked product | Today's rules while it runs |
| Undoes a buyer message that had replaced an unrecognized product | The undo works as today, but the product does not return |
| Undoes a buyer message whose photo or text also has a choice | It may take out both. The order stays correct; on return, the line of that choice offers no undo |

When the new version returns, the unrecognized pendings go on with the life they had: `pendingLife` ends those whose order closed or whose time passed.

## 8. Contracts between applications

New file `shared/contracts/chat-pendings.ts`. Everything is `z.strictObject` with `version: 1`.

| Endpoint | Request | 200 response |
| --- | --- | --- |
| `POST /api/messages/pendings` | `messageIds` (1 to 100) | `chatPendingsResponseSchema` |
| `POST /api/messages/:messageId/pendings/:pendingId/add` | `resolutionId`, `revision`, `variantId`, `quantity` (1 to 9999), `seen` | `{ version, resolutionId }` |
| `POST /api/messages/:messageId/pendings/:pendingId/decline` | `resolutionId`, `revision` | `{ version, resolutionId }` |
| `POST /api/messages/:messageId/pendings/:pendingId/ask` | `askId`, `revision`, `productId` or null | `{ version, question }` |
| `POST /api/messages/resolutions/:resolutionId/undo` | `version` | `{ version, resolutionId }` |

```ts
// shared/contracts/orders.ts: `orderCatalogProductSchema` is the element of today's `orderCatalogSchema`, given a name without changes.
export const pickerProductSchema = orderCatalogProductSchema.extend({ photoUrl: z.url().nullable() });

// shared/contracts/chat-pendings.ts

export const chatPendingsResponseSchema = z.strictObject({
  version: z.literal(1),
  /** Every alive pending, oldest first. Its length is the count of the strip. */
  pendings: z.array(z.strictObject({ id: z.uuid(), messageId: z.uuid() })),
  current: z.strictObject({
    id: z.uuid(), messageId: z.uuid(), revision: z.iso.datetime(),
    kind: z.enum(["product", "variant", "unrecognized", "unavailable"]),
    /** Only for `unavailable`. */
    name: z.string().nullable(),
    options: z.array(pickerProductSchema).max(4),
    known: z.record(z.string(), z.string()),
    quantity: z.number().int().min(1).max(9999),
    question: z.string().min(1),
    seen: z.strictObject({ orderId: z.uuid(), seq: z.number().int().min(0) }).nullable(),
  }).nullable(),
  resolutions: z.array(z.strictObject({
    id: z.uuid(), messageId: z.uuid(), byMe: z.boolean(),
    added: z.strictObject({ productName: z.string(), values: z.array(z.string()), quantity: z.number().int().min(1),
      createdOrder: z.strictObject({ id: z.uuid(), number: orderNumberSchema }).nullable() }).nullable(),
    undo: z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("available") }),
      z.strictObject({ kind: z.literal("refused"), reason: undoRefusalSchema }),
      z.strictObject({ kind: z.literal("none") }),
    ]),
  })),
});
```

| Status | Codes |
| --- | --- |
| 400 | `INVALID_INPUT` |
| 404 | `NOT_FOUND`: message, pending path or resolution of another company, or that does not exist |
| 409 | `PENDING_RESOLVED`, `PENDING_CHANGED`, `ORDER_CLOSED` (with `orderNumber`), `UNDO_REFUSED` (with `reason`) |
| 422 | `VARIANT_NOT_FOUND` (with `variantId`), `PRODUCT_NOT_FOUND`, `QUANTITY_ABOVE_LIMIT` |
| 503 | `SERVICE_UNAVAILABLE` |

**Order detail and catalog**

| Endpoint | Change |
| --- | --- |
| `POST /api/orders/:orderId/items` (new, `orders.sell`) | Request `{ version, additionId, variantId, quantity }`; response and errors of `PATCH` on the same path, without `ORDER_CHANGED` |
| `GET /api/orders/:orderId/item-photos` (new, `orders.view`) | `{ version, photos: [{ variantId, url }] }`; a variant without a photo is absent |
| `GET /api/orders/catalog?view=picker` | Leaves out hidden products and adds `photoUrl`. It requires exactly one place: `orderId=<uuid>`, the warehouse of that order, or `newChatOrder=true`, the warehouse a new chat order would leave from. Without `view`, the request and the response are today's |
| Any response with a review | With the header `x-chat-pendings: 1`, each point carries `messageId`. Without it, the points are today's |

The updated app sends the header from `apps/mobile/src/shared/infrastructure/api-client.ts`. Core is deployed before the app update is published. The web does not send the header.

`newChatOrder` names no branch: core resolves it with the same function that gives a new chat order its branch, without checking where the person sells. So it can neither answer `BRANCH_REQUIRED` nor show another branch's stock. Until PR 717 arrives, both places give the main warehouse, the only one there is. `loadChatPendings` uses the same rule for the stock of `current`.

`POST /api/messages/pendings` never answers 404. A 404 means a core without this feature (deploy or rollback): the app then treats the chat as today, with question boxes and **Enviar link**.

## 9. Events and cross-feature integration

No new event. A choice publishes what a chat message publishes when it writes an order; an addition from the detail publishes `order_edited`. Neither creates a seller notice. `products` exposes two more reads to `orders`: the picker view of the sale catalog, by search or by product ids, and photo URLs by variant.

| Failure window | What happens | Effect for the user |
| --- | --- | --- |
| The request does not reach core | Nothing is written | «No se guardó…», choices intact |
| Commit done, answer lost | The same id is repeated and core answers success | «Verificando…», then the result |
| Saved, but the later read fails | The app remembers which pending it resolved, does not show it again and reads again on refresh | The next action appears later; **Enviar link** stays hidden meanwhile |

## 10. Mobile

| File | Change |
| --- | --- |
| `whatsapp/domain/pending-choice.ts` (new) | Pure state of the action: chosen product, values, quantity, step; merge with a newer revision; enabled values and their stock |
| `whatsapp/application/load-chat-pendings.ts` (new) | Batches of 100. The latest batch gives `pendings` and `current`; all of them give `resolutions` |
| `whatsapp/application/resolve-pending.ts` (new) | Add, decline, ask and undo over `repeatWhileInDoubt`; maps the errors to the states of the product definition |
| `whatsapp/infrastructure/chat-pendings-api.ts` (new) | The five endpoints, with Zod |
| `whatsapp/presentation/use-chat-pendings.ts` (new) | Loads with the same triggers as `use-chat-orders.ts`; states loading, known and failed |
| `whatsapp/presentation/pending-action.tsx`, `pending-options.tsx`, `resolution-line.tsx` (new) | The action, its cards and the line under the message |
| `whatsapp/presentation/conversation-screen.tsx` | Places the action above the connection band, highlights its message, **Ver mensaje**, and hides the question boxes of messages listed in `pendings` |
| `whatsapp/presentation/order-strip.tsx`, `order-link.tsx` | Count; **Enviar link** only with a known count of zero; failed read with **Reintentar** |
| `orders/presentation/product-results.tsx`, `variant-choice.tsx`, `product-search-sheet.tsx` (new) | Results taken out of `product-picker-sheet.tsx`; values, stock and quantity; the sheet of the chat and the detail |
| `orders/presentation/product-picker-sheet.tsx` | Uses `product-results.tsx` and behaves the same in «Nueva venta» |
| `orders/presentation/order-detail-screen.tsx`, `order-detail-products-card.tsx` | **Agregar producto** and photos |
| `orders/presentation/review-points.tsx`, `order-review-modal.tsx` | **Ir al chat** or the text for another phone, through a new operation of the composition |
| `orders/domain/addition-attempt.ts` (new) | The identifier and state of an addition: choosing, saving, in doubt, saved |
| `orders/infrastructure/pending-addition-store.ts` (new) | The unconfirmed addition of each order, validated with Zod when read |
| `orders/infrastructure/order-api.ts` | Addition, photos and the picker view with its place |
| `apps/mobile/src/shared/infrastructure/api-client.ts` | The header `x-chat-pendings` |
| `apps/mobile/src/components/app-tabs.tsx` | `hidden` on `/whatsapp/chats/<chatId>`, not on `/whatsapp/chats/order/<id>` |
| `*-translations.ts` of both features | Every new text in Spanish and Portuguese |

- **`seen` and `revision` while choosing.** They are fixed when the seller first touches the action and replaced only by a conflict. A refresh that brings another revision of the same pending shows the new data, keeps the values that still apply and shows the conflict text.
- **Where the chat is.** `MessageStore.findByCoreMessageId` says whether the message is on this phone. **Ir al chat** uses the existing `noticeMessageId` route parameter.
- **Buyer's text and photo.** «Lucía pidió» reads the local message. The buyer's words do not come from core.
- **iPhone.** With `supportsSending()` false, **Preguntar** copies with `expo-clipboard`.
- **Place of the search.** From the detail, its `orderId`. From the chat, the order in `current.seen`; without one, `newChatOrder`. The order of the strip is not used: it may be closed, and the choice would create another.
- No local table, SQLite migration or native module is added.

**Identifiers of a write**

| | Chat (`resolutionId`, `askId`) | Order detail (`additionId`) |
| --- | --- | --- |
| Created | When the action shows a pending, before any tap | When the sheet opens, before any tap |
| Identifies | The one choice for that pending | The one addition of that opening: the sheet adds one product and closes |
| Lasts in the app | Until core confirms a save; a pending that returns after an undo gets a new one | Until core confirms the save, also if the app is closed. Refusals, changes of product or quantity and «not sent» keep it, because nothing was written |
| Repeated in core | Success without writing. Another id for the same pending: `PENDING_RESOLVED`, by the unique index | Answers the current order without writing |
| Lasts in core | With the resolution | While the line exists and no other addition from the detail falls on it |

- **Double tap.** The press marks the attempt as saving before any `await`, so a second tap does nothing. If it did get through, it would carry the same id.
- **In doubt.** Product, values and quantity are blocked, and **Comprobar de nuevo** repeats the same request with the same id until core gives a definite answer.
- **Closing the sheet in doubt.** The attempt belongs to the detail screen, not to the sheet. While it is unresolved, **Agregar producto** and **Editar** are blocked and the detail shows **Comprobar de nuevo**. A new id cannot exist before the doubt ends.
- **Leaving the detail or closing the app in doubt.** The attempt (id, order, variant, its name for the seller, quantity) is stored on the phone before sending, one per company and order, and deleted on a definite answer. On return, the detail finds it, stays blocked as above and offers **Comprobar de nuevo**; a request still on its way cannot meet a second id. If it cannot be stored, nothing is sent and it is «not sent». It uses the storage of unsent sales (`pending-order-confirmation.ts`), with its own key.
- **Not sent or in doubt.** The connection is checked before sending, as `products/presentation/is-online.ts` does. Without connection nothing is sent and it is «not sent». Any `NETWORK_ERROR` after sending is a doubt.

| Situation | Decision |
| --- | --- |
| No connection before sending | Not sent; the next press uses the same id |
| Lost answer | Same id, with the current delays; then **Comprobar de nuevo** with the same id |
| Leaving the chat in doubt | Nothing is stored; the state is read on return, before the action is shown. The unique index of the pending stops a second save |
| `PENDING_RESOLVED`, `PENDING_CHANGED`, `ORDER_CLOSED` | Reads pendings and orders again |

## 11. Transactions and concurrency

`resolvePending`, `askAboutPending` and `undoResolution` each run in one company transaction, with the wrapper `applyChatMessage` uses:

1. Lock the contact.
2. Lock the open order, if any.
3. Lock the `ChatPendings` row and the `UnrecognizedPending` rows of the chat, by id.
4. Check idempotency, life, revision and `seen`.
5. Write order, change rows, pendings and resolution. Commit; then the success log.

`undoMessageChanges` keeps its order lock followed by pendings, which is the same relative order. `editOrder` with `add` takes only the order lock.

| Simultaneous operations | Result |
| --- | --- |
| Two sellers on one pending | The second finds it gone: `PENDING_RESOLVED`. The unique index closes any other path |
| Seller and buyer's «M» | Message first: `PENDING_RESOLVED`. Seller first: the message is decided under the lock and is a late answer |
| Seller and «polo premium negro M» | Message first: resolved or changed. Seller first: `repeat` |
| Payment while choosing | `ORDER_CLOSED`; the paid order does not change |
| Two additions from the detail with different ids | They are two requests: they run one after the other, and both stay |
| Two requests with the same `additionId` | The order lock serializes them; the second finds the id and writes nothing |

## 12. Code organization

| Place | Contents |
| --- | --- |
| `domain/` | `late-answer.ts`, `pending-resolution.ts` (new); `chat-pendings.ts`, `pending-transitions.ts`, `chat-order.ts`, `message-changes.ts`, `order-review.ts`, `suggested-question.ts` |
| `application/` | `write-chat-order.ts` (new: `priceTouchedLines`, `settleDiscounts`, `readPricing` and the saving of the order, moved from `apply-chat-message.ts` without changing behavior); `load-chat-pendings.ts`, `resolve-pending.ts`, `ask-about-pending.ts`, `undo-resolution.ts`, `read-order-item-photos.ts` (new); the modified use cases of section 5 |
| `infrastructure/` | `pending-resolution-repository.ts`, `unrecognized-pending-repository.ts` (new); `chat-pending-repository.ts`, `message-change-repository.ts`, `order-review-repository.ts`, `chat-order-repository.ts`, `order-repository.ts` |
| `presentation/` | `message-pending-routes.ts` (new); `order-items-routes.ts`, `api-routes.ts`, `order-review-json.ts` |
| `composition.ts` | Wires the new use cases; no rules |
| `shared/domain` | `message-words.ts` (all words, shared with `searchedWords`) |
| `products` | `order-stock.ts` (picker view, photos), `composition.ts` |
| `apps/core/src/app.ts`, `composition/route-permissions.integration.test.ts` | Mounting and permissions of the new routes |

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `chat_pending_resolved` | info | After commit | `["companyId","userId","chatId","messageId","pendingId","resolutionId","kind","subject","orderId","createdOrder","durationMs"]` |
| `chat_pending_resolution_refused` | info | Route | `["companyId","userId","pendingId","errorCode"]` |
| `chat_pending_asked` | info | After commit | `["companyId","userId","chatId","pendingId","subject"]` |
| `chat_pending_resolution_undone` | info | After commit | `["companyId","userId","resolutionId","kind","orderId"]` |
| `chat_late_answer_ignored` | info | After the message commits | `["companyId","chatId","messageId","resolutionId","kind","noticed"]` |
| `order_item_added` | info | After commit | `["companyId","userId","orderId","variantId","quantity","repeated"]` |
| `invalid_stored_unrecognized_pending` | error | Repository | `["companyId","chatId"]` |
| `invalid_stored_pending_resolution` | error | Repository | `["companyId","resolutionId"]` |

The buyer's text, names, phones, the question and the search text are never logged.

## 14. Tests

**Unit, core**

- `test("an unrecognized pending has the life and the limit of any other")`
- `test("a silent miss leaves no pending")`
- `test("a photo with several products leaves one and a text with two unknown products leaves two")`
- `test("a size of a product the seller added or declined changes nothing and notifies")`
- `test("a size the order already has of that product gives no notice")`
- `test("a size goes to another pending that is still alive")`
- `test("the first text that repeats the added product adds nothing and the second follows today's rules")`
- `test("otro, quiero, a quantity or a different value follow today's rules")`
- `test("a late answer stops counting when the order closes or the choice is undone")`
- `test("a message takes the place of the last asked product only after the seller wrote")`
- `test("completing another pending does not take the place of an asked product")`
- `test("an unrecognized product does not hold back the ready notice")`
- `test("a choice ends the remembered ready without a notice and undo restores it")`
- `test("a new product after a choice follows today's rules")`
- `test("a doubtful pending with one offered candidate keeps it and with none is unavailable")`

**Integration, core**

- `test("an unrecognized pending leaves the pendings row, the outcomes and the order message as the previous version reads them")`
- `test("saving or deleting the pendings row keeps the unrecognized ones")`
- `test("an answered product is kept while its life lasts and deleted after it ends")`
- `test("an answered product does not count, is not shown and is not replaced again")`
- `test("undoing a message returns the unrecognized product it had replaced, also after later messages of the chat")`
- `test("undoing a message does not return a product whose life ended")`
- `test("the report functions ignore the changes of a seller's choice")`
- `test("a choice without stock leaves the order waiting for stock")`
- `test("a live choice still blocks an earlier undo after its message is undone")`
- `test("a question about a resolved photo closes for installed apps")`
- `test("the question of a message that left two products stays until both are resolved")`
- `test("resolving one of two products does not bring back a question a later request had closed")`
- `test("adds the chosen variant at the current price without a doubt mark or a review")`
- `test("creates the order with the person as seller when none is open")`
- `test("repeating a resolution adds the product once")`
- `test("two sellers resolving the same pending leave one product")`
- `test("a buyer answer and a seller choice at once leave one product, whichever is first")`
- `test("a pending the buyer changed is refused and adds nothing")`
- `test("a variant a message added meanwhile is refused once and accepted after it is seen")`
- `test("a paid order refuses the choice and names the order")`
- `test("hidden and unsold variants are refused")`
- `test("undo takes out only that choice and returns the pending with its earlier life")`
- `test("undo from the web row reverts a seller's choice")`
- `test("undo is refused for the only product of the order and after a later change")`
- `test("a declined product returns only while it would be alive")`
- `test("an earlier doubt on the same line keeps asking for review")`
- `test("asking twice with the same id changes the pending once")`
- `test("another company cannot read, resolve, ask or undo")`
- `test("a client without the header receives today's review and catalog")`
- `test("adding from the detail keeps the other lines and their discounts")`
- `test("adding from the detail to a paid order leaves the difference as balance")`
- `test("repeating an addition from the detail adds it once")`
- `test("two simultaneous requests with the same addition id add it once")`
- `test("a shipped order refuses the addition")`
- `test("the picker needs one place and accepts a new chat order")`

**Mobile**

- `test("marks what the buyer said and an attribute with one value, and nothing else")`
- `test("shows stock only for the last attribute and disables combinations that are not sold")`
- `test("shows the oldest product and the link only after the last one")`
- `test("withholds the link and offers a retry when the pendings cannot be read")`
- `test("keeps the choices when the save was not sent")`
- `test("two quick taps send one addition")`
- `test("checking again repeats the same addition, also after closing the sheet or the app")`
- `test("a new addition gets a new id only after the previous one is confirmed")`
- `test("verifies a lost answer with the same id")`
- `test("a core without the feature leaves the chat as today")`
- `test("offers the four options of a doubtful product")`
- `test("shows the buyer's change and keeps the choices that still apply")`
- `test("asking appends the question once and only after it was saved")`
- `test("shows the undo or its reason under the message")`
- `test("hides question boxes of messages with a product to resolve")`
- `test("hides the menu in a conversation and not in its order")`
- `test("adds a product from the detail and hides the row while editing")`
- `test("goes to the chat from a point or names the other phone")`
- `test("new sale keeps offering hidden products")`

The web gets no new browser test: its screens do not change.

**Manual checks:** those of «Final verification» in section 16.

## 15. Limits and checks during implementation

- **Left out:** any web change, listing unrecognized products outside the chat, adding several products at once, storing the doubtful saves of the chat on the phone (the pending's unique index already protects them), and changes to the reader's prompts.
- **Deploy window and rollback.** While the previous version runs, it leaves no unrecognized pendings and applies no late-answer rule, as today; no message fails and none stored is lost. The integration tests check the stored shapes with a frozen copy of the current schemas.
- **Late answers are strict.** «la M porfa» has words outside the catalog and follows today's rules.
- **Check the tab bar.** `hidden` must not leave an empty band or reset the navigation on the Android emulator. If it does, stop and report it to the coordinator.
- **Check the height of the action** with the keyboard and large fonts at 360 wide.
- **Check the web row of a choice.** Its changes arrive with verdict `kept`; the row must read as any other of «Cambios por mensajes» and offer undo under the same conditions.
- **Check that `writeChatOrder` changes nothing**: the current tests of `apply-chat-message` pass without edits.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1:  T1 (core: messages, whole migration, chat contract)
Wave 2:  T3 (core and mobile: order detail, catalog and picker)       after T1
Wave 3:  T2 (core: seller)     ||  T4 (mobile chat)                   after T1 and T3
Wave 4:  T5 (branches and warehouses, core)                           after T2, T4 and PR 717 in main
```

5 tasks, and why not fewer: T1, T3 and T2 change `composition.ts` and other core files, so they go one after the other, and together they are some 4,700 lines. T4 is another application, touches no file of T2 and is as large. T5 waits for another pull request. T1 and T3 do not run in parallel because they would share the schema, `composition.ts` and `order-review.ts`; a separate base task would only move that wait.

| Task | Expected lines, code and tests (estimate) |
| --- | --- |
| T1 | 1,500 |
| T3 | 1,700 |
| T2 | 1,500 |
| T4 | 1,500 |
| T5 | 250 |

T3 is somewhat above the guide's reference. Splitting its core and mobile halves would add a task without freeing parallel work.

### T1. What a buyer message leaves and answers

**Scope:** the whole migration of section 7, with the columns T2 and T3 use; both new repositories and the joined read and save of pendings; `shared/contracts/chat-pendings.ts` and the named product schemas in `shared/contracts/orders.ts`; the subject `unrecognized`; every reader of `subject.kind`; section 5.1; `lateAnswerOf`.
**Out of scope:** endpoints, use cases of the seller, mobile, and any use of `lastAdditionId` or `lastAsk`.
**Acceptance criteria:**
1. A photo that matches nothing leaves one pending and today's notice; the order review, its list badge and the web show nothing new.
2. The same photo while the catalog cannot be searched leaves none.
3. With a stored resolution of Polo premium · Negro · M, «L» leaves the order equal with the `variant_only` notice; «negro» and «M» give none; «polo premium azul L» adds Azul · L.
4. With that resolution, «polo premium negro M» adds nothing the first time and adds one the second.
5. With an asked photo and a later outgoing message, «gorra negra» adds the gorra and ends the photo; without the outgoing message, the photo stays. After two more messages of the chat, the answered row is still stored; once the order is paid, the next message of the chat deletes it.
6. Everything stored after a photo that is not recognized parses with a frozen copy of the current schemas; the current message code reads and applies another message of that chat, and the unrecognized pending is still there.
**Tests:** the unit tests of core, except the ones about choosing and about offered candidates; the integration ones about the previous version, about keeping the unrecognized pendings, about answered products (kept, deleted and not counted) and about the report functions.
**Files:** modifies `apps/core/prisma/schema.prisma`, `domain/chat-pendings.ts`, `domain/pending-transitions.ts`, `domain/chat-order.ts`, `domain/photo-just-sent.ts`, `domain/order-review.ts`, `domain/reader/check-requests.ts`, `application/apply-chat-message.ts`, `application/load-order-review.ts`, `application/reader/load-reading-context.ts`, `infrastructure/chat-pending-repository.ts`, `products/domain/message-words.ts`, `apps/core/src/shared/domain/message-words.ts`, `shared/contracts/orders.ts`, `composition.ts`; creates the migration, `infrastructure/unrecognized-pending-repository.ts`, `domain/late-answer.ts`, `domain/pending-resolution.ts`, `infrastructure/pending-resolution-repository.ts`, `shared/contracts/chat-pendings.ts`; pattern: `infrastructure/message-change-repository.ts`.
**Review:** own — migration, contract and what the buyer's messages do to an order.
**Depends on:** nothing.
**Implementation notes:** the live resolutions are read once per buyer message, inside the lock: one query led by `(companyId, chatId, createdAt)`, only rows that are not undone, with the pending lifetime as lower bound when they have no order, and only the columns the rule needs, without the pendings snapshots. The products they name are read in one batched query, and none is read when there are no live resolutions. The partial index on `OrderItemChange` locks its writes while it is built: keep that statement the last one of the migration.

### T2. The seller resolves, asks and undoes

**Scope:** sections 5.2 to 5.6 with their routes; `write-chat-order.ts`; the SQL table of section 7; permissions, logs and the new question text.
**Out of scope:** mobile, late answers, adding from the detail, the header of the review points.
**Acceptance criteria:**
1. Order #1048 has S/ 25.00; resolving with Polo premium · Negro · M, quantity 1, gives S/ 74.00, without «Con duda» and with nothing to review.
2. Two simultaneous requests with different ids leave one unit; the second receives `PENDING_RESOLVED`.
3. The web shows the choice as its own row, and its current undo button reverts it.
4. The buyer pays first: `ORDER_CLOSED` with 1048 and the order does not change.
5. A person of another company receives an empty answer from the read and 404 from the other four endpoints.
6. In an order with another product, «gorra negra» had taken the place of an asked photo and the buyer wrote again: undoing «gorra negra» takes out the gorra and the photo is to be resolved again.
7. A text left two products to resolve: with one resolved, an installed app still shows its question; with both, it does not.
**Tests:** the integration tests of core not listed in T1 or T3, and the unit ones about choosing and offered candidates.
**Files:** modifies `application/apply-chat-message.ts`, `application/undo-message-changes.ts`, `application/load-order-review.ts`, `domain/message-changes.ts`, `domain/chat-order.ts`, `domain/suggested-question.ts`, `infrastructure/message-change-repository.ts`, `infrastructure/order-review-repository.ts`, `infrastructure/chat-order-repository.ts`, `infrastructure/pending-resolution-repository.ts`, `infrastructure/unrecognized-pending-repository.ts`, `application/find-open-questions.ts`, `infrastructure/open-question-repository.ts`, `composition.ts`, `apps/core/src/app.ts`, `apps/core/src/composition/route-permissions.integration.test.ts`; creates `application/write-chat-order.ts`, `load-chat-pendings.ts`, `resolve-pending.ts`, `ask-about-pending.ts`, `undo-resolution.ts`, `presentation/message-pending-routes.ts`; pattern: `application/undo-message-changes.ts` and `presentation/message-order-routes.ts`.
**Review:** own — prices, locks, idempotency, isolation and contract.
**Depends on:** T1 (tables, subject and contract) and T3 (catalog read by product ids, with photos and without hidden products). It shares no file with T4.
**Implementation notes:** a filter on `COALESCE("resolutionId", "messageId")` alone cannot use the current indexes: keep `companyId` and `orderId` in every such query, or filter by the concrete column once the source is known. `loadChatPendings` computes undo for all resolutions from one read of changes, one of later changes and one of order lines per order, never one per resolution. `loadChatPendings` takes no lock. In `resolvePending`, everything that does not depend on the locked state is read before the locks. `UnrecognizedPending` is indexed only by `(companyId, chatId)`: `findOpenQuestions` and the undo of a message filter by the chat as well as by the message, and `findOpenQuestions` reads the live resolutions and the unrecognized rows of all its messages in one query each.

### T3. Add a product from the order detail

**Scope:** section 5.7; `view=picker`, photos and `x-chat-pendings`; the search sheet and the choice of values; **Agregar producto**, photos of the lines and **Ir al chat**. The catalog read by product ids that T2 uses belongs here.
**Out of scope:** the conversation, the strip and the bottom menu.
**Acceptance criteria:**
1. A manual order accepts a product and shows the new total; a shipped one does not show the row.
2. A paid order of S/ 25.00 plus a product of S/ 49.00 shows S/ 49.00 as balance.
3. A line edited meanwhile by another person keeps its change.
4. Two quick taps, a lost answer with its retry, and **Comprobar de nuevo** after closing the sheet or the app leave one unit.
5. A hidden product is not found from the detail and is still found in «Nueva venta».
6. A point leads to its message, or shows the text for another phone; from the review with corrections it asks first.
7. Without the header and the parameter, the responses are identical to today's.
**Tests:** the integration tests of core about the header, the picker and adding from the detail; the mobile ones about choosing values, the detail, the points and new sale.
**Files:** modifies `application/edit-order.ts`, `application/load-order-review.ts`, `domain/order-review.ts`, `infrastructure/order-repository.ts`, `presentation/order-items-routes.ts`, `presentation/api-routes.ts`, `presentation/order-review-json.ts`, `composition.ts`, `products/infrastructure/order-stock.ts`, `products/composition.ts`, `shared/contracts/orders.ts`, `shared/contracts/order-items-edit.ts`, `shared/contracts/order-review.ts`, `apps/mobile/src/shared/infrastructure/api-client.ts`, `apps/core/src/composition/route-permissions.integration.test.ts` and the `orders` files of section 10; creates `application/read-order-item-photos.ts`, `product-results.tsx`, `variant-choice.tsx`, `product-search-sheet.tsx`, `orders/domain/addition-attempt.ts`, `orders/infrastructure/pending-addition-store.ts`; pattern: `order-detail-products-card.tsx` and `product-picker-sheet.tsx`.
**Review:** own — prices, idempotency and contract.
**Depends on:** T1 (columns and product schemas).
**Implementation notes:** photos, stock and prices of the picker come from the same batched read, with only the first photo of each product, and the search keeps today's result limit. `readOrderItemPhotos` is one query over the variants of the order; the detail asks for it once per set of variants, not on every refresh. The sheet waits for a pause in typing before each search and drops answers of an earlier text.

### T4. The action in the chat

**Scope:** the `whatsapp` files of section 10 and `app-tabs.tsx`, in Spanish and Portuguese, light and dark, with components of the design system.
**Out of scope:** core, the order detail.
**Acceptance criteria:**
1. Two products to resolve: the strip says 2, the oldest is shown, and **Enviar link** returns only after the second.
2. An unrecognized photo in a chat without an order shows the action without a strip.
3. «Hola Lucía» already written plus **Preguntar** leaves both texts, once, and sends nothing.
4. Without connection, product, color, size and quantity stay, and the text box does not change.
5. A lost answer shows «Verificando…» and then the real state.
6. The menu is hidden in the conversation and visible in its order.
7. No user-facing string is outside the translation files.
**Tests:** the remaining mobile tests.
**Files:** modifies `conversation-screen.tsx`, `order-strip.tsx`, `order-link.tsx`, `whatsapp/composition.ts`, the feature's translations, `app-tabs.tsx`; creates the new `whatsapp` files of section 10; pattern: `use-chat-orders.ts`, `infrastructure/chat-orders-api.ts`.
**Review:** own — consumes the contract and retries writes that change an order.
**Depends on:** T1 (contract) and T3 (picker). It is built against the contract with fakes; its emulator check runs when T2 is merged. It shares no file with T2.
**Implementation notes:** the pendings load runs beside the orders load, not after it, one request at a time and with the same collapsing of triggers. The 30-second refresh asks only for the latest batch of 100; older batches are read again only when their messages change or after a resolution or an undo. Typing in the text box must not render the action or the message list again.

### T5. Branches and warehouses

PR 717 reached `main` on 26/12/2026, before T2 and T4 started, so the work of this task is split (coordinator). T5 runs before T2: it merges `main` and adapts what T1 and T3 built (the picker, `POST …/items` and its `place`, and the conflicts). T2 builds `loadChatPendings` and `resolvePending` directly with the scope of the order's warehouse or the main branch's, and covers criteria 1 and 2 for them with their tests. T4 does not change.

**Scope:**

| What 717 changes | Built now | Adaptation |
| --- | --- | --- |
| `findSellableVariants`, `findOfferedVariants` and `searchSaleCatalog` take a `StockScope` | Main warehouse | `loadChatPendings` and `resolvePending` use the scope of the open order, or the main branch's |
| `GET /api/orders/catalog` accepts `orderId` or `branchId` | `view=picker` already receives `orderId` or `newChatOrder` | `orderId` resolves with `readOrderStockScope`; `newChatOrder`, with the warehouse of `mainBranchId`, without going through `readSaleScope`. The app does not change |
| New chat orders need `branchId` | Seed without a branch | `resolvePending` passes `mainBranchId`, like `applyChatMessage` |
| Responses with an order include `place` | `POST …/items` without it | It answers with `requestOrderPlace` |
| `publishStockIncreased(warehouseId, …)` | Current signature | None of its own: `editOrder` resolves it |
| `app-tabs.tsx`, `order-detail-screen.tsx`, `order-api.ts`, translations | Edited by both | Conflicts resolved keeping both changes |

**Out of scope:** choosing a warehouse in the action or in the sheet.
**Acceptance criteria:**
1. With 6 units in the order's warehouse and 10 in another, the action, the search and the detail show 6.
2. Without an open order, they show the main branch's warehouse, and the created order belongs to that branch. This holds for a person who sells in several branches and for one whose only branch is not the main one, without `BRANCH_REQUIRED`.
3. The migrations of this feature are applied after those of 717.
**Tests:** `test("shows the stock of the order's warehouse")`, `test("an order created from the chat belongs to the main branch")`, `test("the picker of a new chat order shows the main branch to a seller of several branches")`, `test("the picker of a new chat order shows the main branch to a seller of another branch")`.
**Files:** modifies `application/load-chat-pendings.ts`, `application/resolve-pending.ts`, `composition.ts`, `presentation/api-routes.ts`, `presentation/order-items-routes.ts`; in mobile, only the merge conflicts of the table; pattern: how 717 adapts `apply-chat-message.ts`.
**Review:** own — stock per warehouse and isolation.
**Depends on:** T1, T3 and PR 717 in `main`. T2 depends on it.

### T6. Emulator check and finish of the chat action

Added by the coordinator once T1 to T5 were merged. T4 was built with fakes, so this is the first time the app runs against core.

**Scope:** walk the action, the search sheet, **Agregar producto**, the photos and **Ir al chat** on the Android emulator against this worktree's core; fix in the mobile app what does not match the approved mockups (`.impeccable/mocks/resolver-productos-chat/`) or the product draft; and close these review findings of T4:

1. When the read after a saved question fails and the buyer writes meanwhile, the values the seller chose are not replaced without «El cliente escribió mientras elegías…»: the conflict is given when the choice was touched and `known` or `quantity` changed.
2. In that same window, a `PENDING_CHANGED` refusal does not blame the connection.
3. A resolution undone does not come back from the cached copy when many messages arrive later.
4. «Resuélvelo desde el teléfono que tiene este chat.» goes away when the message reaches this phone.

**Out of scope:** core, except a defect that prevents a criterion, which is reported before it is fixed; new features; new texts beyond the ones a finding needs.
**Acceptance criteria:**
1. At 360x640 dp, with the keyboard open and closed, the action never covers the text box, and all of its content can be reached by scrolling.
2. **Preguntar** from an action expanded over the keyboard leaves it in one line, with the question in the text box.
3. With the largest system font no text or button is cut or overlaps.
4. Every mockup state is reached with real data and matches it in light and dark. The states without a mockup (saving, no connection, refusal, conflict) use the same look.
5. The bottom menu is hidden inside a conversation and comes back on leaving it.
6. Adding, declining, asking and undoing save in core, and the order detail shows the result.
7. The texts are right in Portuguese.
**Tests:** a mobile unit test for each finding and for each defect the walk finds that a unit test can reproduce.
**Files:** `apps/mobile/src/features/whatsapp/` and, for defects found in the walk, `apps/mobile/src/features/orders/`.
**Review:** own — visual fidelity and the conflict rules.
**Depends on:** T2 and T4.

### Final verification

- The 36 acceptance criteria of the product definition, on the Android emulator against a local core.
- Every mockup in `.impeccable/mocks/resolver-productos-chat/` compared with the app, 360 wide, light and dark, with large fonts, in Spanish and Portuguese. The captures go in the pull request.
- The installed version of the app against the new core: chat, question boxes, review and **Enviar link** work.
- Before publishing: the core of `main` against the migrated database, with a chat that has an unrecognized pending. It applies a buyer message, and the pending is still there with the new core.
- The web: review, «Cambios por mensajes» and its undo with a seller's choice.
- `docs/message-to-order.md`, `docs/order-review.md`, `docs/whatsapp.md` and `docs/order-view.md` updated, and the drafts retired as the Documentation skill says.

## 17. Questions decided by the review gate

For the founder to confirm in the final pull request. «Coordinator» means the coordinator with the reviewer's agreement.

| # | Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- | --- |
| 1 | Which buyer message takes the place of an unrecognized product the seller asked about? | Only one that adds a **new** product or leaves a new one to resolve. One that merely completes another pending («M» for a polo that was waiting) does not. **This is narrower than the product definition**, which says «adds a product or leaves one to resolve»; the final pull request must tell the founder | Coordinator | «M» for another polo must not erase the photo's request | The literal text: any message that adds a product, also when it completes another pending |
| 2 | Does an unrecognized product hold back «Pedido #N listo»? | No. The chat still withholds **Enviar link** | Coordinator | The product definition keeps notices as today | Holding the notice back, as the other pendings do |
| 3 | What does **Preguntar** say for an unrecognized text? | «¿Me dices el nombre del producto que buscas?» / «Pode me dizer o nome do produto que você procura?» | Coordinator | There is no photo to ask about | Reusing the question about the photo |
| 4 | Does the crossed answer that repeats what the seller added need the full name? | No. Part of it is enough («polo negro M» for Polo premium), when today's rules would only touch that same product | Coordinator | A buyer rarely writes the full name, and the condition prevents confusing it with another product | Only the full name, which would add a second unit |
| 5 | What does an unrecognized photo followed by a text that is not recognized either leave? | Two products to resolve | Coordinator | It is what the product definition says | Joining them into one, which would need to guess that they are the same request |
| 6 | If the seller undoes a buyer message that had replaced an unrecognized product, does the product return? | Yes, as it was, while it would still be alive | Coordinator | Undoing gives back what the message had replaced | Losing it |
| 7 | Is the window of two sellers adding the same variant from the detail accepted? | Yes, only for two sellers and the same order. It could leave one unit too many if the first one's answer was lost and the second one's addition lands before the first one's check, which has no time limit because of **Comprobar de nuevo**. A single seller can never cause it | Coordinator | It is rare, and the extra unit is visible and removed with **Editar** | A table only for the additions of the detail |
| 8 | What happens to buyer messages while the previous core version runs, in a deploy or a rollback? | They are applied as before this feature, and the stored unrecognized products are kept (section 7) | Reviewer asked for it in round 1; coordinator set the condition | A stored shape the previous version cannot read makes a message fail for good, not retry | Storing the new shape in `ChatPendings`. A flag or two deploys |
| 9 | Which stock is shown when the chat has no open order and there are several branches? | That of the warehouse the new order would leave from, named by `newChatOrder` | Reviewer asked for it in round 1; coordinator set the condition | A seller of several branches, or of another one, must see the figure of the order that will be created | Sending no place. Naming the main branch from the app, which core refuses to someone who does not sell there |
| 10 | How long is the row of a replaced unrecognized product kept? | Until the life it already had ends (section 7) | Reviewer asked for it in round 2; coordinator set the limit | Undoing needs the row, and its life covers the time in which undoing is possible | Deleting it on the next save. Keeping it without a limit |

**Risks left open.** Without a Todoist task unless the founder asks for one:

- The two-seller window of question 7.
- An undo run by the previous core version does not return a replaced unrecognized product. It only happens during a deploy or after a rollback.
- Without T5, criterion 22 of the product definition stays pending if this feature is published before PR 717 or together with it.
