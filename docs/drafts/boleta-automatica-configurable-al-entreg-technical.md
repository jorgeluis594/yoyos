# Automatic tax document on delivery, and dispatch and delivery read from the chat: technical design

**Status:** design closed, pending implementation; section 17 holds the questions for the review gate. Based on [boleta-automatica-configurable-al-entreg.md](boleta-automatica-configurable-al-entreg.md) («the product» below). Base: branch `boleta-automatica-configurable-al-entreg`, commit `6d74a1a24`, which comes from `main` (`8bcf03477`). «Modo ahorro» is the design in the branch `modo-ahorro-el-vendedor-conversa-y-yoyos`; its tasks are cited as M0 to M7.

## 1. Technical goal

The transaction that delivers an order leaves a **document request** when the setting is on. The one that completes the order makes it due. A job issues the document in one transaction that also closes the request, so a crash never loses it and never repeats it. The reader delivers an order from the buyer's words, and ships it from the text of the seller's voucher photo, through the use cases that already exist.

```text
seller ───────────────┐
buyer's words ─ reader ┼─ deliver / ship / confirm payment ─ OrderDocumentRequest (same transaction)
voucher photo ─ OCR ──┘                                              │ order_document_due, minute job
                                                                      ▼
                              issueDueDocument ─ SaleDocument + TaxSubmission (exist) + SaleDocumentShare
                                      │                                   │ verdict
                                      ▼                                   ▼
                                 TeamNotice ─ push to the team     link for the buyer, PDF through the provider (T6)
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Who owns the request | `orders`. It is a fact of the order («it asks for its document»), written in its transactions. `invoicing` resolves it through capabilities of `orders`, as it does today with `setTaxSubmissionLock`. `orders` never imports `invoicing` |
| Persisted work | A row `OrderDocumentRequest` per order. The event only speeds it up; the minute job recovers it. No outbox and no in-transaction event: a savepoint contains failures, and here a contained failure would lose the document |
| Eligible orders | The row is created only on delivering with the setting on. An order delivered before, or with it off, has no row and can never be issued by itself. No date comparison and no history of the setting |
| Setting | `Company.automaticIssueSince`, null when off, next to `orderClosing`. It is read again inside the issue transaction with a shared lock, so switching off stops whatever has no number |
| Never two | The order lock, the unique `SaleDocument_tax_order_key` and the unique request per order. The request's `id` is the `SaleDocument.id`, which also says that Yoyos issued it: no column in `SaleDocument` |
| Issue | The transaction of `issueSaleDocument` is reused: its `record` step is exported as `recordSaleDocument`. Manual issuing does not change |
| Retries | In the row: one attempt per minute until 10 minutes after the first failure (initial value, adjustable). The handler has no retries of its own |
| Link of the PDF | `SaleDocumentShare.id`, a random UUID of its own. The id of the document is in logs and in URLs, so it cannot be the credential. Served by the app's host at `/documents/:shareId`, because a business may have no store subdomain |
| Document in the app | A new endpoint of `invoicing`. The order's contract is strict and an installed app would reject the whole order if it grew |
| Marks in the order | An optional field of the order's contract, sent only to clients that ask with a header, the pattern of `x-order-chat-additions` |
| Reception | A block appended to the intent stage, as `reply-facts-v1`, only in chats with an order that waits. A second, separate reading runs only when the first one says «received» |
| Voucher | `readImageText`, the OCR of M2: free, in the worker, without AI. Rules of the voucher in the country's folder |
| Notices about the document | `TeamNotice` of M0, sent with the use case that M6 describes, built here |
| Notices about a message | The path that exists: an outcome of the message, claimed once, to the phone that registered it. No new contract |
| Automatic send | One last task on `sendProviderMessage` of M4. No other port. Without it, nothing else changes |
| Initial values, constants in code | 10 min of retries; 7 days around the voucher and between two deliveries; 60 openings of the link per IP and minute |

## 3. Verified current state

| Piece | Location (`apps/core/src/features/` unless said) | State |
| --- | --- | --- |
| Issue | `invoicing/application/issue-sale-document.ts` | One transaction (lock 2,000 ms, statement 3,000 ms): order lock, `canIssue`, digest, buyer, number, `queued`, order lock data. Publishes `tax_submission_queued` after the commit; the minute job recovers it |
| Server issue without a browser | `in-store-sales/application/issue-in-store-voucher.ts` | Preview and issue with a digest. Precedent, not reused: the digest protects what a person saw |
| Buyer from the order | `billingBuyerOf`, `invoicing/presentation/order-sale-document-actions.tsx:33` | In presentation |
| Limit and buyer rules | `invoicing/infrastructure/countries/peru/buyer.ts`, `InvoicingCountryRules` | `buyerRequiredAbove`, `parseTaxBuyer` |
| Verdicts | `invoicing/application/{send-tax-submission,check-tax-submission}.ts` | Each saves the verdict in its own transaction |
| Voided | `infrastructure/countries/peru/factpro/factpro-state.ts` | `taxAuthorityStatus: "voided"` on an issued document. Lookups end once the answer is final, so a document voided after being accepted is never known |
| PDF | `invoicing/application/download-sale-document-file.ts` | Drawn on each request from the stored snapshot, in any state |
| Business active | `FiscalProfileView.connected`; `ready()` in `sale-document-composition.ts`; `INVOICING_ENABLED` | — |
| Delivery and dispatch | `orders/application/fulfill-order.ts`, `update-order-shipping.ts`, `create-complete-order.ts`, `register-immediate-sale.ts` | All write with `saveFulfillment` |
| Completion by payment | `orders/application/{register-payment,confirm-wallet-payment}.ts` | Both write with `saveCompletion`; `void-payment.ts` clears it. No column says that the order was completed before |
| Events | `orders/application/events.ts` | None for shipped, delivered or completed. `order_delivery_changed` is about the delivery data |
| After the commit | `afterTransactionCommit`, `shared/infrastructure/persistance.ts` | Observers run after the real commit |
| In-store sale | `OrderAggregate.inStore` | `registerShiftId` and `cashierId` |
| Factura asked | `Order.billing.documentType = "tax_id"` | The checkout requires number and name with it. Nothing else records the request |
| Reader | `orders/application/apply-chat-message.ts`, `application/reader/run-reading.ts` | An outgoing message ends as `skipped`. The intent stage runs once; only extraction has a second reading. No intent speaks of receiving |
| Append to the intent stage | `orders/infrastructure/reader/stages/intent/reply-facts.v1.ts` | Pattern for the new block |
| Orders of a chat | `readChatOrderTarget`, `findOrderInProgress` | A shipped order is not an open target. No locked search by customer |
| Agency of an order | `DeliverySnapshot`: `courier.id` is the `CompanyCourier` id | The code (`shalom`) is in `Courier.code`, through `CompanyCourier.courierId` |
| Seller photos | `sync-messages.ts` (app), `POST /api/messages` | Outgoing photos are uploaded and registered, and `message_created` is published for them |
| Notices | `notifications/application/send-chat-message-notice.ts`, `orders/domain/seller-notice.ts` | Only about a message; recipient: the session that registered it |
| Order on the web | `apps/core/app/routes/order-detail.tsx`, `orders/presentation/{order-view-saved,saved-delivery-card}.tsx`, `invoicing/presentation/sale-document-card-json.ts` | The card has no origin nor send |
| Order in the app | `apps/mobile/src/features/orders/presentation/order-detail-screen.tsx` | No sale document. The delivery card shows the dispatch date and not the delivery date |
| Settings page | `apps/core/app/routes/invoicing-settings.tsx`; a switch that applies when touched: `app/routes/automatic-replies.tsx` | — |
| Team notices (M0, merged in its branch) | `orders/domain/team-notice.ts`, `automatic-replies/infrastructure/team-notice-repository.ts`, `shared/contracts/seller-notices.ts` | Not in `main` |
| Devices of a team (receiving design, merged in its branch) | `findAttending`, `notifications/infrastructure/push-device-repository.ts` | Not in `main` |
| `readImageText` (M2) | `shared/images/infrastructure/{image-text-reader.ts,image-text-process.mjs}` | Written in M2's worktree, not committed on 31/12/2026 |

## 4. Gaps this design closes

1. Nothing remembers that a delivered order needs its document (5.1).
2. Issuing needs a person who chooses the document and the buyer (5.2, 6).
3. The business cannot switch it on (5.3).
4. No notice exists without a message (5.4, 5.5).
5. The seller does not see in the app the document, nor anywhere why it did not go out (5.6).
6. No link opens the PDF without signing in (5.7).
7. The reader does not understand «ya lo recogí» (5.8), nor a request for a factura (5.9).
8. The seller's photos are not read (5.10).
9. An order does not know who marked it (7).
10. Nothing sends the PDF (5.11).

## 5. Use cases

All run in the context of the company. Persistence failures are `PERSISTENCE_UNAVAILABLE`.

### 5.1 `noteFulfillment` (orders, new)

Called inside the transaction of every path that saves a delivery or a completion. The composition of `orders` gives the use cases a `saveFulfillment` and a `saveCompletion` that call it, so no path can forget it. The use cases do not change.

- **Input:** `{ orderId, deliveredNow, completedNow, attended }`. `attended` is true when a seller acted on a screen (web, app, «Es este pago») and false for the reader and the automatic match. The composition sets it per operation, where `fulfillmentDependenciesFor(operation)` is built.
- **Deps:** `findAutomaticIssueSince()`, `isInStore(orderId)`, `insertDocumentRequest`, `markDocumentRequestDue`, `publishDocumentDue`.

1. Delivered now, setting on and not an in-store sale: insert the request, `due` if the order is also complete, otherwise `waiting`. If it exists, nothing.
2. Completed now by a payment: a `waiting` request becomes `due`, or `skipped` if the setting is off. Any other state stays. An order without a request writes nothing.
3. A `due` one registers `afterTransactionCommit` to publish `order_document_due`. A publication that fails is logged; the minute job finds the row.

`voidPayment` does not touch the request: 5.2 checks the payment again.

### 5.2 `issueDueDocument` (invoicing, new; worker)

- **Input:** `{ companyId, orderId }`. **Deps:** those of `issueSaleDocument` for profile, number and insert; from orders `findOrderForAutomaticIssue`, `lockDocumentRequest`, `settleDocumentRequest`, `lockAutomaticIssueSetting`; `insertShare`, `recordTeamNotice`, `publishTaxSubmissionQueued`, `publishTeamNoticeDue`.
- **Output:** `issued | not_issued { reason } | skipped { reason } | waiting | nothing_due | will_retry`.

1. Outside the transaction, read the country's rules and the fiscal profile. Without country, deployment configuration, profile or connection: `invoicing_unavailable`.
2. One transaction, with the timeouts of issuing: lock the order, then its request. Not `due`: `nothing_due`.
3. The setting, `FOR SHARE`. Off: `skipped`.
4. The order is no longer fully paid: back to `waiting`.
5. The order has a tax document. Rejected: `skipped`, with notice `document_rejected`. Any other state: `skipped`, without notice. A nota de venta does not count.
6. Total zero: `skipped`.
7. `documentFor(order, rules)` (6) gives the document or a reason. A reason: `not_issued` and notice `document_not_issued`, in this transaction.
8. `recordSaleDocument` with the request's `id`, insert the share, and the request becomes `issued`.
9. After the commit: `tax_submission_queued`, or `team_notice_due`.

**A technical failure** of any step rolls everything back. In another short transaction the request keeps `firstFailedAt` (once) and `dueAt = now + 1 min`. If 10 minutes passed since `firstFailedAt`, it becomes `not_issued: failed` with its notice. The time counts from the first failure and not from the delivery: a worker that was off for an hour still issues.

`recordSaleDocument` is today's `record` with `expectedDigest: string | null`. Null means that nobody previewed, and only this use case passes it.

### 5.3 `changeAutomaticIssue` (invoicing, new)

- **Input:** `{ on: boolean }`. **Access:** `SellerAccess`; the route asks `settings.manage`.
- On requires `ready()`, a profile and `connected`; otherwise `AUTOMATIC_ISSUE_UNAVAILABLE` with `profile_incomplete | not_active`. Off is always accepted.
- On writes `now` if it was null; repeating changes nothing. The write goes through `saveAutomaticIssueSince` of `orders`.

### 5.4 Verdict of a document (invoicing, changed)

`sendTaxSubmission` and `checkTaxSubmission` receive `noteVerdict(before, after)`, called inside the transaction that saves the verdict and only when the state changes:

| Change | Effect |
| --- | --- |
| To `rejected`, with the setting on, whoever issued it | Notice `document_rejected` |
| To `issued`, with a share not `attended` nor handed over | Notice `document_to_send`. T6 replaces this row |

`document_to_send` waits for `issued`, not for the issue: a seller is never asked to send a document that is refused seconds later.

### 5.5 `sendTeamNotice`, `openTeamNotice` (notifications, new; worker and route)

As M6 describes them, with the same names and files.

- `sendTeamNotice({ companyId, noticeId })`: claims the row (`sentAt`), describes it once per language and sends it to `findAttending`: administrators and sellers with a session on a phone. It releases the claim only if no phone may have received it, the rule of `sendChatMessageNotice`.
- `openTeamNotice(noticeId)`: where it opens. The notices of this feature open the order.
- The unsent ones older than a minute are published again by `republishDueReplies`, where M6 puts them.

### 5.6 `readOrderTaxDocument` (invoicing, new)

- **Input:** `{ orderId }`. **Access:** `SellerAccess`, permission `sale_documents.issue`.
- **Output:** `OrderTaxDocument` (6): the document if Yoyos issued it, its share with `sendUrl`, why it did not go out, and `preparing` while the request is `due`.
- `sendUrl` is written by the server with `chatSendUrl`, the number of the order's chat or, without one, `buyer.phone`, and the text of the product. It is null without a number, for a rejected document and for a voided one.
- The web reads the same use case in the loader of the order; the app through its route.

`markDocumentHandedOver(orderId)` writes `handedOverAt` once. Both apps call it only after WhatsApp opened, as **Enviar enlace** does.

### 5.7 `openSharedDocument` (invoicing, new; public)

- **Input:** `{ shareId }`, a UUID. No session.
- **Output:** the PDF, or `SHARED_DOCUMENT_NOT_FOUND`, `SHARED_DOCUMENT_WITHDRAWN`, `PDF_RENDER_FAILED`.

1. `sale_document_of_share(shareId)`, a `SECURITY DEFINER` function, gives company and document. Everything else runs inside that company.
2. Rejected or voided: `WITHDRAWN`, with the kind for its text.
3. Draw with the drawer that exists.

### 5.8 Reception (orders, changed)

**Reading.** `findOrdersAwaitingDelivery(chatId)` runs before the stages: orders of the chat with a confirmed payment, not delivered nor cancelled. With none, the message is read exactly as today. With one, the intent stage uses its version plus `reception-v1`:

| Field | Values |
| --- | --- |
| `reception` | `received`, `received_with_problem`, `unsure`, `none` |

- Only `received` starts `confirmReception`, a separate stage with its own instructions and the same last messages. A result other than `received`, or a failure of that stage after its attempt, is `unsure`.
- An invalid block is `unsure` and never fails the reading of the order. It applies also to the caption of a photo.
- The block does not change what the rest of the stage answers, so «ya me llegó, y quiero una gorra» keeps its request.

**Decision.** `decideReception(reading, facts)` (6) runs inside `applyInTransaction`, after the contact lock and **before** the target of the message is chosen: lock the orders that wait and the ones of the chat or the same customer delivered in the last 7 days, in order of `id`; decide; `deliverOrder`; save. After it, the target is read as today. A pickup that was open and has just been delivered is no longer open, so the gorra goes to a new order.

**What is recorded:** outcome `order_delivered { orderId }`, or `delivery_doubt { orderId, reason, told }`. With automatic replies on, a message with either and nothing else to answer closes its turn without a reply.

### 5.9 Request for a factura (orders, changed)

With the setting on, the intent stage also uses `invoice-request-v1`: `invoiceRequested: yes | unsure | no`. `yes`, `unsure` and an invalid block count as asked: a boleta in place of a factura cannot be undone, and a seller who gets the notice can issue it.

It writes `invoiceRequestedAt`, in the transaction of the message, in every order of the chat that is not cancelled nor completed, including the one the message creates. Without any, in the `Chat`; the order the chat creates next takes it and clears it. Nothing is notified: the notice comes when the document does not go out.

### 5.10 `readShipmentVoucher` (orders, new; called by `applyChatMessage`)

Only for an **outgoing** message with a photo. Today's `skipped` stands for everything else, and when `findOrdersAwaitingVoucher(chatId)` finds no order for an agency of a courier with a voucher reader that is not sent.

1. `readImageBytes`, `readImageText`, `voucherOf(text)` (6). Not a voucher: outcome `no_voucher`, no notice.
2. `UNREADABLE_IMAGE` is «not a voucher». A time-out or an unavailable reader is retried by the job. After its retries, the dead letter records `voucher_not_read`, without the notice «No pudimos revisar un mensaje».
3. One transaction: contact lock; lock the buyer's orders that could match, in order of `id` (chat, customer, or document of who collects); `decideShipment(voucher, orders)`; then `shipOrder`, with courier and number of the voucher, or a doubt.
4. Outcome `order_shipped { orderId }`, `shipment_doubt { orderId, reason, told }` or `voucher_nothing`.

`told` is false when `Order.toldDoubts` already has that reason, and then there is no notice: at most one per order and reason.

### 5.11 `sendIssuedDocument` (invoicing, new; T6)

- Starts when a share gets `sendDueAt`, written by `noteVerdict` on `issued`. Event `document_send_due`; the minute job recovers it.

1. Lock the share. Already handed over by the seller, or already started: stop.
2. No chat, or no connection that can send: `not_sent: no_channel`. The buyer's last message is older than 24 hours: `not_sent: window_closed`.
3. Commit `sendStartedAt`. Then `sendProviderMessage` with a new `OutgoingMessage` `{ kind: "document", url, filename, text }`, `url` being the link of 5.7, and `afterLimit: "stop"`.
4. Settle: `sent`, `not_sent` or `in_doubt`. Found started and not settled: `in_doubt`. Never repeated.
5. Not sent or in doubt, and not `attended`: notice `document_to_send`.

A `retryable` refusal is `not_sent: other`: one attempt, and the seller has the button.

## 6. Domain and typing

```ts
// orders
export type DocumentRequestState = "waiting" | "due" | "issued" | "not_issued" | "skipped";
export type DocumentRequest = Readonly<{ id: SaleDocumentId; orderId: OrderId; state: DocumentRequestState; attended: boolean;
  reason: NotIssuedReason | null; firstFailedAt: Date | null }>;
export type ShipmentVoucher = Readonly<{ courierCode: string; number: string; issuedOn: DispatchDate;
  document: string | null; name: string | null; agency: string | null }>;
export type VoucherReading = Readonly<{ kind: "not_voucher" }> | Readonly<{ kind: "incomplete"; courierCode: string }>
  | Readonly<{ kind: "read"; voucher: ShipmentVoucher }>;
export type VoucherReader = (text: string) => VoucherReading;

// invoicing
export type NotIssuedReason = "buyer_document_missing" | "business_data_missing" | "invoicing_unavailable" | "failed";
export type AutomaticDocument = Readonly<{ kind: TaxDocumentKind; buyer: unknown }>;
export type OrderTaxDocument = Readonly<{
  document: Readonly<{ kind: TaxDocumentKind; number: string; status: "queued" | "unconfirmed" | "issued" | "rejected"; voided: boolean }> | null;
  send: Readonly<{ line: SendLine | null; at: Date | null; sendUrl: string | null }> | null;
  notIssued: Readonly<{ kind: TaxDocumentKind; reason: NotIssuedReason }> | null;
  preparing: boolean;
}>;
export type SendLine = "sent" | "window_closed" | "to_send" | "not_sent" | "in_doubt" | "no_phone";
```

`SaleDocumentId` is imported by `orders` as a plain UUID brand of its own, as `TaxSubmissionLock` does today.

| Type or rule | Why it exists |
| --- | --- |
| `DocumentRequest` | No existing piece remembers eligibility and the single evaluation |
| `ShipmentVoucher`, `VoucherReader` | What the decision needs of a voucher, whatever the courier |
| `documentFor({ billing, invoiceRequested, total }, rules)` | Pure; table below |
| `billingBuyerOf` | Moves from presentation to `invoicing/domain/billing-buyer.ts`; the dialog imports it from there |
| `sendLineOf(share, phone)` | Null once handed over. Before T6 it gives only `to_send` and `no_phone` |

**`documentFor`, first that applies:**

| Order | Result |
| --- | --- |
| Billing `tax_id`, accepted by `parseTaxBuyer("business")` | `business` |
| Billing `tax_id` not accepted, or `invoiceRequested` | `business_data_missing` |
| Billing with a personal document | `consumer` with it |
| No billing, total up to `buyerRequiredAbove` | `consumer`, anonymous |
| No billing, above | `buyer_document_missing` |

**`decideReception`, first that applies.** «Waits»: paid in part or whole, not delivered. «Recent»: another order of the chat or customer delivered in the last 7 days, not in store.

| Reading | Orders | Result |
| --- | --- | --- |
| `none` | — | Nothing |
| `received_with_problem`, `unsure` | At least one waits | Doubt |
| `received` | One waits, not sent and not a pickup, and there is a recent one | Nothing, without notice |
| `received` | Several wait, or there is a recent one | Doubt |
| `received` | One waits, sent, or a pickup | Deliver; without stock, doubt `short_stock` |
| `received` | One waits, not sent | Doubt |

A delivery not chosen yet counts as not sent. The doubt names the latest order that waits.

**`decideShipment`.** `candidatesOf(voucher, orders)` keeps the orders not cancelled, for that courier or without delivery, created no later than the voucher's day in `salesTimeZone`, whose document and agency do not contradict it, and that are either not sent, or sent or delivered without a voucher from 7 days before its date.

| Situation | Result |
| --- | --- |
| The number was used, whatever the order | Nothing |
| Number or date not read | Doubt |
| One candidate, already sent | Nothing |
| None or several | Doubt |
| One, and same document; or no document on the voucher, same name (two words) and same agency; nothing contradicts | Ship; without confirmed payment, doubt `unpaid`; without stock, doubt `short_stock` |
| Otherwise | Doubt |

Names and agencies are compared without case or accents. The agency of the voucher is looked up among the courier's agencies: one match compares by id, and several or none count as not read. A doubt names the order of the chat that waits; with several, the latest.

**Country modules.** `voucherReaders` in `orders/infrastructure/countries/peru/voucher-readers.ts`, chosen by the composition with the company's country, each with its courier's `code`. No other code names the courier: its name in texts comes from the catalog.

**Notice kinds.** `TeamNoticeContent` gains `document_not_issued { kind, reason }`, `document_rejected { saleDocumentId }`, `document_to_send { saleDocumentId }`. `sellerNoticeKinds` gains `voucher_unclear`, `shipment_unpaid`, `shipment_short_stock`, `delivery_short_stock`, which open the order, and `delivery_unclear`, which opens the message. They come after the kinds of a problem and before the kinds of the order.

## 7. Persistence

Migrations follow [the migrations skill](../../.agents/skills/database-migrations/SKILL.md). There is no data to move.

| Table | Change |
| --- | --- |
| `TeamNotice` (new, shared with M0) | Exactly the table, indexes, keys and policy of M0. See below |
| `Company` | `automaticIssueSince TIMESTAMPTZ(3)` nullable |
| `OrderDocumentRequest` (new) | `id UUID` primary key; `companyId`, `orderId`, `state VARCHAR(20)`, `reason VARCHAR(40)`, `kind VARCHAR(20)`, `attended BOOLEAN`, `dueAt`, `firstFailedAt`, `settledAt`, `createdAt`. Unique `(companyId, orderId)`. Partial indexes `(companyId, dueAt)` and `(dueAt, companyId)` where `state = 'due'`. `CHECK`: known state; `dueAt` exactly when `due`; `reason` and `kind` exactly when `not_issued` |
| `SaleDocumentShare` (new) | `id UUID` primary key, random; `companyId`, `saleDocumentId` unique, `attended`, `handedOverAt`, `createdAt`. Composite key to `SaleDocument` |
| `Order` | `invoiceRequestedAt`, `shippedMessageId UUID`, `deliveredMessageId UUID`, `voucherCourierId UUID`, `voucherNumber VARCHAR(40)`, `toldDoubts TEXT[] NOT NULL DEFAULT '{}'`. `CHECK`: courier and number together. Unique partial `(companyId, voucherCourierId, voucherNumber)`. Index on `(companyId, document of who collects)`, an expression over `delivery`, for agency orders |
| `Chat` | `invoiceRequestedAt` nullable |
| `SaleDocumentShare`, in T6 | `sendDueAt`, `sendStartedAt`, `sendState VARCHAR(20)`, `sendReason VARCHAR(40)`, `sentAt`, `externalMessageId`, with their `CHECK` |

- The message ids of `Order` have no foreign key: they only say who marked it, and account deletion removes messages before orders.
- New tables have `companyId` with its default, forced isolation, and enter `companyTables` before `SaleDocument` and `Order`.
- Functions `SECURITY DEFINER`, execute only for the app role: `orders_companies_with_due_documents(check_time)`, which returns company ids, and `sale_document_of_share(share_id)`, which returns company and document of one id.
- Indexes on `Order` go `CONCURRENTLY`, each in its file.
- Zod parses every row. An unknown state is `INVALID_STORED_DATA`.

### The shared table

M0's migration `20261231182143_add_order_taking` creates `TeamNotice` together with two tables of its own. Two branches cannot both create it. The table goes to **one file with the same name and content in both branches**, `20261231182142_add_team_notice/migration.sql`: the table, its indexes, keys and policy, and `automatic_replies_companies_with_due_turns` returning companies with due turns or unsent notices.

| Step | Who |
| --- | --- |
| T0 creates the file with the statements of M0, unchanged | This branch |
| Modo ahorro adds the identical file and removes those statements from `20261231182143`, which keeps its own version of the function, with takings. Its migrations are not in `main` nor deployed; its development databases are recreated | Modo ahorro, asked by the coordinator |
| Whichever lands second finds the same file, with the same checksum, already applied | Nobody |

**If Modo ahorro does not split it:** if it lands first, this branch deletes its file; if this one lands first, Modo ahorro removes the statements when it merges `main`. In both cases, before the second pull request is merged, `prisma migrate deploy` runs on an empty database and on one with only `main`.

## 8. Contracts between applications

| Contract | Content |
| --- | --- |
| `shared/contracts/order-tax-document.ts` (new), `GET /api/orders/:id/tax-document` | `{ version: 1, document, send, notIssued, preparing }`, the shape of `OrderTaxDocument`. `sale_documents.issue`; 404 for an order of another business, 503. In a country without invoicing it answers all null |
| `POST /api/orders/:id/tax-document/handed-over` | 204, idempotent; 404 without a share |
| `shared/contracts/order-marks.ts` (new) | Optional `marks: { shipped: { by: "voucher", courier } \| null, delivered: { by: "buyer_message" } \| null }` in `orderAggregateSchema`, sent only with the header `x-order-marks`. `toOrderAggregateJson` adds the new domain fields to its list of removed ones |
| `shared/contracts/seller-notices.ts` | `teamNoticeDataSchema` and `teamNoticeTargetResponseSchema`, copied from M0. `GET /api/team-notices/:id/target`, `chats.attend` |
| `GET /documents/:shareId` (public) | The PDF, `inline`; `404` or `410` with a page with the text of the product; `429`. `no-store`, `no-referrer`, `noindex` |

The web's own contracts change in place: `settingsActionRequestSchema` gains `{ intent: "automatic_issue", on }`, the answer of the page gains `automaticIssue: { on, availability }`, and the card of the order gains the fields of `OrderTaxDocument`. No version of an installed app reads them.

## 9. Events and cross-feature integration

| Event | Payload | Published by | Handler |
| --- | --- | --- | --- |
| `order_document_due` | `{ companyId, orderId }` | 5.1 after the commit; minute job | `issue-due-document` in invoicing: no retries, concurrency 4, expires at 30 s |
| `team_notice_due` | `{ companyId, noticeId }` | After the commit that wrote the row; minute job | `send-team-notice`, with the policy of `send-chat-message-notice` |
| `document_send_due` (T6) | `{ companyId, saleDocumentId }` | 5.4 after the commit; minute job | `send-issued-document`: no retries, expires at 60 s |

Scheduled job `recover-due-documents`, every minute, with `dueRepliesPolicy`: lists companies with the function and publishes their due rows, at most 50 per company, oldest first. It is registered also with `INVOICING_ENABLED` off, so that a request ends with its reason.

| Failure window | What happens | Effect |
| --- | --- | --- |
| Delivered, process dead before publishing | The row was committed with the delivery | Issued up to a minute later |
| Dead during the issue transaction | Nothing was saved | Tried again |
| Dead after its commit | Document, request and share are saved; `check-tax-submissions` sends it | None |
| The event arrives twice | The request is no longer `due` | None |
| Notice saved, publication lost | The minute job | Up to a minute later |
| Dead between `sendStartedAt` and the answer (T6) | `in_doubt` | The line asks to look at the chat |

## 10. Mobile

| File in `apps/mobile/src/` | Change |
| --- | --- |
| `features/orders/infrastructure/order-tax-document-api.ts` (new) | Reads the document and marks it as handed over |
| `features/orders/presentation/order-detail-tax-document.tsx` (new) | The block and the line under `OrderLinkActions`. Asked only for a delivered order and with `sale_documents.issue`; again every 5 s while `preparing`, at most 1 minute, and on focus. A failure to read shows nothing and never hides the order |
| `features/orders/presentation/order-detail-screen.tsx` | Places it |
| `features/orders/presentation/order-detail-delivery-card.tsx`, `infrastructure/order-api.ts` | The marks, and the delivered line, which the card does not have. Header `x-order-marks` |
| `features/notifications/{application/open-notice,infrastructure/seller-notice-api,domain/notice-destination}.ts`, `composition/{notice-opener.tsx,notifications.ts}` | Reads the push of a team notice, asks its target and opens the order. Any other target opens Inicio until M6 |

Existing components of `components/ui/`; texts in `es` and `pt-BR`. No SQLite migration and no native change. A new APK is needed to see them; an installed one ignores the new push.

## 11. Transactions and concurrency

1. Lock order, always: contact, orders by `id`, request, setting, series. Payments and deliveries take order and request; issuing takes order, request, setting and series. No path takes a contact after an order.
2. The reader is the only one that locks several orders, and sorts them.
3. No lock is held while the AI, the OCR, the provider or the push is called.

| Two at once | Result |
| --- | --- |
| Last payment and delivery | The order lock orders them. The second sees the first and makes the request due, once |
| «Entregado» twice | The second is `INVALID_TRANSITION`, as today |
| Manual and automatic issue | The order lock. If the manual one is first, the request is skipped; otherwise the dialog says «Este pedido ya tiene una boleta o factura.» |
| Two jobs for one order | The second finds the request settled |
| Switching off during the issue | The shared lock: the switch waits for the issue, or the issue sees it off |
| A payment voided before the issue | Back to `waiting`; the next full payment makes it due |
| A payment voided after it | The document stays and the request is `issued`: paying again issues nothing |
| The seller marks «Enviado» while the voucher is read | The decision runs with the order locked: the order is already sent |
| The same voucher in two chats | The unique index; the second answers «nothing» |

## 12. Code organization

- **orders:** `domain/{document-request,reception,shipment-voucher}.ts`; `application/{note-fulfillment,read-shipment-voucher}.ts`; `infrastructure/{document-request-repository,automatic-issue-setting-repository,buyer-orders-repository}.ts`; `infrastructure/reader/stages/intent/{reception.v1,invoice-request.v1}.ts`, `infrastructure/reader/stages/reception/`; `infrastructure/countries/peru/{voucher-readers,shalom-voucher}.ts`; `presentation/team-notice-texts.ts`.
- **invoicing:** `domain/{automatic-document,billing-buyer,document-share}.ts`; `application/{issue-due-document,change-automatic-issue,note-verdict,read-order-tax-document,open-shared-document}.ts`; `infrastructure/document-share-repository.ts`; `presentation/{automatic-issue-card,order-document-line}.tsx`, `presentation/order-tax-document-routes.ts`; T6: `application/send-issued-document.ts`.
- **notifications:** `application/{send-team-notice,open-team-notice}.ts`.
- **app of core:** `app/routes/shared-document.ts`.

### What is shared with Modo ahorro

Finished files are brought with `git checkout modo-ahorro-el-vendedor-conversa-y-yoyos -- <path>`, so that both branches hold the same content. A file that already exists in `main` receives only the lines named here.

| Piece | Files | Task here | If it is not finished |
| --- | --- | --- | --- |
| Store of team notices (M0, finished) | `orders/domain/team-notice.ts` and `automatic-replies/infrastructure/team-notice-repository.ts`, whole; the line of `orders/reply-facts-composition.ts`; the `TeamNotice` model and relations; the two team schemas of `shared/contracts/seller-notices.ts` | T0 | Finished |
| Phones of the team (receiving design, finished) | `notifications/infrastructure/push-device-repository.ts`, whole: it only adds `findAttending` | T2 | Finished |
| Sending the notice (M6, not started) | `notifications/application/{send-team-notice,open-team-notice}.ts`, `orders/presentation/team-notice-texts.ts`, the unsent ones in `republishDueReplies` | T2 writes them | This task builds them. M6 then adds its texts and its two targets in the app |
| Text of a photo (M2, in progress) | `shared/images/infrastructure/{image-text-reader.ts,image-text-process.mjs}`, whole, with their tests; the export of `shared/images/index.ts`; three dependencies in `package.json`, the line of `pnpm-workspace.yaml`; the lockfile is generated again | T5 | T5 is in the last waves. If M2 is not merged in its branch by then, the coordinator is asked; T5 writes nothing of its own |
| Sending through the provider (M4) | `sendProviderMessage`, `OutgoingMessage` | T6 | T6 waits, or leaves this pull request |

- The kinds of Modo ahorro in `team-notice.ts` arrive unused: 35 lines without effect, in exchange for one file. The new kinds go at the end of the union and of the schema.
- When the second branch merges, both sides may have added lines to those two files: both are kept.
- M3 replaces the early exit of an outgoing message by `onSellerMessage`. The voucher goes before it and only for photos, so both stay.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `document_request_noted` | info | 5.1, after the commit | `["companyId","orderId","state","attended"]` |
| `document_due_not_published` | warn | 5.1 | `["companyId","orderId","errorCode"]` |
| `sale_document_issued` (existing) | info | 5.2 | adds `automatic` |
| `automatic_issue_settled` | info | 5.2 | `["companyId","orderId","saleDocumentId","outcome","reason","durationMs"]` |
| `automatic_issue_failed` | warn; error when it gives up | 5.2 | `["companyId","orderId","stage","errorCode","firstFailedAt","gaveUp"]` |
| `automatic_issue_changed` | info | 5.3 | `["companyId","userId","on"]` |
| `due_documents_run` | info | minute job | `["companies","published","failedCompanies","durationMs"]` |
| `team_notice_sent` | info | 5.5 | `["companyId","noticeId","kind","devices","durationMs"]` |
| `shared_document_opened` | info | 5.7 | `["companyId","saleDocumentId","result","durationMs"]` |
| `chat_reception_decided` | info | 5.8 | `["companyId","chatId","messageId","orderId","reading","confirmed","result","reason"]` |
| `chat_voucher_decided` | info | 5.10 | `["companyId","chatId","messageId","orderId","result","reason","candidates","hasDocument","ocrMs"]` |
| `issued_document_sent` | info | 5.11 | `["companyId","saleDocumentId","outcome","reason","durationMs"]` |

Never logged: names, documents, phones, amounts, the buyer's words, the text or number of a voucher, the `shareId` nor its URL. The access log writes the route template, and New Relic already hides UUIDs in paths. The trace of a message keeps `reception` and `invoiceRequested` as values, without quotes. The text read from a photo is not stored.

## 14. Tests

No test calls the invoicing provider, SUNAT, Meta or paid AI: they use the fakes that exist.

**Unit (core)**

- `documentFor gives the document or the reason of each row of its table` (table)
- `S/ 700.00 without buyer data is anonymous and S/ 700.10 is not issued`
- `a request for a factura without its data never becomes a boleta`
- `a request is due when the order is delivered and paid, whichever comes last`
- `an in-store sale leaves no request`
- `decideReception follows each row of its table` (table)
- `two readings that disagree mark nothing`
- `an invalid reception block is doubtful and keeps the order part of the reading`
- `decideShipment follows each row of its table` (table)
- `an order marked by hand up to 7 days before the voucher keeps it from marking another`
- `an order created the day after the voucher is not its owner`
- `a voucher without document needs two words of the name and the same agency`
- `a product photo and a payment capture are not vouchers`
- `the send line disappears once handed over`

**Integration (core)**

- `with the setting off a delivered and paid order leaves no request, notice or document`
- `every path that delivers or completes an order leaves its request` (table: web, app, shipping edit, new sale, immediate sale, payment, automatic match, reader)
- `an order delivered before switching on and paid later issues nothing`
- `delivery and last payment at the same time issue one document with one number`
- `manual and automatic issue at the same time leave one document`
- `a crash after the delivery is recovered by the minute job`
- `issuing that keeps failing ends after ten minutes with its reason and one notice`
- `a worker that was off for an hour still issues`
- `switching off before the number issues nothing`
- `a payment voided before the issue waits for the next one`
- `an order with a rejected document gets a notice and no other document`
- `an issued manual document gets neither notice nor share`
- `without complete fiscal data the setting cannot be switched on and can be switched off`
- `a rejection notifies once, and only with the setting on`
- `a document issued by an automatic payment asks the seller to send it and one delivered on a screen does not`
- `a team notice reaches administrators and sellers and not the warehouse keeper`
- `a team notice of another business answers 404`
- `the shared link opens the PDF without a session and answers 410 once rejected or voided`
- `an id of a document does not open the shared link`
- `opening WhatsApp removes the line for every user`
- `with company A's context, requests, shares and notices of B are not visible`
- `deleting a business deletes its requests, shares and notices`
- `«ya lo recogí, gracias» delivers a sent order with both closing settings and issues its document`
- `«ya me llegó, y quiero una gorra» delivers the order and opens a new one`
- `a pickup without stock is not delivered and the notice names the product`
- `the same doubt about an order notifies once`
- `a chat without an order that waits calls the same stages with the same versions as before`
- `a factura asked before the order exists stays with the order the chat creates`
- `the seller's voucher ships its order and the buyer's does nothing`
- `the same voucher ships one order`
- `a voucher photo that cannot be read ends without a notice`
- `an installed app gets the order without the marks`
- `no log carries the buyer's data, the voucher's text or the link`
- T6: `the PDF is sent once when the document is issued`, `30 hours after the buyer's last message nothing is sent`, `a send without an answer stays in doubt and is not repeated`

**Web and mobile**

- `the switch returns to the saved value when it was not saved` (web)
- `each reason shows its line and its action` (web, mobile)
- `an order whose document cannot be read is shown without it` (mobile)
- `the block and the button appear only for a document Yoyos issued` (mobile)
- `a team notice opens its order` (mobile)

**E2E (web):** `a paid order marked as delivered shows its boleta`.

**Evaluations with real AI:** about 60 cases of receptions, doubts, second messages and requests for a factura, near US$ 0.30, only with the founder's yes. The simulated suite runs always. The voucher uses no AI: its running cost is zero.

**By hand:** section 16, final verification.

## 15. Limits and checks during implementation

**Left out**

- A document voided in the provider's panel after SUNAT accepted it stays «Emitida», because lookups end with the acceptance. Its link would keep giving the PDF. Question 1 proposes how to close it.
- A failure of the AI in the reception is a doubt, not a wait: the notice asks the seller to look.
- A request for a factura kept in a chat stays until its next order, however long it takes. At worst the document of that order waits for the seller.
- A voucher that is not recognized gives no notice, as the product decides.

**Checks when implementing**

- `migrate deploy` with the shared file before and after the rest of Modo ahorro's, on an empty database.
- The plan of the search of orders by document with the new index, on 50,000 orders.
- The new columns and `CHECK` of `Order` with the lock limits of the migrations skill.
- That the decision of a message, taken again with its target locked, follows an order delivered in the same transaction.
- `saveChatOrder` is the only place where the chat creates an order, so that `invoiceRequestedAt` passes in one place.
- The memory of the worker with the OCR process, about 170 MB while it is used, against the server.
- Rules of the voucher only with real photos. No fixture with a customer's data enters Git: the founder's photos stay outside, and the tests use their text with names and documents changed.

**Permanent documents to update:** `electronic-invoicing.md` (scope, notices of a rejection), `message-to-order.md`, `message-reader.md`, `orders.md`, `order-view.md`, `delivery.md`, `notifications.md`, `event-bus.md`, `images.md`, `access.md`.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1   T0 store of team notices
Wave 2   T1 automatic issue                  │ T2 notices to the team
Wave 3   T3 document in the order and link   │ T4 delivery from the buyer's words
Wave 4   T5 dispatch from the voucher
Wave 5   T6 automatic send of the PDF        (after M4; may leave this pull request)
```

7 tasks, at most 2 at once. Not fewer:

- T0 frees T1 and T2, which run together, and is the piece that must be equal in both branches.
- T1 (orders and invoicing) and T2 (notifications and app) are different areas; together they pass 1,500 lines.
- T3 (screens and public link) and T4 (reader) are different areas and run together.
- T5 follows T4 because it uses its columns, outcomes and doubts. Together they pass 1,500 lines, and T5 waits for photos.
- T6 waits for another branch and must be droppable.

Issuing and its notices are complete after wave 2. Heavy commands run with `flock /tmp/yoyos-heavy.lock`. Every task has its strings in the es and pt catalogs and uses the existing components; a text written in code is a blocker.

Shared files of two tasks of a wave, with additions only: `composition/event-handlers.ts` and `docs/` (T1 and T2); `orders/presentation/order-json.ts` and the app's order screen (T3 the block, T4 the marks).

### T0. Store of team notices

**Scope:** the migration `20261231182142_add_team_notice` (7); the pieces of M0 of section 12; the three new kinds; `companyTables`; the event `team_notice_due` with its parser.
**Out of scope:** sending (T2); deciding (T1).
**Acceptance criteria:**
1. The same `dedupeKey` twice leaves one row and answers null the second time.
2. With A's context, B's notices are not visible; deleting B deletes them.
3. The migrations of this branch apply on an empty database, and so do they with the ones of Modo ahorro once those are split.
**Tests:** isolation and deletion, for notices.
**Files:** modifies `apps/core/prisma/schema.prisma`, `account-deletion/infrastructure/company-tables.ts`, `orders/reply-facts-composition.ts`, `orders/application/events.ts`, `shared/contracts/seller-notices.ts`; brings `orders/domain/team-notice.ts`, `automatic-replies/infrastructure/team-notice-repository.ts`; creates the migration. Pattern: M0's `20261231182143_add_order_taking`.
**Review:** own — isolation, migration shared with another branch.
**Depends on:** nothing. The coordinator asks Modo ahorro for the split of section 7 when T0 is merged.

### T1. Automatic issue

**Scope:** 5.1 to 5.4 without T6's row; `documentFor`; migrations of `Company`, `OrderDocumentRequest`, `SaleDocumentShare` and both `invoiceRequestedAt`; the minute job; the card «Emisión automática».
**Out of scope:** pushing the notices (T2); showing the document in the order (T3); who writes `invoiceRequestedAt` (T4).
**Acceptance criteria:**
1. Setting off, Pedido #1042 paid and delivered: no request, document or notice.
2. Setting on, S/ 43.00 with DNI, delivered from the app: one boleta with that DNI, share `attended`.
3. Without billing: S/ 700.00 goes to «Clientes Varios»; S/ 700.10 ends `buyer_document_missing` with one notice; with DNI it goes out.
4. S/ 20.00 of S/ 43.00 paid: `waiting`. S/ 23.00 confirmed by the automatic match: one boleta, not `attended`.
5. RUC and razón social: factura. `invoiceRequestedAt` without RUC: `business_data_missing`, and no boleta.
6. Delivered yesterday with the setting off, paid today with it on: nothing.
7. Payment and delivery at once, the event repeated, and a manual issue at once: one document and one number.
8. The process dies after the delivery: the minute job issues it.
9. Issuing fails for 10 minutes: the order is still «Completado», the request ends `failed`, one notice.
10. A rejected document when delivering: one notice, no other document. A rejection by a later lookup: one notice.
11. An in-store sale with «Sin comprobante»: nothing. A nota de venta does not stop the boleta.
12. Without fiscal data the switch is off, disabled, and says why. A lost answer blocks it until it is read.
**Tests:** the unit titles of document and request; the integration titles from `with the setting off…` to `a document issued by an automatic payment…`; the switch on the web; isolation and deletion of its tables.
**Files:** modifies `orders/composition.ts`, `orders/application/events.ts`, `invoicing/application/{issue-sale-document,send-tax-submission,check-tax-submission}.ts`, `invoicing/{sale-document-composition,tax-submission-composition,composition}.ts`, `invoicing/presentation/{order-sale-document-actions.tsx,schemas.ts,invoicing-texts.ts}`, `app/routes/invoicing-settings.tsx`, `composition/{event-handlers,scheduled-jobs}.ts`, `company-tables.ts`; creates the files of section 12 for 5.1 to 5.4 and the card. Pattern: `invoicing/application/issue-sale-document.ts`, `automatic-replies/application/republish-due-replies.ts`, `app/routes/automatic-replies.tsx`.
**Review:** own — money, concurrency, isolation, jobs.
**Depends on:** T0.

**Implementation notes:** every order creation updates the `Company` row (`allocateOrderNumber`) and holds it until its commit, so `FOR SHARE` on that row makes issuing and new orders of the business wait for each other. Step 3 of 5.2 reads the setting without a lock; the `FOR SHARE` check runs once more just before `takeNextNumber`, so the lock covers only the last statements.

### T2. Notices to the team

**Scope:** 5.5; texts of the document's notices in es and pt; the target route; opening them in the app; the unsent ones in `republishDueReplies`.
**Out of scope:** when a notice is due (T1); the kinds and targets of Modo ahorro (M6), whose kinds answer an error if one arrives.
**Acceptance criteria:**
1. Each reason gives the title and body of the product, in the language of the phone, without the buyer's data.
2. An administrator and a seller receive it once per phone, also without WhatsApp linked; a warehouse keeper does not. A repeated event sends no other.
3. Touching it opens Pedido #1042. With another business in the session, Inicio.
4. A notice whose publication was lost arrives within two minutes.
5. The provider of pushes fails and returns: one push.
**Tests:** the titles of team notices; the mobile one.
**Files:** modifies `notifications/composition.ts`, `composition/event-handlers.ts`, `automatic-replies/application/republish-due-replies.ts` and its repository, `app.ts`, the app files of notices of section 10; brings `push-device-repository.ts`; creates `notifications/application/{send-team-notice,open-team-notice}.ts`, `orders/presentation/{team-notice-texts,team-notice-routes}.ts`. Pattern: `notifications/application/send-chat-message-notice.ts` of the branch of Modo ahorro, which already sends to several phones.
**Review:** own — who receives a notice, contract between core and app.
**Depends on:** T0.

### T3. The document in the order, and its link

**Scope:** 5.6 and 5.7; the lines and **Enviar boleta** on web and app; the public page and its texts; the E2E.
**Out of scope:** the marks of «Entrega» (T4); sending by itself (T6).
**Acceptance criteria:**
1. Boleta B001-124 issued by Yoyos: number, state, «Envíale la boleta a tu cliente.» and the button, on web and app. One issued by hand: the order as today.
2. The button opens the chat of the order with the text and the link. The line does not return on reloading, nor for another seller. If WhatsApp does not open, nothing is recorded.
3. The link opens the PDF without a session. With the id of the document instead, 404. Rejected or voided: 410 with «Esta boleta ya no es válida. Escríbele a la tienda.», and no button.
4. S/ 700.10 without document: its line, with **Emitir comprobante** on the web and «Emítela en la web.» in the app. After issuing by hand, the line goes away.
5. An order without chat uses «Celular»; without any number, «El pedido no tiene el celular del cliente.» and no button.
6. Delivered in the app: the block appears without leaving the screen. If it cannot be read, the order is shown as today.
7. A warehouse keeper gets 403.
**Tests:** the titles of the shared link, handing over and send line; the web and mobile ones of lines and block; the E2E.
**Files:** modifies `app/routes/order-detail.tsx`, `app/routes.ts`, `invoicing/presentation/{sale-document-card-json.ts,order-sale-document-actions.tsx,invoicing-texts.ts}`, `invoicing/sale-document-composition.ts`, `app.ts`, the app's order screen; creates the files of section 12 for 5.6 and 5.7, `shared/contracts/order-tax-document.ts`, `app/routes/shared-document.ts`, the app files of section 10, `tests/e2e/automatic-document.spec.ts`. Pattern: `app/routes/order-sale-documents-file.ts`, `orders/presentation/chat-send-link.ts`, `catalog/presentation/rate-limit.ts`.
**Review:** own — public access to a document, isolation, contract between web and mobile.
**Depends on:** T1. The migration of `sale_document_of_share` is in T1.

### T4. Delivery from the buyer's words

**Scope:** 5.8 and 5.9; the columns of `Order` for marks and doubts; the new notices about a message; the marks of «Entrega» on web and app with their contract; the simulated evaluation cases.
**Out of scope:** the photo (T5); running the paid evaluation.
**Acceptance criteria:**
1. Product criteria 17 to 21.
2. «Sí» after the seller's «¿ya lo recogiste?» delivers. The second reading says otherwise: doubt and notice.
3. A chat without an order that waits: the same stages, versions and calls as before.
4. The same doubt in two messages about Pedido #1042: one notice.
5. «¿me das factura?» with an open order marks it; before any order, the one the chat creates next has it; with the setting off nothing is asked or written.
6. The order says «Entregado el 14 dic, 10:05 a. m. · por un mensaje del cliente» on web and app. An installed app reads the order as before.
7. With «Respuestas automáticas» on, «ya lo recogí, gracias» gets no reply.
**Tests:** the unit titles of reception; the integration titles from `«ya lo recogí, gracias»…` to `a factura asked before…`; the installed app.
**Files:** modifies `orders/application/{apply-chat-message,chat-source-message}.ts`, `orders/application/reader/{stages,run-reading,load-reading-context,build-message-trace}.ts`, `orders/domain/{chat-message-outcome,seller-notice,reader/readings,reader/trace}.ts`, `orders/infrastructure/reader/stages/intent/versions.ts`, `orders/infrastructure/reader/runtime/stage-config-env.ts`, `orders/presentation/{seller-notice-texts,order-json,saved-delivery-card,order-saved-texts}`, `orders/composition.ts`, `automatic-replies/domain/plan-reply.ts`, `shared/contracts/orders.ts`, the app's delivery card, `apps/core/evals/cases/`; creates the reader files and `buyer-orders-repository.ts` of section 12, `shared/contracts/order-marks.ts`. Pattern: `reply-facts.v1.ts`, `shared/contracts/order-chat-additions.ts`.
**Review:** own — stock and payments through an irreversible mark, concurrency, contract between web and mobile.
**Depends on:** T1 (setting and `invoiceRequestedAt`).

### T5. Dispatch from the voucher

**Scope:** 5.10; columns and indexes of the voucher; `readImageText` brought from M2; the reader of the courier's voucher; its mark in «Entrega».
**Out of scope:** other couriers; PDF; photos of the buyer.
**Before the real photos** everything but `shalom-voucher.ts` is built and tested, with a voucher reader of the tests. The country's list of readers stays empty, so no photo is read. **After them**, the reader and its cases are added; if the document is not printed, the name with the agency decides, and if neither can be read, the list stays empty and the part is left out.
**Acceptance criteria:**
1. Product criteria 12 to 16.
2. The voucher of #1042, marked by hand yesterday, does not mark #1050, and the seller is notified; if #1050 was created today, nothing happens; if #1042 was sent a month ago, #1050 is marked.
3. A chat without an order for that courier: the photo is not downloaded.
4. An image that ends the OCR process: the worker goes on, the buyer's next message is read, and the seller gets no notice.
5. With the text of about 10 real vouchers, number, date, and document or name with agency are read; with 20 product photos and payment captures, none is a voucher.
**Tests:** the unit titles of the voucher; the integration titles from `the seller's voucher…` to `a voucher photo…`.
**Files:** modifies `orders/application/{apply-chat-message,chat-message-handler}.ts`, `orders/composition.ts`, `orders/domain/{chat-message-outcome,seller-notice}.ts`, `orders/presentation/seller-notice-texts.ts`, `shared/images/index.ts`, `package.json`, lockfile, `pnpm-workspace.yaml`; brings the two files of M2; creates the voucher files of section 12. Pattern: `courier-upload-files/infrastructure/countries/peru/formats.ts`, `application/fulfill-order.ts`.
**Review:** own — stock through an irreversible mark, concurrency, new dependency.
**Depends on:** T4; M2 merged in its branch; the founder's photos for its last part.

### T6. Automatic send of the PDF

**Scope:** 5.11; the columns of the send; the kind `document` in `OutgoingMessage` and in the provider's adapter; the other lines of the send.
**Out of scope:** another port, templates, repeating a send.
**Acceptance criteria:**
1. Product criteria 22, 23 and 25.
2. The seller handed it over before «Emitida»: Yoyos sends nothing.
3. No answer in time: «No sabemos si le llegó. Revisa el chat.», not repeated, counted once.
4. The month's limit was reached: «No pudimos enviársela.» and, if nobody was acting, the notice.
5. Without this task, tasks T0 to T5 pass their checks without a change.
**Tests:** the T6 titles, with the fake server of M4.
**Files:** modifies `invoicing/application/note-verdict.ts`, `invoicing/domain/document-share.ts`, `messaging-connection/domain/outgoing-message.ts`, `messaging-connection/infrastructure/meta/send-message.ts`, `composition/{event-handlers,scheduled-jobs}.ts`; creates `invoicing/application/send-issued-document.ts` and its migration. Pattern: M4's `send-provider-message.ts`.
**Review:** own — external integration, idempotency.
**Depends on:** T3; **M4 in `main`**. If it is not there when T5 ends, T6 leaves this pull request and becomes its own.

**Implementation notes:** the minute job looks for due sends, so `SaleDocumentShare.sendDueAt` needs two partial indexes where the send is due and not settled, the pair of `OrderDocumentRequest`: `(companyId, sendDueAt)` for one company and `(sendDueAt, companyId)` for the list of companies. Publish at most 50 per company in each run, oldest first.

### Final verification

1. Core with the fake provider and simulated AI: the product's criteria 1 to 21, 24, 26, 27 and 28, on web and on the Android emulator, with captures. 22, 23 and the automatic part of 25 with T6.
2. Setting on, worker stopped, order delivered, worker started: one boleta.
3. Notices on the emulator with administrator, seller and warehouse keeper.
4. Memory of the worker with ten voucher photos in a row.
5. With the founder's yes, the paid evaluation: no wrong «Entregado».

Results go in the pull request description.

## 17. Open items and questions

```
Questions (answer with the option number):

1. A document voided in the provider's panel after SUNAT accepted it is never known by Yoyos, and its link keeps giving the PDF. How is it closed?
   (1) `pnpm tax-documents:check` also accepts an accepted document, and whoever voids it for the business runs it once. Recommended: voiding is already done by hand by Yoyos; a small change that joins T3, and nothing runs by itself.
   (2) Look up every accepted document of the last days again. It is noticed alone, but adds calls to the provider for every document.
   (3) Leave it for the voiding task. The buyer can open a voided boleta until then, against what the product says.

2. The founder's real vouchers may not arrive before the rest is ready. What happens to T5?
   (1) The pull request goes without the reader of the voucher, with the list of readers empty, and a later one adds it. Recommended: issuing does not wait, and nothing is shown that does not work.
   (2) The whole pull request waits for the photos. One delivery, without a date.
```

**Decided unless objected**

- The setting is a date in the business. An order is eligible only if it was delivered with it on, and that is written with the delivery.
- Retries: one per minute, up to 10 minutes from the first failure.
- A payment voided in the seconds before the issue leaves the order waiting for its next full payment, not lost.
- The link is at the app's address, not the store's, and has its own random id. The id of the document does not open it.
- «Envía la boleta» goes out when the document is «Emitida», not when it is created, so nobody sends one that is refused at once.
- The notice of a rejection, with the setting on, covers also the documents issued by hand.
- If the seller already opened WhatsApp with **Enviar boleta**, Yoyos does not send the PDF by itself.
- The second reading of a reception is one more call of the AI, only when the first says «received».
- The voucher is read with the free text reader, without AI. A photo costs less than a second of the server.
- In the app, an installed version shows the order as before; the new block, the marks and the notices need a new APK.
- The kinds of notice of Modo ahorro enter with their file, unused until that branch lands.
- The photos of real vouchers do not enter Git.

**Open items**

- **For the coordinator:** ask Modo ahorro to move `TeamNotice` to the shared migration file (section 7), and to take T2's files as the base of M6.
- **For the founder:** about 10 real voucher photos; the yes to the paid evaluation (US$ 0.30).
- **Deferred with real risk, from the product:** voiding and credit notes, and undoing «Enviado» or «Entregado». Each is its own task if the founder asks for it.
