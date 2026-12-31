# When an order closes for WhatsApp products: technical design

**Status:** design closed, pending implementation; the review gate approved it in round 1, and the founder confirms its answers in the final pull request ([Questions decided by the review gate](#17-questions-decided-by-the-review-gate)). Based on [the product definition](configurar-con-que-estado-se-cierra-un-p.md). Base: `configurar-con-que-estado-se-cierra-un-p` at `267d5c7b4`.

In this document `O` stands for `apps/core/src/features/orders` and `R` for `apps/core/src/features/automatic-replies`.

## 1. Technical goal

Each company stores one value, its order closing rule. Everything that asks whether a chat order still accepts products answers with that rule and the order's current state; nothing is copied into the order. Under the dispatch rule a buyer message or a seller's choice in the chat adds to an order that is already confirmed, paid or deducted: the payment stays, the balance is derived, the stock is settled in the same transaction and the seller is told.

```text
Company.orderClosing ──read once per operation──▶ isOpenForMessageItems(order, chatId, closing)
                                                        │
buyer message / seller choice ──▶ chat order target ──▶ apply (additions only once committed)
                                                        ├─▶ order_edited ──▶ stock deducted, adjusted or waiting
                                                        ├─▶ OrderItemChange ──▶ review, undo, receipt approval without amount
                                                        └─▶ changed_after_link ──▶ «Pedido #N cambió» and automatic reply
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Where the choice lives | Column `Company.orderClosing`, a Postgres enum with `confirmation_or_payment` (default) and `dispatch`. One value per company needs no table, no version and no history. |
| Who owns it | The `orders` feature: it is the only one that interprets it. Automatic replies receive the result through the existing `readReplyState` capability. |
| When it is read | Once per operation, uncached, and passed as an argument. Inside a write it is read in the same transaction, after the contact lock. A failed read fails the operation with `PERSISTENCE_UNAVAILABLE`; no default is assumed. |
| Rule | One domain function decides (`isOpenForMessageItems`) and one SQL fragment mirrors it for the two set-based queries. An integration test compares both over the same orders. |
| Rejected payments in SQL | The candidate query excludes an order with any payment that is not voided, like the domain. Today it lets a rejected one through, so a newer order with a rejected receipt hides an older open one. |
| Additions only | A pure predicate over the order, `acceptsOnlyAdditions`, without looking at the setting: under the default rule an open order never meets it. |
| Refused removals | They reuse the `order_closed` outcome and its notice. No new outcome, text or error code. |
| Price mentioned for a line already in the order | On an order that only accepts additions it is refused like any other change of a line. A price said together with an added product is kept, as today. |
| Stock | The tail that edits already use, `settleEditStock`, runs in the message, in the seller's choice and in the undo. No new stock event or listener. |
| Who the stock movement is attributed to | The seller whose session registered the message, or the one who chose or undid. |
| Document that closes the order | Any non-null `Order.taxSubmissionLock`. The invoicing feature does not change. |
| Pendings while a document closes the order | They are held: neither alive nor ended, so they are «Por resolver» again if the document is rejected. |
| Notice of the change | Reuses the `changed_after_link` outcome with an `afterCommitment` mark. Its amounts are read when the push is described, so they are current even after a long reply pause. |
| Notice and automatic replies | `settleNotice` is the only place that guarantees the change is told. `planReply` keeps its rules. |
| Yoyos sending the link | It does not start a new notice cycle on a confirmed or paid order; the seller taking the link does. Otherwise every answered addition would notify again. |
| Reply on a confirmed or paid order | When it carries the link, the text is the fixed one, without the AI. Yoyos writes the amounts and the link sentence, the prompt does not change and no paid evaluation is needed. |
| Receipt older than an addition | A per-payment mark computed by core. Clients never compare dates. |
| Installed mobile apps | They parse orders strictly, so the mark is sent only to a client with the header `x-order-chat-additions: 1`, the existing pattern. An app without the update keeps opening the approval with the balance. |
| Two administrators at once | Last save wins: the `PUT` is idempotent and has no version. |
| Switches | None. The default value is today's behavior. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Open rule | `O/domain/message-order.ts` `isOpenForMessageItems`, `messageOpenIntervals` | Fixed: any payment not voided, checkout confirmation, dispatch or deducted stock closes |
| SQL copies of the rule | `O/infrastructure/order-repository.ts` `findOpenChatOrderCandidate`; `O/infrastructure/open-question-repository.ts` `findOrderQuestionFacts` | Written separately and different for a rejected payment: the first excludes only `confirmed` and `reported`, the second every one not `voided` |
| Target of a message | `order-repository.ts` `readChatOrderTarget`, `findLatestChatOrderState`; `O/domain/chat-order-target.ts` | Candidate, lock, re-check with the domain; otherwise the latest order decides `closed`, `cancelled` or `none` |
| Applying a message | `O/application/apply-chat-message.ts` `applyInTransaction` | Contact lock, target, pendings, decision, items, pendings, change rows, outcome. It never touches stock |
| Actions on the order | `O/domain/chat-order.ts` `applyChatActions`, `withOrderItem`; `O/domain/reader/check-requests.ts` `checkOne` | A change without an open order is `blocked: order_closed` |
| Life of a pending | `O/domain/chat-pendings.ts` `pendingLife` | Attached pendings live while their order is the open target; the next save drops the rest |
| Seller's choice and undo | `O/application/resolve-pending.ts`, `pending-choice.ts`, `undo-resolution.ts`, `undo-message-changes.ts` | They assume that an open order has no deducted stock |
| Stock of an edit | `O/application/apply-items-edit.ts` `settleEditStock`; `O/application/deduct-due-stock.ts` | Publishes `order_edited` in the transaction: deducts what is due, or adjusts a deducted order by the difference |
| Transactions | `O/composition.ts` `scopedOrderTransaction`, `producerTransaction` | The second bounds lock and statement waits; publishers of stock events use it. Messages and choices use the first |
| Review | `O/domain/order-review.ts` `pointsOfOrder`, `reviewStatus`; `O/domain/message-changes.ts` `undoability`; `composition.ts` `findOrdersToReview` | They call the open rule |
| Notice cycle | `O/infrastructure/order-review-repository.ts` `findLinkNoticeArming`; `O/application/settle-notice.ts`; `O/domain/seller-notice.ts`; `O/domain/notice-decision.ts` | Armed only by a link action later than the last notice |
| Notice texts | `O/application/describe-chat-message-notice.ts`, `O/presentation/seller-notice-texts.ts` | Numbers and names are read when describing; no amounts |
| Automatic reply | `R/domain/plan-reply.ts`, `R/domain/reply-content.ts`, `R/infrastructure/reply-content-row.ts`, `R/application/write-reply.ts`, `R/presentation/reply-texts.ts`; `O/domain/reply-state.ts`, `O/application/read-reply-state.ts` | The complete reply says the total and asks to confirm; an order with deducted stock is never short |
| Payments | `orderStateMachine.getPaymentSummary` | Paid, balance and excess are derived; several payments per order already work |
| Document lock | `Order.taxSubmissionLock`, written only by invoicing through `orders.setTaxSubmissionLock` | Set in the transaction that numbers a boleta or factura; cleared on rejection. The nota de venta does not go through that flow |
| Receipt approval | Web `O/presentation/receipt-dialog.tsx`, `payment-decision-form.tsx`; mobile `apps/mobile/src/features/orders/presentation/order-detail-dialogs.tsx` `PaymentEditor` | Opens with the received amount of a payment-reader notice, or with the balance |
| Order JSON | `shared/contracts/orders.ts` `paymentSchema`, `orderAggregateSchema`; `O/presentation/order-json.ts` `toOrderAggregateJson` | Strict; later fields go behind headers such as `x-order-in-store` |
| Settings pattern | Web `apps/core/app/routes/automatic-replies.tsx`; mobile `apps/mobile/src/features/automatic-replies/`; `apps/mobile/src/app/(tabs)/settings/` | Save in doubt, re-read, discard and toast solved; the mobile stack already requires `settings.manage` |

## 4. Gaps this design closes

1. No company value says when an order closes, nor is there a screen or endpoint for it.
2. The open rule is fixed and written three times, with one difference.
3. No rule allows adding but not removing on an open order.
4. Messages, choices and undos do not settle stock.
5. A pending of an order closed by a document would be lost before the document is rejected.
6. The notice cycle ignores confirmations and payments, an automatic reply can absorb it and its text has no amounts.
7. The complete reply does not know what was paid and treats an addition to a deducted order as in stock.
8. The approval of a receipt suggests a balance that includes later additions.

## 5. Use cases

### New (`orders`)

**`getOrderClosing`** — `input`: none. `access`: `{ companyId, userId }`. `deps`: `findOrderClosing: () => Promise<Result<OrderClosing, PersistenceError | InvalidStoredData>>`. Output: `OrderClosing`.

**`changeOrderClosing`** — `input`: `{ closing: OrderClosing }`. `access`: the same. `deps`: `saveOrderClosing: (closing) => Promise<Result<Readonly<{ changed: boolean }>, PersistenceError>>`. Output: `{ closing, changed }`. Saving the stored value again succeeds and changes nothing. It touches no order.

Both live in `O/application/order-closing.ts`. The permission is checked in the route, the web loader and the web action, as in the other settings.

### Modified

| Use case | Change |
| --- | --- |
| `applyChatMessage` | Reads `closing` with the unlocked state, and again inside the transaction after the contact lock. When the existing order met `acceptsOnlyAdditions` before the message and its lines changed, it calls `settleEditStock` after saving the change rows, with `message.uploadedByUserId` as actor. |
| `resolvePending` | Same rule and stock tail, with `access.userId` as actor. |
| `undoMessageChanges` (and `undoResolution`) | Same rule. Under the same condition it settles the stock with `returns` = the deducted units of the lines it deletes; lowered lines are returned by the listener. It answers the order read again at the end of the transaction and its `stockDue`, which today is `null`. |
| `loadChatPendings`, `loadReadingContext`, `legacyShadowReader`, `loadOrderReview`, `confirmOrderReview`, `findOrdersToReview`, `readReplyState` | They read `closing` once and pass it on; a page of orders reads it once. |
| `settleNotice` | Section 9. |
| `describeChatMessageNotice` | Reads the payment standing of the order when the notice needs it. |
| `composeReplyText` | Returns the fixed text without calling the writer when the complete reply carries a payment or its link is not to confirm. |

Order of the message transaction, with what is new in bold:

1. Lock the contact; return if the message already has an outcome.
2. **Read `closing`.**
3. Find and lock the target order with that rule; read the pendings and decide their life.
4. Decide the actions on the locked state and apply them; prices, discounts and free delivery as today.
5. Decide whether the change arms the notice.
6. Save the order, the pendings (**with the held ones**), the message and the change rows.
7. **Settle the stock when the order was committed.** A failed adjustment of an order already deducted rolls everything back with `PERSISTENCE_UNAVAILABLE`, which the message retries.
8. Record the outcome and the turn of the reply.

## 6. Domain and typing

```ts
// O/domain/order-closing.ts
export type OrderClosing = "confirmation_or_payment" | "dispatch";

// O/domain/message-order.ts
export function isOpenForMessageItems(order: OrderAggregate, chatId: ChatId, closing: OrderClosing): boolean;
export function messageOpenIntervals(order: OrderAggregate, chatId: ChatId, closing: OrderClosing): readonly MessageOpenInterval[];
/** Confirmed, with a payment that is not voided, or with its stock deducted. */
export function acceptsOnlyAdditions(order: OrderAggregate): boolean;

// O/domain/payment-standing.ts
export type PaymentStanding =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "to_review" }>
  | Readonly<{ kind: "confirmed"; paid: Money; balance: Money }>;
export function paymentStandingOf(order: OrderAggregate): Result<PaymentStanding, OrderDomainError>;
```

| Type | Why it exists |
| --- | --- |
| `OrderClosing` | The company's choice; no current type names it. |
| `PaymentStanding` | The notice and the reply need the same three cases with the same precedence (a receipt to review wins). `paymentStatus` only tells pending from paid. A rejected payment counts as `none` here. |

**Open rule.** Always: same chat, not cancelled, `completedAt` null and `deliveryStatus` pending. Then:

| `closing` | Also required |
| --- | --- |
| `confirmation_or_payment` | Every payment voided, `checkoutConfirmedAt` null, `stockDeducted` false |
| `dispatch` | `taxSubmissionLock` null |

**Intervals.** Under `dispatch` there is one interval from `createdAt` to the first of `cancelledAt`, `shippedAt` and `deliveredAt`; payments, confirmation and stock do not cut it. The document lock has no stored time and reverts, so it never enters the intervals: it acts through the target.

**Held pendings.** `PendingLifeFacts` gains `closing` and `documentClosedOrderIds: ReadonlySet<OrderId>`: the chat's orders that only their document closes. `PendingLife` gains `held`: attached pendings of those orders. Held pendings are not shown, answered or offered to the reader, and every save of the set keeps them. They end with `order_closed` when their order is sent, delivered or cancelled. When the buyer already has a newer order, the held pending of a reopened one ends as `order_closed` too, like the pendings of any order that is not the most recent. The fact is read only under `dispatch` and when a pending belongs to an order that is not the open target.

Held pendings share the limit of `maxChatPendings` (10) with the live ones, and none disappears without a record:

| Case | Rule |
| --- | --- |
| A message leaves more than 10 | The least recently changed held ones end first, each with the existing outcome `pending_ended` and reason `limit`. Live ones follow today's rule |
| An undo brings some back and passes 10 | The same order; `pendingsEnded` counts them in the log of the undo |
| Undoing a choice whose pending would come back held | Refused with `order_moved_on`, like one that would come back ended |
| Suggested questions of the chat | `findChatQuestionStates` and `findUnrecognizedMessageIds` leave out the held ones, through `documentClosedOrderIds`, so their questions are not open. They open again with the order |

**Additions only.** On an open order that meets `acceptsOnlyAdditions`:

| Request | Result |
| --- | --- |
| New product; more units of a line; a quantity above the current one; completing a pending | Applied, with today's doubts and limits |
| Remove, change variant, price of an existing line, a quantity below the current one | `order_closed` with the order's id; the order does not change |
| The current quantity repeated | Today's no-op |

`applyChatActions` is the authority and covers messages and choices. `CheckSnapshot` gains `additionsOnly: boolean` so that `checkRequests` blocks a removal, variant change or price as it does on a closed order, instead of asking the buyer which line it is. Both run again on the locked state. `ResolvedChatAction` `change_unfound_item` gains an optional `refused: true`, which `applyChatActions` turns into `order_closed` when the order is open.

| Layer | Types and authority |
| --- | --- |
| Domain | `OrderClosing`, rule, additions, standing: pure, without reading the setting |
| Application | Reads the setting once and passes it |
| Infrastructure | SQL fragment of the rule; parses the stored value |
| Presentation | `orderClosingSettingsSchema`; texts |

## 7. Persistence

Migration `add_order_closing`, generated with Prisma:

- Enum `OrderClosing` with `confirmation_or_payment` and `dispatch`.
- `Company.orderClosing OrderClosing NOT NULL DEFAULT 'confirmation_or_payment'`. A constant default does not rewrite the table. `Company` already has row isolation by its own `id`.

There is no data to migrate and no development data to delete. Orders, payments and change rows gain no column.

Reads:

- `O/infrastructure/order-closing-repository.ts`: `findOrderClosing` and `saveOrderClosing`, by `getCompanyId()`. The save updates only when the value differs and says whether it did.
- `O/infrastructure/open-order-sql.ts`: `openForMessagesSql(closing)`, the `Prisma.sql` condition over the alias `o`, used by `findOpenChatOrderCandidate(chatId, closing)` and `findOrderQuestionFacts(orderIds, closing)`.
- `findDocumentClosedOrderIds(orderIds)`: of these orders, the ones not cancelled, not completed, pending of delivery and with a document lock.
- The aggregate read gains, for each `reported` payment, `productsAddedAfterReport: boolean`: the order has an `OrderItemChange` of kind `added`, or `quantity_changed` upwards, created after `reportedAt` and whose verdict is neither `undone` nor `removed`. It covers messages and seller choices, which share the table, and uses the index `(companyId, orderId, createdAt)`. The rows come in one query per page of orders, never one per order.
- `findChangeNoticeFacts(orderId)`: last link action of a person, last link action of anyone, last confirmed review and last message marked with `linkChangeNotice`.

JSON columns, with old rows still valid:

| Column | Change |
| --- | --- |
| `ChatMessageOutcome.outcomes` | `changed_after_link` accepts an optional `afterCommitment: true` |
| `ChatMessageOutcome.noticeDecision` | `outcomes` and `reply` accept an optional `alsoChangedOrderId` |
| `BuyerReply.content` | `complete` gains `payment` and `linkPurpose`, read as `null` and `"confirm"` when missing |

## 8. Contracts between applications

**`shared/contracts/order-closing.ts`** (new), for the request and the response:

```ts
export const orderClosingSettingsSchema = z.strictObject({
  version: z.literal(1),
  closing: z.enum(["confirmation_or_payment", "dispatch"]),
});
```

| Endpoint | Statuses |
| --- | --- |
| `GET /api/order-closing` | 200, 401, 403 without `settings.manage`, 503 |
| `PUT /api/order-closing` | 200 with the stored value, 400, 401, 403, 503 |

Answers carry `Cache-Control: no-store`. The path is outside `/api/orders`, whose second segment is an order id.

**`shared/contracts/orders.ts`**: the data of a `reported` payment accepts `productsAddedAfterReport: z.literal(true).optional()`. `shared/contracts/order-chat-additions.ts` exports `orderChatAdditionsHeader = "x-order-chat-additions"`. Core sends the field only when it is true and the client sends the header. Every response with the full order applies the same rule, so an answer that replaces the order on the client does not lose it.

The review, pendings and undo contracts do not change shape. `openForMessages`, `toReview` and `entry` take the values of the current rule, so an installed app shows them correctly.

## 9. Events and cross-feature integration

**Stock.** `order_edited` and `product_stock_increased` keep their payloads. Messages and choices become publishers of the first; undos, of both. No event or job is created.

**Notice cycle.** `isChangeNoticeArmed(order, facts)` is pure and replaces the query's comparison. It is armed when the latest starting instant is later than the last message marked with `linkChangeNotice`, or there is no marked message:

| Order | Starting instants |
| --- | --- |
| Does not meet `acceptsOnlyAdditions` | Any link action, as today |
| Meets it | Link action of a person, confirmed review, `checkoutConfirmedAt`, and the report and confirmation of each payment |

The order and the facts are read at the moment of deciding, by order id:

- `applyInTransaction` uses the order it has locked, as it was before the message.
- `settleNotice` replaces its dependency `findLinkNoticeArming` with `isChangeNoticeArmed(orderId)`. Composition reads the order aggregate and `findChangeNoticeFacts` inside the transaction of `settleNotice`, with the contact locked, and calls the pure function. It never reuses the state from before the message, so a payment approved while the reply was on its way counts.

On an order that meets it, only a changed line emits `changed_after_link` with `afterCommitment`: a new «Por resolver» alone does not say that the order changed.

**One notice.** `chooseSellerNotice` keeps its precedence. When a problem wins and the outcome has `afterCommitment`, the notice carries `alsoChangedOrderId` instead of `changedAfterLink`.

`settleNotice` applies this when the message has `changed_after_link` with `afterCommitment`:

| Cycle | Decision received | Decision saved |
| --- | --- | --- |
| Already told | Any | Without the change, as today |
| Armed | `none` | The change alone |
| Armed | `outcomes` | With the change's position included |
| Armed | `reply` (short stock, reply not sent and others) | The same, with `alsoChangedOrderId` |

`closesLinkCycle` counts `alsoChangedOrderId` as telling the change. The ending of the change takes the place of `alsoWrote`; when «Pedido #N cambió» itself wins, `alsoWrote` stays as today.

`NoticeNames` gains `standings: ReadonlyMap<OrderId, Readonly<{ standing: PaymentStanding; total: Money }>>`, read only for an `order_changed_after_link` with `afterCommitment`. With `none` the text is today's.

**Automatic reply.** `ReplyOrderState` replaces `stockDeducted` with:

```ts
type ReplyOrderLine = Readonly<{ /* as today */ quantity: number; undeducted: number; stock: number }>;
type ReplyOrderState = Readonly<{ orderId: OrderId; lines: readonly ReplyOrderLine[]; total: Money;
  confirmed: boolean; standing: PaymentStanding }>;
```

`undeducted` is the quantity minus `stockDeductedQuantity`. A product is short when the undeducted units of its variant exceed the stock; the rule needs no exception for a deducted order.

`ReplyContent.complete` gains `payment: { paid, balance } | null`, present only with a `confirmed` standing, and `linkPurpose`:

| Order | `linkPurpose` |
| --- | --- |
| Checkout not confirmed | `confirm` |
| Confirmed, something to pay and no receipt to review | `pay` |
| Confirmed, nothing to pay or a receipt to review | `see` |

The second look before sending already compares the content, so a payment approved meanwhile rewrites the text.

| Failure window | What happens | Effect for the user |
| --- | --- | --- |
| The setting cannot be read | The message fails as retryable and applies nothing | The product appears after the retry, or today's notice of a failed message |
| Stock adjustment fails on a deducted order | The whole message rolls back and is retried | None |
| Deduction fails on an order not deducted but due | The addition stays; the existing recovery deducts it | «Stock pendiente» for a while |
| The process stops after the commit and before the push | The message is redelivered as already processed and its notice is still due | The notice arrives later |
| The order's payment cannot be read when describing the notice | The push is retried by the existing job | The notice arrives later |

## 10. Web and mobile

Web:

| File | Change |
| --- | --- |
| `apps/core/app/routes/order-closing.tsx` (new), `app/routes.ts` | Page `/settings/order-closing`: loader and action with `settings.manage`, `RadioGroup` in `Field`, **Guardar**, `ErrorState`, toast, discard and in-doubt re-read with `GET /api/order-closing` |
| `app/routes/private-layout.tsx`, `app/locales.ts` | Menu entry next to the settings, for `settings.manage`; texts in es and pt |
| `O/presentation/receipt-dialog.tsx`, `payment-decision-form.tsx` | Initial amount and the explaining line |

Mobile:

| File | Change |
| --- | --- |
| `features/order-closing/` (new: `infrastructure/order-closing-api.ts`, `presentation/order-closing-screen.tsx`, `use-order-closing.ts`, `translations.ts`, `composition.ts`) | Same states with `OptionSelector`, `Button`, `ScreenState`, toast and discard confirmation |
| `app/(tabs)/settings/order-closing.tsx` (new), `settings/index.tsx`, `src/i18n.ts` | Route and row, inside the stack that already requires `settings.manage` |
| `features/orders/infrastructure/order-api.ts` | Sends `x-order-chat-additions: 1` |
| `features/orders/presentation/order-detail-dialogs.tsx`, `approval-prefill.ts` | Initial amount and the explaining line |

Initial amount on both, first match: the amount received by the payment reader, capped at the balance; empty when `productsAddedAfterReport`; the balance. An empty amount already disables the confirmation; it shows no error until something is typed.

## 11. Transactions and concurrency

- **Lock order** does not change: contact, order, stock rows by variant. The stock tail runs after the order and its lines are saved.
- **Transaction of messages and choices** becomes `producerTransaction`, like every publisher of a stock event. A wait beyond its limits is `PERSISTENCE_UNAVAILABLE`, which the message retries and the seller's choice answers as unavailable.
- **Same message twice:** the check after the contact lock and the key of the outcome keep it once, stock included, because everything is one transaction.

| Two things at once | Result |
| --- | --- |
| Message and mark as sent | The order lock orders them. If the dispatch goes first, the re-check finds it closed and the message creates a new order. If the message goes first, the dispatch is judged with the new line, balance and stock |
| Message and boleta | If the boleta goes first, the lock closes the order. If the message goes first, the preview no longer matches and the issue answers `ORDER_CHANGED` |
| Message and payment approval | The payment is checked against the balance under the order lock; a balance that grew admits the same amount |
| Message and change of the setting | The message uses the value it read inside its transaction |
| Two messages of the same chat | The contact lock orders them; only the first finds the notice cycle armed |
| Two saves of the setting | The last one wins |

## 12. Code organization

| Place | Content |
| --- | --- |
| `O/domain/` | New `order-closing.ts`, `payment-standing.ts`, `change-notice.ts` (`isChangeNoticeArmed`). Modified `message-order.ts`, `chat-pendings.ts`, `chat-order.ts`, `reader/check-requests.ts`, `message-changes.ts`, `order-review.ts`, `seller-notice.ts`, `notice-decision.ts`, `chat-message-outcome.ts`, `reply-state.ts` |
| `O/application/` | New `order-closing.ts`. Modified the use cases of section 5 |
| `O/infrastructure/` | New `order-closing-repository.ts`, `open-order-sql.ts`. Modified `order-repository.ts`, `open-question-repository.ts`, `order-review-repository.ts` |
| `O/presentation/` | New `order-closing-routes.ts`. Modified `order-json.ts`, `seller-notice-texts.ts`, `receipt-dialog.tsx`, `payment-decision-form.tsx`, `message-undo-routes.ts` |
| `R/` | `plan-reply.ts` (stock and complete content), `reply-content.ts`, `reply-content-row.ts`, `write-reply.ts`, `reply-texts.ts` |
| `apps/core/src/shared/presentation/` | New `format-amount.ts`, moved from `replyAmount` so that notices and replies write money alike; new `reads-chat-additions.ts` |

No feature gains a dependency on another. The names and code are country-agnostic: the document is the existing neutral lock.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `order_closing_changed` (new) | info | `O/composition.ts`, only when it changed | `["companyId","userId","closing"]` |
| `unable_to_read_order_closing`, `unable_to_save_order_closing` (new) | error | `order-closing-repository.ts` | `["companyId","errorCode","err"]` |
| `orders_chat_message_applied` | info | `chat-message-handler.ts` | adds `["closing","additionsOnly"]` |
| `chat_pending_resolved` | info | `O/composition.ts` | adds `["additionsOnly"]` |
| `chat_pending_resolution_undone` | info | `O/composition.ts` | adds `["pendingsEnded"]`, which `order_message_undone` already has |
| `order_stock_deducted`, `order_stock_waiting`, `order_stock_adjusted` | info | Existing listener | unchanged |

Never logged: amounts, product names, message text, phones or names of people.

## 14. Tests

### Unit, core

- `test("an order with a payment, a confirmation or deducted stock is closed under confirmation_or_payment and open under dispatch")`
- `test("sent, delivered and cancelled orders are closed under both rules")`
- `test("a live tax document closes the order only under dispatch")`
- `test("under dispatch the open interval runs from creation to dispatch whatever the payments")`
- `test("voiding the only payment returns the order to full editing, rejecting a receipt does not")`
- `test("a pending of an order closed by its document is held and lives again when the lock is gone")`
- `test("a held pending ends when its order is sent")`
- `test("past the limit the oldest held pending ends with a recorded limit outcome before any live one")`
- `test("undoing a choice is refused when its pending would come back held")`
- `test("a paid order takes a new product and more units of a line")`
- `test("a paid order refuses a removal, a lower quantity, a variant change and a price as order_closed")`
- `test("adding a cap and removing the polo in one message adds the cap and reports the polo")`
- `test("applyChatMessage settles the stock only when the order was already committed")`
- `test("applyChatMessage fails as retryable when the closing rule cannot be read")`
- `test("undo passes the deducted units of the lines it deletes")`
- `test("the first addition after a payment arms the notice without any link taken")`
- `test("a link sent by Yoyos does not arm the notice again on a paid order")`
- `test("settleNotice arms the notice with a payment approved after the message")`
- `test("settleNotice keeps the change when the reply answered everything")`
- `test("settleNotice adds the change to a short stock notice and closes the cycle")`
- `test("the notice says the balance, that nothing is left, or the total with a receipt to review, in es and pt")`
- `test("a notice carries one ending at most")`
- `test("only undeducted units count as short")`
- `test("the complete reply says what was paid and what is left, in es and pt")`
- `test("a receipt to review leaves only the total and the see link")`
- `test("a reply on a confirmed order never calls the writer")`
- `test("a stored reply without payment data reads as one to confirm")`
- `test("a payment request on a paid open order names it as open in the notice")`

### Integration, core

- `test("the SQL rule and the domain rule agree for every order state and both closings")`
- `test("a newer order with a rejected receipt does not hide an older open one")`
- `test("a company without a choice opens a new order after the payment")`
- `test("under dispatch a paid and deducted order grows, keeps its payment and deducts the added unit")`
- `test("an added product without stock leaves the order waiting and the rest deducted")`
- `test("a paid order waiting for stock that grows deducts nothing until the difference is paid")`
- `test("free delivery won by an addition after paying leaves the order paid with its excess")`
- `test("raising a line of a paid order reprices only that line, by its volume price")`
- `test("the questions of a held pending are not open until its order opens again")`
- `test("a deducted order rolls the message back when its stock cannot be adjusted")`
- `test("the same message applied twice adds and deducts once")`
- `test("a message that waits for the dispatch creates a new order")`
- `test("undoing the addition returns its unit and the order is paid again")`
- `test("resolving a pending on a paid order adds it and settles its stock")`
- `test("changing the closing rule applies to the next message of an earlier order")`
- `test("the closing endpoint refuses a seller without settings.manage and another company never sees the value")`
- `test("a reported payment is marked after an addition from a message or a choice, and not after its undo")`
- `test("the mark is sent only to a client with the header")`

### Web and mobile

- `test("the closing page saves the choice, keeps it on a failure and verifies it after a lost answer")`
- `test("leaving with an unsaved choice asks to discard it")`
- `test("the closing screen on mobile loads, saves, fails and verifies")`
- `test("the approval opens empty with its explanation after a chat addition")`
- `test("the approval opens with the received amount even after a chat addition")`
- `test("the approval opens with the balance without additions")`

### E2E, web

- `test("with Al despachar a product asked after paying enters the same order and the balance is charged")`

### Manual

On the Android emulator: the setting, the approval of an older receipt and the notice. With a screen reader: the group of options, the saved notice, the error and the verification.

## 15. Limits and checks during implementation

- An installed app without the update opens the approval with the balance, also after an addition. The new APK goes out before a business chooses «Al despachar».
- Pendings already dropped by a message while the default rule had the order closed do not come back when the rule changes; the ones still stored do.
- An order that nobody marks as sent accepts products without limit, and Yoyos does not know whether a package was already packed. Both are product decisions.
- If the order closes between finding it and locking it, the message does not look for an older open one, as today.
- Check when implementing: that the message transaction fits `producerTransaction` with a contended contact; that the order lists keep a fixed number of queries with the new payment mark; that `appendItems` keeps `stockDeductedQuantity` when it raises a line and the save does not recreate it.
- On merge, update [message-to-order](../message-to-order.md), [orders](../orders.md), [order-review](../order-review.md), [automatic-replies](../automatic-replies.md) and [notifications](../notifications.md).

## 16. Implementation plan

### Order and parallelism

```text
Wave 1:  T1 orders that keep growing (core)
Wave 2:  T2 setting and receipt approval (web, mobile)   |   T3 notices and automatic replies (core)
```

3 tasks. Not fewer: T1 alone reaches some 1,500 lines, and both others need its column, its rule and its change rows. T2 and T3 run in parallel in different areas (screens and contracts; notice and reply texts) and together would exceed 2,500 lines. There is no separate blocker task: extracting the column would add a wave without saving time, since T3 needs the whole of T1.

T2 and T3 both touch `O/composition.ts`, in different functions. Each task leaves green the tests it names.

### T1. An order grows after paying, by the company's closing rule

**Scope:** migration and repository read of `orderClosing`; the rule in domain and SQL with its callers; held pendings; additions only; stock in messages, choices and undos, with their transactions; review and lists with the rule; log fields. The value is changed directly in the database by its tests.

**Out of scope:** endpoint, screens, notice texts and cycle, replies, receipt approval. `readReplyState` only passes the rule.

**Acceptance criteria:**
1. Without a choice, #1023 is paid and a cap is asked for: a new order is created and #1023 does not change.
2. Under `dispatch`, #1023 paid S/ 95.00 and deducted; a cap of S/ 25.00 with stock 4 leaves total S/ 120.00, paid S/ 95.00, balance S/ 25.00 and cap stock 3.
3. The same with cap stock 0: the cap is added, the order waits for stock, cannot be sent and the polo's stock does not change.
4. «quita el polo» on the paid order changes nothing and gives `order_closed`; with «agrégame una gorra» in the same message, the cap is added.
5. Sent, delivered, cancelled or with a live boleta: the next product creates a new order. With the boleta rejected, it enters #1023 and its earlier «Por resolver» is there.
6. **Deshacer** on the cap leaves #1023 at S/ 95.00, paid, and returns the unit.
7. #1031 sent and #1023 paid and not sent: the product enters #1023.
8. A paid order waiting for a polo receives a cap: nothing is deducted until the difference is paid.
9. Free delivery won by the addition leaves S/ 110.00 paid of S/ 103.00, with an excess of S/ 7.00; volume prices reprice only the raised line.

**Tests:** unit from the first to «undo passes the deducted units…»; integration from the first to «changing the closing rule applies…».

**Files:** modifies `apps/core/prisma/schema.prisma`, `O/domain/{message-order,chat-pendings,pending-transitions,chat-order,message-changes,order-review,chat-reading-fixtures}.ts`, `O/domain/reader/check-requests.ts`, `O/application/{apply-chat-message,resolve-pending,pending-choice,undo-message-changes,undo-resolution,load-chat-pendings,load-order-review,confirm-order-review,read-reply-state,find-open-questions,chat-message-handler}.ts`, `O/application/reader/{load-reading-context,build-check-snapshot,legacy-shadow-reader}.ts`, `O/infrastructure/{order-repository,open-question-repository,unrecognized-pending-repository}.ts`, `O/presentation/message-undo-routes.ts`, `O/composition.ts`; creates the migration, `O/domain/order-closing.ts`, `O/infrastructure/{order-closing-repository,open-order-sql}.ts`; pattern to follow: `O/application/confirm-order-review.ts` for the stock tail.

**Review:** own — stock, money, locks and a migration.

**Depends on:** nothing.

### T2. The administrator chooses the rule and the seller approves an older receipt

**Scope:** use cases, endpoint and contract of the setting; its web page and mobile screen with every state; the payment mark in the aggregate, its header and the approval on web and mobile; the web E2E; es and pt texts.

**Out of scope:** changes to the rule, notices and replies.

**Acceptance criteria:**
1. An administrator saves «Al despachar» on web or mobile, sees «Cierre de pedidos guardado.» and the next product of a paid order enters it.
2. Without connection the choice is kept and the failure is told; without an answer the controls wait until the stored value is read.
3. A seller without `settings.manage` sees no entry and receives 403.
4. A receipt of S/ 95.00 to review and a cap added later, by message or by the seller's choice: the approval opens empty, with its line and the button disabled; S/ 95.00 leaves a balance of S/ 25.00.
5. Without later additions, or after undoing them, it opens with the balance. With an amount from the payment reader, with that amount.
6. A client without the header receives today's JSON.
7. The options are a named group, and the saved notice, the error and the verification are announced.

**Tests:** the last three of integration, all of «Web and mobile» and the E2E.

**Files:** modifies `shared/contracts/orders.ts`, `O/infrastructure/order-repository.ts`, `O/infrastructure/order-closing-repository.ts`, `O/presentation/{order-json,api-routes,order-items-routes,order-review-routes,order-delivery-routes,message-undo-routes}.ts`, `O/presentation/{receipt-dialog,payment-decision-form}.tsx`, `O/index.ts`, `O/composition.ts`, `apps/core/app/{routes,locales}.ts`, `apps/core/app/routes/{private-layout,order-detail}.tsx`, the permission suites in `apps/core/src/composition/`, and the mobile files of section 10; creates `shared/contracts/{order-closing,order-chat-additions}.ts`, `O/application/order-closing.ts`, `O/presentation/order-closing-routes.ts`, `apps/core/src/shared/presentation/reads-chat-additions.ts`, `apps/core/app/routes/order-closing.tsx`, `apps/mobile/src/features/order-closing/`; pattern to follow: `apps/core/app/routes/automatic-replies.tsx`, `apps/mobile/src/features/automatic-replies/` and `apps/core/src/shared/presentation/reads-in-store.ts`.

**Review:** own — web and mobile contract, permission and the amount of a payment.

**Depends on:** T1.

**Implementation notes:** query the change rows only for the orders read that have a `reported` payment, and skip the query when there are none. The same aggregate read runs inside transactions that hold the contact and order locks, and most orders have no receipt to review.

### T3. The seller is told and Yoyos answers with what was paid

**Scope:** `PaymentStanding`; the notice cycle; the change notice with its amounts and its ending; `settleNotice`; the reply state, stock, content, fixed texts and link sentence; amount format shared by both.

**Out of scope:** the reader's and writer's prompts, sending replies, the setting.

**Acceptance criteria:**
1. The first cap after paying sends «Pedido #1023 cambió» with «Falta cobrar S/ 25.00.», with no link taken; a second addition before the review sends nothing.
2. With a receipt to review, the notice says «El total ahora es S/ 120.00.»; with nothing left, «No falta cobrar nada.»; confirmed without payment, today's text.
3. «agrégame una gorra y quita el polo» sends «Revisa el chat» ending with «El pedido #1023 también cambió.».
4. With replies on: «Total: S/ 120.00. Ya pagaste S/ 95.00, te falta S/ 25.00. Paga aquí: {enlace}», and the seller gets the notice too.
5. With replies on and cap stock 0: no reply, and the short stock notice ends with the change. With polo stock 0, already deducted, and cap stock 1, the reply goes out.
6. Paid S/ 110.00 of S/ 103.00: «Total: S/ 103.00. Tu pedido ya está pagado. Míralo aquí: {enlace}».
7. On an order neither confirmed nor paid, notices and replies are identical to today's.
8. A payment request on a paid open order names it as open.

**Tests:** unit from «the first addition after a payment arms the notice…» to the last.

**Files:** modifies `O/domain/{seller-notice,notice-decision,chat-message-outcome,reply-state}.ts`, `O/application/{apply-chat-message,settle-notice,describe-chat-message-notice,read-reply-state}.ts`, `O/infrastructure/order-review-repository.ts`, `O/presentation/seller-notice-texts.ts`, `O/composition.ts`, `R/domain/{plan-reply,reply-content}.ts`, `R/infrastructure/reply-content-row.ts`, `R/application/write-reply.ts`, `R/presentation/reply-texts.ts`; creates `O/domain/{payment-standing,change-notice}.ts`, `apps/core/src/shared/presentation/format-amount.ts`; pattern to follow: `O/application/settle-notice.ts` and its test.

**Review:** own — amounts told to the buyer and the seller, and a cycle decided under lock.

**Depends on:** T1.

**Implementation notes:** `findChangeNoticeFacts` is one statement that returns only the latest instant of each kind, through the existing `(companyId, orderId, …)` indexes, never the full lists. It runs with the contact locked, and only when the message has `changed_after_link`.

### Final verification

With the three merged, on web and on the Android emulator: choose «Al despachar», pay #1023, add a cap by message, read the notice, approve the difference, mark as sent and ask for a skirt. Then the approval of a receipt older than an addition, and the way back to «Al confirmar o pagar». The results go in the pull request.

## 17. Questions decided by the review gate

The founder confirms them in the final pull request.

| Question | Answer | Decided by | Reason | Discarded alternative |
| --- | --- | --- | --- | --- |
| C1. Does the fix for a newer order with a rejected receipt also apply under the default option? | Yes, under both options. It is the only change for a business that chooses nothing: in that rare case the product enters the older open order instead of a new one | Design reviewer | [message-to-order](../message-to-order.md#open-order), the domain and `findOrderQuestionFacts` already treat that order as closed; only the SQL of `findOpenChatOrderCandidate` lets it through | Fixing it only under «Al despachar»: it would keep two versions of one rule and a known defect |
| C2. Is the header `x-order-chat-additions` kept? | Yes | Design reviewer | The installed app parses orders with the strict `orderAggregateSchema`, so the new field would invalidate the whole answer; six headers of this kind already exist | Sending the field to every client: it would need every installed app updated at the same time as core |

Routine decisions, accepted by the reviewer without objection:

- The rule is a column of the company, with today's behavior as the default and no switch.
- A price the buyer mentions for a product already in a confirmed or paid order is not noted on it; the seller gets «Revisa el chat».
- Replies that carry the link of a confirmed or paid order use Yoyos's fixed text, not the AI's.
- A link that Yoyos sends does not make the next addition notify again; the seller's review, or taking the link, does.
- When the seller wrote to the buyer while a reply was on its way, «Pedido #N cambió» still goes out on a confirmed or paid order.
- Products «Por resolver» of an order closed by its boleta are kept until the document is accepted and the order is sent, or the document is rejected.
- A newer order with a rejected receipt no longer hides an older open order of the chat, also under the default option.
- Installed apps need the new APK for the approval without a suggested amount; until then they open it with the balance.

## 18. Deferred items with real risk

The founder decides whether they become tasks:

- Orders never marked as sent stay open without limit.
- Nothing signals that a package was already packed when a product is added.
