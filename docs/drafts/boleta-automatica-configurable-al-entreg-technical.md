# Automatic tax document on delivery, and dispatch and delivery read from the chat: technical design

**Status:** design closed, pending implementation, 31/12/2026. The review gate approved it and answered the two questions ([section 17](#questions-decided-by-the-review-gate)); the founder confirms them in the final pull request. Based on [boleta-automatica-configurable-al-entreg.md](boleta-automatica-configurable-al-entreg.md) («the product» below). Base: branch `boleta-automatica-configurable-al-entreg`, commit `6d74a1a24`, which comes from `main` (`8bcf03477`). «Modo ahorro» is the design in the branch `modo-ahorro-el-vendedor-conversa-y-yoyos`; its tasks are cited as M0 to M7.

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
                                 TeamNotice ─ push to the team     link for the buyer, PDF through the provider (T8)
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Who owns the request | `orders`. It is a fact of the order («it asks for its document»), written in its transactions. `invoicing` resolves it through capabilities of `orders`, as it does today with `setTaxSubmissionLock`. `orders` never imports `invoicing` |
| Persisted work | A row `OrderDocumentRequest` per order. The event only speeds it up; the minute job recovers it. No outbox and no in-transaction event: a savepoint contains failures, and here a contained failure would lose the document |
| Eligible orders | The row is created only on delivering with the setting on. An order delivered before, or with it off, has no row and can never be issued by itself. No date comparison and no history of the setting |
| Setting | `Company.automaticIssueSince`, null when off, next to `orderClosing`. It is checked again under a shared lock just before the number is taken, so switching off stops whatever has none |
| Never two | The order lock, the unique `SaleDocument_tax_order_key` and the unique request per order. The request's `id` is the `SaleDocument.id`, which also says that Yoyos issued it: no column in `SaleDocument` |
| Issue | The transaction of `issueSaleDocument` is reused: its `record` step is exported as `recordSaleDocument`. Manual issuing does not change |
| Retries | In the row: one attempt per minute until 10 minutes after the first failure (initial value, adjustable). The handler has no retries of its own |
| Link of the PDF | `SaleDocumentShare.id`, a random UUID of its own. The id of the document is in logs and in URLs, so it cannot be the credential. Served by the app's host at `/documents/:shareId`, because a business may have no store subdomain |
| Document in the app | An endpoint of `invoicing`, not a field of the order: it asks another permission, and `orders` does not know `invoicing` |
| Marks in the order | Two fields of the order's contract, for every client. Contracts change in place: an app installed before cannot read an order until it is updated |
| Reception | A block appended to the intent stage, as `reply-facts-v1`, only in chats with an order that waits. A second, separate reading runs only when the first one says «received» |
| Voucher | `readImageText`, the OCR of M2: free, in the worker, without AI. Rules of the voucher in the country's folder |
| Notices about the document | `TeamNotice` of M0, sent with the use case that M6 describes, built here |
| Notices about a message | The path that exists: an outcome of the message, claimed once, to the phone that registered it. No new contract |
| Automatic send | The last task, on `sendProviderMessage` of M4. No other port. Without it, nothing else changes |
| Operational values | Per environment, each with its initial value in the schema that reads it (section 7) |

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

- **Input:** `{ orderId, deliveredNow, completedNow, attended }`. `attended` is true when a seller acted on a screen (web, app, «Es este pago») and false for the reader and the automatic match. The composition sets it per operation, as the table shows.

| Path in `orders/composition.ts` | Writer | `attended` |
| --- | --- | --- |
| `shipOrder`, `deliverOrder` and the shipping edit from web and app: `fulfillmentDependenciesFor(operation)` | `saveFulfillment` | true |
| The new sale, `createConfiguredOrder`: its payment, and its delivery through `orders.deliver` | both | true |
| `registerImmediateSale` | `saveFulfillment` | true |
| `registerPayment` | `saveCompletion` | true |
| «Es este pago» | `saveCompletion` | true |
| The automatic match | `saveCompletion` | false |
| The reader (T4, T7) | `saveFulfillment` | false |
| `voidPayment` | `saveCompletion` with null | Keeps the plain function: it completes nothing |

- «Es este pago» and the automatic match share `confirmWalletPaymentDependencies()`, which starts to receive `attended`.
- `completedNow` is a `completedAt` that is not null.
- **Deps:** `findAutomaticIssueSince()`, `isInStore(orderId)`, `insertDocumentRequest`, `markDocumentRequestDue`, `publishDocumentDue`.

1. Delivered now, setting on and not an in-store sale: insert the request, `due` if the order is also complete, otherwise `waiting`. If it exists, nothing.
2. Completed now by a payment: a `waiting` request becomes `due`, or `skipped` if the setting is off. Its `attended` becomes the one of this operation: whoever completes the order last is who may be in front of the screen. Any other state stays. An order without a request writes nothing.
3. A `due` one registers `afterTransactionCommit` to publish `order_document_due`. A publication that fails is logged; the minute job finds the row.

`voidPayment` does not touch the request: 5.2 checks the payment again.

### 5.2 `issueDueDocument` (invoicing, new; worker)

- **Input:** `{ companyId, orderId }`. **Deps:** those of `issueSaleDocument` for profile, number and insert; from orders `findOrderForAutomaticIssue`, `lockDocumentRequest`, `settleDocumentRequest`, `lockAutomaticIssueSetting`; `insertShare`, `recordTeamNotice`, `publishTaxSubmissionQueued`, `publishTeamNoticeDue`.
- **Output:** `issued | not_issued { reason } | skipped { reason } | waiting | nothing_due | will_retry`.

1. Outside the transaction, read the country's rules and the fiscal profile. Without country, deployment configuration, profile or connection: `invoicing_unavailable`.
2. One transaction, with the timeouts of issuing: lock the order, then its request. Not `due`: `nothing_due`.
3. The setting, read without a lock. Off: `skipped`.
4. The order is no longer fully paid: back to `waiting`.
5. The order has a tax document. Rejected: `skipped`, with notice `document_rejected`. Any other state: `skipped`, without notice. A nota de venta does not count.
6. Total zero: `skipped`.
7. `documentFor(order, rules)` (6) gives the document or a reason. A reason: `not_issued` and notice `document_not_issued`, in this transaction.
8. `recordSaleDocument` with the request's `id`. Just before `takeNextNumber` it reads the setting again, `FOR SHARE`: off, nothing is saved and the request is `skipped`. Then insert the share, and the request becomes `issued`.
9. After the commit: `tax_submission_queued`, or `team_notice_due`.

**A technical failure** of any step rolls everything back. In another short transaction the request keeps `firstFailedAt` (once) and `dueAt` moves by `INVOICING_AUTOMATIC_RETRY_SECONDS`. If `INVOICING_AUTOMATIC_GIVE_UP_SECONDS` passed since `firstFailedAt`, it becomes `not_issued: failed` with its notice. The time counts from the first failure and not from the delivery: a worker that was off for an hour still issues.

`recordSaleDocument` is today's `record` with two options that only this use case passes: `expectedDigest: null`, because nobody previewed, and `beforeNumber`, the check of the setting.

**Keys of the notices.** One row per key, whoever writes it first:

| Kind | `dedupeKey` | Written by |
| --- | --- | --- |
| `document_not_issued` | `document_not_issued:<orderId>` | 5.2 |
| `document_rejected` | `document_rejected:<saleDocumentId>` | 5.2 and 5.4: the verdict and the delivery of one order give one notice |
| `document_to_send` | `document_to_send:<saleDocumentId>` | 5.4, and 5.11 |

### 5.3 `changeAutomaticIssue` (invoicing, new)

- **Input:** `{ on: boolean }`. **Access:** `SellerAccess`; the route asks `settings.manage`.
- On requires `ready()`, a profile and `connected`; otherwise `AUTOMATIC_ISSUE_UNAVAILABLE` with `profile_incomplete | not_active`. Off is always accepted.
- On writes `now` if it was null; repeating changes nothing. The write goes through `saveAutomaticIssueSince` of `orders`.

### 5.4 Verdict of a document (invoicing, changed)

`sendTaxSubmission` and `checkTaxSubmission` receive `noteVerdict(before, after)`, called inside the transaction that saves the verdict and only when the state changes:

| Change | Effect |
| --- | --- |
| To `rejected`, with the setting on, whoever issued it | Notice `document_rejected` |
| To `issued`, when the document is an order's request not `attended`, and its share was not handed over | Notice `document_to_send`. T8 replaces this row |

`document_to_send` waits for `issued`, not for the issue: a seller is never asked to send a document that is refused seconds later.

The notice never undoes the verdict: its reads and its insert run in a savepoint with a time limit of their own, and if they fail the verdict is saved without a notice and `team_notice_not_recorded` is logged. That notice is not retried; a rejected document still reaches the alerts, the problems list and the order's card, and 5.2 writes the notice if the order is delivered later. Only a failure that ends the whole transaction (its timer or the connection) loses both, and then the verdict follows its existing recovery.

**A document voided by hand.** `pnpm tax-documents:check` also accepts an `issued` document that SUNAT accepted. Its command passes `recheckAccepted` to `checkTaxSubmission`, which then looks it up once; the scheduled checks and the web do not. If the provider says voided, `taxAuthorityStatus` becomes `voided` and the command prints it. The state of the submission does not change, so there is no notice. Whoever voids a document for a business runs it.

### 5.5 `sendTeamNotice`, `openTeamNotice` (notifications, new; worker and route)

As M6 describes them, with the same names and files.

- `sendTeamNotice({ companyId, noticeId })`: claims the row (`sentAt`), describes it once per language and sends it to `findForPermission(companyId, "sale_documents.issue")`, new in `push-device-repository.ts`: the phones with an open session of the users with access and a role that has that permission, today administrators and sellers. It releases the claim only if no phone may have received it: a push without an answer keeps it, the rule of `sendChatMessageNotice`.
- The kind and number of the document («boleta B001-124») are read with `findDocumentNumber(saleDocumentId)`, which `invoicing` exports from `document-number-composition.ts` over its `findTaxSubmission`; `notifications/composition.ts` joins it. The notice stores only the id.
- `openTeamNotice(noticeId)`: where it opens. The notices of this feature open the order. A kind without text or target answers `NOTICE_NOT_SUPPORTED`, and M6 adds its own.
- The unsent ones older than a minute are published again by `republishDueReplies`, where M6 puts them. An unsent notice has no maximum age on purpose: a document that did not go out is never silent, so a late notice is better than a lost one, and the claim prevents duplicates.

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
- An invalid block is `unsure` and never fails the reading of the order. It applies also to the caption of a photo. Limit: the caption of a photo that matches no product, several products or several candidates is not read for a reception; nothing is marked and that photo already notifies the seller. Exception, in a store whose catalog cannot recognize photos yet: an unmatched photo is silent and its readable caption is read by the intent alone, and a photo of several products is neither read nor notified.
- `received` covers any way of having the package: brought, picked up, or bought at the shop, with few words or with thanks. Word that it was delivered, when the buyer has not seen it, is `unsure`.
- Speaking of the package is not a request: a message that only does that is `no_intent`, even if its reception is `unsure`. What else it asks for keeps its reading, so «ya me llegó, y quiero una gorra» keeps its request.
- For `confirmReception`, wanting something more is not a problem with the package. Asking to change or return it is.

**Decision.** `decideReception(reading, facts)` (6) runs inside `applyInTransaction`, after the contact lock and **before** the target of the message is chosen: lock the orders that wait and the ones of the chat or the same customer delivered in the last 7 days (`CHAT_RECEPTION_RECENT_DAYS`), in order of `id`; decide; `deliverOrder`; save. After it, the target is read as today. A pickup that was open and has just been delivered is no longer open, so the gorra goes to a new order.

**What is recorded:** outcome `order_delivered { orderId }`, or `delivery_doubt { orderId, reason, told }`, with `reason` one of `not_clear`, `problem`, `not_sent`, `several` or `short_stock`. The seller gets `delivery_short_stock` for the last one and `delivery_unclear` for the other four. When the intent is `unsure` and the seller is told of a doubt of the delivery other than `short_stock`, the message is recorded with `no_intent` in place of `reader_doubt`, so the notice is `delivery_unclear` and not the generic one. If that doubt was already told, is `short_stock` (its notice opens the order, not the message), or the order was marked, `reader_doubt` stays: the message may hold a purchase. For automatic replies such a message is still unresolved, so no reply that covers it gives the complete order or its link. With automatic replies on, a message with either and nothing else to answer closes its turn without a reply.

### 5.9 Request for a factura (orders, changed)

With the setting on, the intent stage also uses `invoice-request-v1`: `invoiceRequested: yes | unsure | no`. Asking for a factura is not a request of the order, and does not say that the order is complete. `yes`, `unsure` and an invalid block count as asked: a boleta in place of a factura cannot be undone, and a seller who gets the notice can issue it.

It writes `invoiceRequestedAt`, in the transaction of the message, in every order of the chat that is not cancelled and that is either not completed or has a document request `due` (its document is still to be issued), including the one the message creates or delivers. Without any, in the `Chat`; the order the chat creates next takes it and clears it. Nothing is notified: the notice comes when the document does not go out.

A request made while an order is open is for the open orders, and an order created later needs its own; if there was no order, the next one takes it.

**Text the intent does not read.** When the intent gives no answer (a photo between several products, of several products or not found, a text or caption too long), a word match over the text or caption decides, with no AI call. It never overrides a `no` of the intent. It counts, without accents or case: a word that starts with `factur` or `fatur`; the words `ruc` and `cnpj`, also dotted («R.U.C.») or with digits stuck to them; «razón social», «razão social», «nota fiscal», «mi empresa», «minha empresa», «nombre de la empresa» and «nome da empresa». «empresa» alone, «comprobante» and bare numbers do not count. «sin factura» in an unread text counts as asked, by the rule of doubt. The words live next to the intent stage and reach the use case as `mentionsInvoice(text)`.

Limits that remain: a request with none of those words in a text nobody reads; plain texts when the readers are disabled; and a message whose reading fails for good, about which the seller is told to look at the chat.

### 5.10 `readShipmentVoucher` (orders, new; called by `applyChatMessage`)

Only for an **outgoing** message with a photo. Today's `skipped` stands for everything else, and when `findOrdersAwaitingVoucher(chatId)` finds no order for an agency of a courier with a voucher reader that is not sent.

1. `readImageBytes`, `readImageText`, `voucherOf(text, readers, today)` (6). Not a voucher: outcome `no_voucher`, no notice.
2. `UNREADABLE_IMAGE` is «not a voucher». A time-out, an unavailable reader or a photo that cannot be downloaded records `voucher_not_read` at once: one attempt, no notice. The messages of a chat are applied in order, and eight retries would hold the buyer's next ones for about 7.5 minutes for an optional reading. A failure of the database is retried as today; if it ends in the dead letter, an outgoing message records `voucher_not_read`, without «No pudimos revisar un mensaje».
3. One transaction: contact lock; lock the buyer's orders that could match, in order of `id` (chat, customer, or document of who collects); `decideShipment(voucher, orders)`; then `shipOrder`, with courier and number of the voucher, or a doubt.
4. Outcome `order_shipped { orderId }`, `shipment_doubt { orderId, reason, told }` or `voucher_nothing`.

`told` is false when `Order.toldDoubts` already has that reason, and then there is no notice: at most one per order and reason. The stored value carries its origin (`delivery_problem`), so a doubt of a reception does not silence one of a shipment with the same reason.

Of the buyer's orders, in-store sales are left aside: they were handed over at the counter and are never a courier's package.

The document of who collects is compared without spaces, punctuation or case, in the search of other chats as in the decision. That search has no index, because row security keeps its expression out of any index condition: it filters by company and compares the document, measured at 72 to 88 ms on 50,000 orders, and runs only when a reader exists. When several agencies of the courier have the name the voucher gives (a disabled one and its replacement), an order for any other agency is still left out, and without a document none of them ties the voucher to an order.

### 5.11 `sendIssuedDocument` (invoicing, new; T8)

- Starts when a share gets `sendDueAt`, written by `noteVerdict` on `issued`. Event `document_send_due`; the minute job recovers it.

1. Lock the share. Already handed over by the seller, or already started: stop.
2. No chat, or no connection that can send: `not_sent: no_channel`. The buyer's last message is older than 24 hours: `not_sent: window_closed`.
3. Commit `sendStartedAt`. Then `sendProviderMessage` with a new `OutgoingMessage` `{ kind: "document", url, filename, text }`, `url` being the link of 5.7, and `afterLimit: "stop"`.
4. Settle: `sent`, `not_sent` or `in_doubt`. Found started and not settled: `in_doubt`. Never repeated.
5. Not sent or in doubt, and the request not `attended`: notice `document_to_send`.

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
| `sendLineOf(share, phone)` | Null once handed over. Before T8 it gives only `to_send` and `no_phone` |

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
| Number or date not read, or a date after today in `salesTimeZone` | Doubt |
| One candidate, already sent | Nothing |
| None or several | Doubt |
| One, and same document; or no document on the voucher, same name (two words) and same agency; nothing contradicts | Ship; without confirmed payment, doubt `unpaid`; without stock, doubt `short_stock` |
| Otherwise | Doubt |

Names and agencies are compared without case or accents, and documents without spaces, punctuation or case. The agency of the voucher is looked up among the courier's agencies: the ones with that name compare by id, none counts as not read, and several still contradict an order for another agency but do not tie a voucher without document. A doubt names the order of the chat that waits; with several, the latest.

**Country modules.** `voucherReaders` in `orders/infrastructure/countries/peru/voucher-readers.ts`, chosen by the composition with the company's country, each with its courier's `code`. No other code names the courier: its name in texts comes from the catalog.

**Notice kinds.** `TeamNoticeContent` gains `document_not_issued { kind, reason }`, `document_rejected { saleDocumentId }`, `document_to_send { saleDocumentId }`. `sellerNoticeKinds` gains `voucher_unclear`, `shipment_unpaid`, `shipment_short_stock`, `delivery_short_stock`, which open the order, and `delivery_unclear`, which opens the message. They come after the kinds of a problem and before the kinds of the order.

## 7. Persistence

Migrations follow [the migrations skill](../../.agents/skills/database-migrations/SKILL.md). There is no data to move.

| Table | Change |
| --- | --- |
| `TeamNotice` (new, shared with M0) | Exactly the table, indexes, keys and policy of M0. See below |
| `Company` | `automaticIssueSince TIMESTAMPTZ(3)` nullable |
| `OrderDocumentRequest` (new) | `id UUID` primary key; `companyId`, `orderId`, `state VARCHAR(20)`, `reason VARCHAR(40)`, `kind VARCHAR(20)`, `attended BOOLEAN`, `dueAt`, `firstFailedAt`, `settledAt`, `createdAt`. Unique `(companyId, orderId)`. Partial indexes `(companyId, dueAt)` and `(dueAt, companyId)` where `state = 'due'`. `CHECK`: known state; `dueAt` exactly when `due`; `reason` and `kind` exactly when `not_issued` |
| `SaleDocumentShare` (new) | `id UUID` primary key, random; `companyId`, `saleDocumentId`, `handedOverAt`, `createdAt`. Unique `(companyId, saleDocumentId)`. Composite key to `SaleDocument`. Who was in front of the screen is in the request, not here |
| `Order`, in T1 | `invoiceRequestedAt` |
| `Order`, in T4 | `deliveredMessageId UUID`, `toldDoubts TEXT[] NOT NULL DEFAULT '{}'` |
| `Order`, in T7 | `voucherCourierId UUID`, `voucherNumber VARCHAR(40)`. `CHECK`: courier and number together. Unique partial `(companyId, voucherCourierId, voucherNumber)`. Only the reader fills them, so they also say that a voucher marked the order |
| `Chat` | `invoiceRequestedAt` nullable |
| `SaleDocumentShare`, in T8 | `sendDueAt`, `sendStartedAt`, `sendState VARCHAR(20)`, `sendReason VARCHAR(40)`, `sentAt`, `externalMessageId`, with their `CHECK`. Partial indexes `(companyId, sendDueAt)` and `(sendDueAt, companyId)` where the send is due and not settled |

- `deliveredMessageId` has no foreign key: it only says who marked the order, and account deletion removes messages before orders.
- New tables have `companyId` with its default, forced isolation, and enter `companyTables` before `SaleDocument` and `Order`.
- Functions `SECURITY DEFINER`, execute only for the app role: `orders_companies_with_due_documents(check_time)`, which returns company ids, and `sale_document_of_share(share_id)`, which returns company and document of one id. T8 adds `invoicing_companies_with_due_document_sends(check_time)`, which returns company ids.
- Indexes on `Order` go `CONCURRENTLY`, each in its file.
- Zod parses every row. An unknown state is `INVALID_STORED_DATA`.

### Operational values

Read with Zod, as `invoicing-env.ts` does: a wrong value stops the start. The initial value is in the schema, so nothing has to be declared to deploy. All are initial, adjustable: a changed value reaches production only if the variable is also declared for web and worker in `compose.prod.yaml`, which lists what it passes. No task of this plan edits that file. None switches the feature on or off.

| Variable | Initial | Read in |
| --- | --- | --- |
| `INVOICING_AUTOMATIC_RETRY_SECONDS` | 60 | `invoicing/infrastructure/invoicing-env.ts` |
| `INVOICING_AUTOMATIC_GIVE_UP_SECONDS` | 600 | Same |
| `INVOICING_DUE_DOCUMENTS_PER_COMPANY` | 50 | Same; also the due sends of T8 |
| `INVOICING_SHARED_DOCUMENT_OPENINGS_PER_MINUTE` | 60, per IP | Same |
| `CHAT_RECEPTION_RECENT_DAYS` | 7 | `orders/infrastructure/chat-message-limits-env.ts` |
| `CHAT_VOUCHER_SENT_BEFORE_DAYS` | 7 | Same |

The 24 hours of 5.11 are a rule of the messaging service, not a value of ours.

### The shared table

M0's migration `20261231182143_add_order_taking` creates `TeamNotice` together with tables of its own, and two branches cannot both create it. Agreed with Modo ahorro: **one migration, `20261231182142_add_team_notice`, with the same bytes in both branches.**

| Step | Who |
| --- | --- |
| T0 writes the file: the table, its indexes, keys and policy, taken from M0, and `automatic_replies_companies_with_due_turns` returning the companies with due turns or with notices unsent for a minute. **It does not mention `OrderTaking`**, which does not exist in this branch | This branch |
| Takes that file from T0's reviewed commit, and removes those statements from `20261231182143`, which runs later and replaces the function by its version with takings | Modo ahorro |
| Whichever lands second finds the migration applied, with the same checksum | Nobody |

- From T0's review on, nobody edits the file: one byte changes its checksum. A correction is a new migration, or a change agreed in both branches before either lands.
- No later migration of this branch redefines that function: it would drop the takings.
- **Exception to the migrations skill.** The skill forbids invented timestamps and files made by hand. This file has a fixed name because two branches share it and it must run before `20261231182143`. It is the only one: Prisma generates every other migration, with its own timestamp.
- Before the second pull request is merged, `prisma migrate deploy` runs on an empty database and on one with only `main`.

## 8. Contracts between applications

| Contract | Content |
| --- | --- |
| `shared/contracts/order-tax-document.ts` (new), `GET /api/orders/:id/tax-document` | `{ version: 1, document, send, notIssued, preparing }`, the shape of `OrderTaxDocument`. `sale_documents.issue`; 404 for an order of another business, 503. In a country without invoicing it answers all null |
| `POST /api/orders/:id/tax-document/handed-over` | `sale_documents.issue`, as the `GET`. 204, idempotent; 404 without a share or for an order of another business |
| `shared/contracts/orders.ts` | `orderAggregateSchema` gains `deliveredBy: "buyer_message" \| null` (T6) and `shippedByVoucher: { courier: string } \| null` (T7), with the courier's name. Required, without a header: the contract changes in place. The lists of orders do not carry them. `toOrderAggregateJson` adds the new domain fields to its list of removed ones |
| `shared/contracts/seller-notices.ts` | `teamNoticeDataSchema` and `teamNoticeTargetResponseSchema`, brought from M0. This feature answers only the target `order`. `GET /api/team-notices/:id/target`, `chats.attend` |
| `GET /documents/:shareId` (public) | The PDF, `inline`; `404` or `410` with a page with the text of the product; `429`. `no-store`, `no-referrer`, `noindex` |

The web's own contracts change in place: `settingsActionRequestSchema` gains `{ intent: "automatic_issue", on }`, the answer of the page gains `automaticIssue: { on, availability }`, and the card of the order gains the fields of `OrderTaxDocument`.

## 9. Events and cross-feature integration

| Event | Payload | Published by | Handler |
| --- | --- | --- | --- |
| `order_document_due` | `{ companyId, orderId }` | 5.1 after the commit; minute job | `issue-due-document` in invoicing: no retries, concurrency 4, expires at 30 s |
| `team_notice_due` | `{ companyId, noticeId }` | After the commit that wrote the row; minute job | `send-team-notice`, with the policy of `send-chat-message-notice` |
| `document_send_due` (T8) | `{ companyId, saleDocumentId }` | 5.4 after the commit; minute job | `send-issued-document`: no retries, expires at 60 s |

Scheduled job `recover-due-documents`, every minute, with `dueRepliesPolicy`: lists companies with the function and publishes their due rows, at most `INVOICING_DUE_DOCUMENTS_PER_COMPANY`, oldest first. T8 adds the due sends to it, with their own function. It is registered also with `INVOICING_ENABLED` off, so that a request ends with its reason.

| Failure window | What happens | Effect |
| --- | --- | --- |
| Delivered, process dead before publishing | The row was committed with the delivery | Issued up to a minute later |
| Dead during the issue transaction | Nothing was saved | Tried again |
| Dead after its commit | Document, request and share are saved; `check-tax-submissions` sends it | None |
| The event arrives twice | The request is no longer `due` | None |
| Notice saved, publication lost | The minute job | Up to a minute later |
| Dead between `sendStartedAt` and the answer (T8) | `in_doubt` | The line asks to look at the chat |

## 10. Mobile

| File in `apps/mobile/src/` | Change |
| --- | --- |
| `features/orders/infrastructure/order-tax-document-api.ts` (new) | Reads the document and marks it as handed over |
| `features/orders/presentation/order-detail-tax-document.tsx` (new) | The block and the line under `OrderLinkActions`. Asked only for a delivered order and with `sale_documents.issue`; again every 5 s while `preparing`, at most 1 minute, and on focus. A failure to read shows nothing and never hides the order |
| `features/orders/presentation/order-detail-screen.tsx` | Places it |
| `features/orders/presentation/order-detail-delivery-card.tsx`, `order-detail-translations.ts` | The marks, and the delivered line, which the card does not have |
| `features/notifications/{application/open-notice,infrastructure/seller-notice-api,domain/notice-destination}.ts`, `composition/{notice-opener.tsx,notifications.ts}` | Reads the push of a team notice, asks its target and opens the order. Any other target opens Inicio until M6 |

Existing components of `components/ui/`; texts in `es` and `pt-BR`. No SQLite migration and no native change. The app needs a new APK: an installed one cannot read an order after this change, and ignores the new push.

## 11. Transactions and concurrency

1. Lock order, always: contact, orders by `id`, request, setting, series. The setting is locked last but one because every new order updates the same `Company` row. Payments and deliveries take order and request; issuing takes order, request, setting and series. No path takes a contact after an order.
2. The reader is the only one that locks several orders, and sorts them.
3. No lock is held while the AI, the OCR, the provider or the push is called.
4. A message that asks for a factura locks the orders that take the request, in order of `id`, right after the contact lock and before the reception and the target of the message, so before it may take the number (the `Company` row, which an issue reads `FOR SHARE` while holding its order). The request is read again when it is written. If the message wins, the issue sees the request; if the issue wins, the boleta already exists and the request stays in the chat.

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

- **orders:** `domain/{document-request,reception,shipment-voucher}.ts`; `application/{note-fulfillment,read-shipment-voucher}.ts`; `infrastructure/{document-request-repository,automatic-issue-setting-repository,buyer-orders-repository}.ts`; `infrastructure/reader/stages/intent/{reception.v1,invoice-request.v1}.ts`, `infrastructure/reader/stages/reception/`; `infrastructure/countries/peru/{voucher-readers,shalom-voucher}.ts`; `presentation/team-notice-texts.ts`; `tax-document-recipient-composition.ts`, the phone of an order for 5.6, apart from `composition.ts` as `reply-facts-composition.ts` is.
- **invoicing:** `domain/{automatic-document,billing-buyer,document-share}.ts`; `application/{issue-due-document,change-automatic-issue,note-verdict,read-order-tax-document,open-shared-document}.ts`; `infrastructure/document-share-repository.ts`; `presentation/{automatic-issue-card,order-document-line}.tsx`, `presentation/order-tax-document-routes.ts`; T8: `application/send-issued-document.ts`.
- **notifications:** `application/{send-team-notice,open-team-notice}.ts`.
- **app of core:** `app/routes/shared-document.ts`; `src/composition/{define-event-handler,invoicing-event-handlers}.ts`, moved out of `event-handlers.ts` by T0 so that T1 and T2 do not edit the same file. `invoicing-event-handlers.ts` exports a factory that receives `orders` and creates the list `invoicingEventHandlers`, which `eventHandlers` includes: T1 and T8 add their handler inside it. `event-handlers.ts` keeps exporting `defineEventHandler` and `sendTaxSubmission`, which its tests and `tests/e2e/matching-worker.ts` import.

### What is shared with Modo ahorro

Finished files are brought with `git checkout <commit> -- <path>`, from `origin/modo-ahorro-el-vendedor-conversa-y-yoyos` at `70bf0f013` or later, so that both branches hold the same content. Earlier commits have other imports in `team-notice-repository.ts`. A file that already exists in `main` receives only the lines named here.

| Piece | Files | Task here | If it is not finished |
| --- | --- | --- | --- |
| Store of team notices (M0, finished) | `orders/domain/team-notice.ts` and `automatic-replies/infrastructure/team-notice-repository.ts`, whole; the line of `orders/reply-facts-composition.ts`; the `TeamNotice` model and relations; the two team schemas of `shared/contracts/seller-notices.ts` | T0 | Finished |
| Phones of the team | `findForPermission` in `notifications/infrastructure/push-device-repository.ts` | T2 writes it | Nothing is awaited. `findAttending` of the receiving design is not in `main`, and this branch neither brings nor assumes it. When both meet, it equals `findForPermission(companyId, "chats.attend")` |
| Sending the notice (M6, not started) | `notifications/application/{send-team-notice,open-team-notice}.ts`, `orders/presentation/{team-notice-texts,team-notice-routes}.ts`, the unsent ones in `republishDueReplies`, the opening in the app | T2 writes them | M6 starts from them: T2's commits touch only files of notices, so they can be brought over on their own. M6 adds its texts, its recipients and its targets. The screen «Mensaje de un cliente» is not in `main` and T2 does not use it |
| Text of a photo (M2, in progress) | `shared/images/infrastructure/{image-text-reader.ts,image-text-process.mjs}`, whole, with their tests; the export of `shared/images/index.ts`; three dependencies in `package.json`, the line of `pnpm-workspace.yaml`; the lockfile is generated again | T7 | If M2 is merged in its branch when T6 ends, T7 brings the files from the merge commit that Modo ahorro's coordinator announces, and adapts to its signature. If not, **T7 builds the piece itself** with M2's names, files and design: `readImageText(bytes, signal)`, its errors, a child process with a time limit. It goes in a commit of its own, and Modo ahorro takes it |
| Sending through the provider (M4) | `sendProviderMessage`, `OutgoingMessage` | T8 | T8 waits, or leaves this pull request |

- The kinds of Modo ahorro in `team-notice.ts` arrive unused: 35 lines without effect, in exchange for one file. The new kinds go at the end of the union and of the schema, in T0. Modo ahorro takes T0's commit, with them.
- If both sides add lines to those files later, both are kept.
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
| `team_notice_not_recorded` | error | 5.4, inside the verdict's transaction | `["companyId","saleDocumentId","status","errorCode"]` |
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
- `mentionsInvoice` over texts that ask and texts that do not (table)
- `a factura asked in a text the intent never reads is kept` (table)
- `with automatic issue off the words of an unread text are not looked at`
- `a no of the intent rules over the words`
- `the orders are locked before the number is taken, and only when a factura is asked`
- `a request is due when the order is delivered and paid, whichever comes last`
- `an in-store sale leaves no request`
- `an operational value that is not a positive number stops the start`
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
- `voiding a payment neither completes a request nor changes it`
- `whoever completes the order last decides whether the seller is asked to send the document`
- `every path that delivers or completes an order leaves its request` (table: every row of 5.1; T4 adds the reader's)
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
- `a rejection notifies once, by the verdict or by the delivery, and only with the setting on`
- `the check command learns that an accepted document was voided, and the scheduled checks do not look it up`
- `a document issued by an automatic payment asks the seller to send it and one delivered on a screen does not`
- `a team notice reaches administrators and sellers and not the warehouse keeper`
- `a team notice of another business answers 404`
- `the same notice is recorded once`
- `a company with an unsent notice is listed for the minute job`
- `a notice whose publication was lost is sent by the minute job`
- `the shared link opens the PDF without a session and answers 410 once rejected or voided`
- `an id of a document does not open the shared link`
- `opening WhatsApp removes the line for every user`
- `with company A's context, requests, shares and notices of B are not visible`
- `deleting a business deletes its requests, shares and notices`
- `«ya lo recogí, gracias» delivers a sent order with both closing settings and issues its document`
- `«ya me llegó, y quiero una gorra» delivers the order and opens a new one`
- `a pickup without stock is not delivered and the notice names the product`
- `the same doubt about an order notifies once`
- `another doubt about the same order notifies again`
- `only a recent delivery of the chat or its customer holds a reception back` (table)
- `a chat without an order that waits calls the same stages with the same versions as before`
- `a factura asked before the order exists stays with the order the chat creates`
- `a doubtful request for a factura counts as asked`
- `a factura asked in the caption of a doubtful photo stays with the order`
- `a completed order whose document is still due keeps the request, and the next order does not inherit it`
- `a factura asked while the boleta is being retried ends without a boleta`
- `a request for a factura waits for the issue that holds the order, without a deadlock`
- `the seller's voucher ships its order and the buyer's does nothing`
- `the same voucher ships one order`
- `a photo whose reading times out is tried once, without a notice, and the buyer's next message is read`
- `no log of issuing or of the link carries the buyer's data or the link`
- `no log of a reception carries the buyer's words`
- `no log of a voucher carries its text or its number`
- T8: `the PDF is sent once when the document is issued`, `30 hours after the buyer's last message nothing is sent`, `a send without an answer stays in doubt and is not repeated`

**Web and mobile**

- `the switch returns to the saved value when it was not saved` (web)
- `each reason shows its line and its action` (web, mobile)
- `an order whose document cannot be read is shown without it` (mobile)
- `the block and the button appear only for a document Yoyos issued` (mobile)
- `a team notice opens its order` (mobile)
- `the order says that a message of the buyer delivered it` (web, mobile)
- `the order says that a voucher shipped it` (web, mobile)

**E2E (web):** `a paid order marked as delivered shows its boleta`.

**Evaluations with real AI:** about 60 cases of receptions, doubts, second messages and requests for a factura, near US$ 0.30, only with the founder's yes. The simulated suite runs always. The voucher uses no AI: its running cost is zero.

**By hand:** section 16, final verification.

## 15. Limits and checks during implementation

**Left out**

- A document voided in the provider's panel after SUNAT accepted it stays «Emitida», with a link that works, until whoever voided it runs `pnpm tax-documents:check` (5.4).
- A failure of the AI in the reception is a doubt, not a wait: the notice asks the seller to look.
- A request for a factura kept in a chat stays until its next order, however long it takes. At worst the document of that order waits for the seller.
- A voucher that is not recognized gives no notice, as the product decides. One whose reading times out neither: the log counts them.

**Checks when implementing**

- `migrate deploy` with the shared file before and after the rest of Modo ahorro's, on an empty database.
- The time of the search of orders by document, which has no index (5.10), on 50,000 orders.
- The new columns and `CHECK` of `Order` with the lock limits of the migrations skill.
- That the decision of a message, taken again with its target locked, follows an order delivered in the same transaction.
- `saveChatOrder` is the only place where the chat creates an order, so that `invoiceRequestedAt` passes in one place.
- The memory of the worker with the OCR process, about 170 MB while it is used, against the server.
- Rules of the voucher only with real photos. No fixture with a customer's data enters Git: the founder's photos stay outside, and the tests use their text with names and documents changed.

**Permanent documents to update**, in one pass after the last task, so that two parallel tasks do not edit the same document: `electronic-invoicing.md` (scope, notices of a rejection), `message-to-order.md`, `message-reader.md`, `orders.md`, `order-view.md`, `delivery.md`, `notifications.md`, `event-bus.md`, `images.md`, `access.md`.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1   T0 store of team notices
Wave 2   T1 automatic issue                     │ T2 notices to the team
Wave 3   T3 setting and verdicts                │ T4 delivery from the buyer's words
Wave 4   T5 document in the order and its link  │ T6 what the chat leaves in the order
Wave 5   T7 dispatch from the voucher
Wave 6   T8 automatic send of the PDF           (after M4; may leave this pull request)
After the paid evaluation   T9 reader fixes
```

10 tasks, at most 2 at once. Estimated lines, with tests: T0 700, T1 1,500, T2 1,100, T3 800, T4 1,500, T5 1,300, T6 900, T7 1,300 (some 400 more if it builds the photo reading), T8 900, T9 150. They are estimates, not measurements. If T1 or T4 grows well past its number, its implementer says so before going on.

Not fewer:

- T0 frees T1 and T2, and is the commit that Modo ahorro takes.
- T1 and T3 are two flows: issuing, and who switches it on and what a verdict does. Together they pass 2,000 lines. So do T4 and T6: understanding a reception, and what the order keeps and shows of the chat.
- T2 goes apart from T3 because Modo ahorro takes its commits alone.
- T5 with T3 or T6 passes 2,000 lines.
- T7 goes without the reading of a courier until there are photos, and T8 waits for M4: neither may hold the rest.

T6 joins two small pieces, the request for a factura and the mark of «Entrega», because each alone would be a task of some 450 lines on the same feature.

The two tasks of a wave share no file, but one: `order-detail-screen.test.tsx` of the app, where T5 tests its block and T6 adds the new field to the order. **T6 merges first**, and T5 merges the integration branch before its review:

| Wave | One | The other |
| --- | --- | --- |
| 2 | T1: `orders` (composition, events), `invoicing`, schema, `invoicing-event-handlers.ts`, `scheduled-jobs.ts` | T2: `notifications`, `automatic-replies`, one new file in `invoicing`, notice texts and routes, `event-handlers.ts`, `app.ts`, notices in the app |
| 3 | T3: `invoicing` and its settings page | T4: `orders` (reader, composition), schema, evaluations |
| 4 | T5: `invoicing`, header of the order on web, `app.ts`, `routes.ts`, order screen in the app | T6: `orders` (reader, composition), the order's contract, delivery card on web and app |

Heavy commands run with `flock /tmp/yoyos-heavy.lock`. Every task has its strings in the es and pt catalogs and uses the existing components; a text written in code is a blocker. Tests never call the invoicing provider, SUNAT, Meta or paid AI.

### T0. Store of team notices

**Scope:** the migration `20261231182142_add_team_notice`; the pieces of M0 of section 12; the three new kinds and their data; `companyTables`; the event `team_notice_due` with its parser. In a commit of its own, `defineEventHandler` and the handler of invoicing move to their files, with the list `invoicingEventHandlers`, created by a factory that receives `orders` (T1 and T8 add their handler inside it), included in `eventHandlers` and today's exports kept (section 12), without a change of behavior.
**Out of scope:** sending (T2); deciding (T1, T3).
**Acceptance criteria:**
1. The same `dedupeKey` twice leaves one row and answers null the second time.
2. With A's context, B's notices are not visible; deleting B deletes them.
3. The migration applies on an empty database and on one with only `main`, and its SQL does not contain `OrderTaking`.
4. A company with a notice unsent for more than a minute is in `automatic_replies_companies_with_due_turns`, and so is one with a due turn, as before.
5. The registered handlers are the same as before, and no test changes its imports.
**Tests:** `the same notice is recorded once`; `a company with an unsent notice is listed for the minute job`; `with company A's context, requests, shares and notices of B are not visible` and `deleting a business deletes its requests, shares and notices`, for notices.
**Files:** modifies `apps/core/prisma/schema.prisma`, `account-deletion/infrastructure/company-tables.ts`, `orders/reply-facts-composition.ts`, `orders/application/events.ts`, `orders/infrastructure/event-payloads.ts`, `shared/contracts/seller-notices.ts`, `composition/event-handlers.ts`; brings `orders/domain/team-notice.ts` and `automatic-replies/infrastructure/team-notice-repository.ts` from `70bf0f013` or later, and adds the kinds; creates the migration, `composition/{define-event-handler,invoicing-event-handlers}.ts`. Pattern: M0's `20261231182143_add_order_taking`.
**Review:** own — isolation, migration shared with another branch.
**Depends on:** nothing. Reviewed, its commit goes to Modo ahorro's coordinator.

### T1. Automatic issue

**Scope:** 5.1 and 5.2; `documentFor` and `billingBuyerOf`; the migrations of `Company`, `OrderDocumentRequest`, `SaleDocumentShare` and both `invoiceRequestedAt`; `sale_document_of_share`; the event and the minute job; the variables of retries and of due documents. `orders` exports how to read and write the setting, and how to read a request.
**Out of scope:** the switch and the verdicts (T3); pushing a notice (T2); any screen (T5); who writes `invoiceRequestedAt` (T6). Tests switch the setting on through its repository.
**Acceptance criteria:**
1. Setting off, Pedido #1042 paid and delivered: no request, document or notice.
2. Setting on, S/ 43.00 with DNI, delivered from the app: one boleta with that DNI, a share, and the request `attended`.
3. Without billing: S/ 700.00 goes to «Clientes Varios»; S/ 700.10 ends `buyer_document_missing` with one notice; with DNI it goes out.
4. S/ 20.00 of S/ 43.00 paid and delivered on a screen: `waiting`, `attended`. The seller records the remaining S/ 23.00 by hand: one boleta, `attended`. The automatic match only confirms a payment equal to the total on an order with no confirmed payment: on such a delivered order, one boleta, no longer `attended`; confirmed there with «Es este pago»: `attended`.
5. RUC and razón social: factura. `invoiceRequestedAt` without RUC: `business_data_missing`, and no boleta.
6. Delivered yesterday with the setting off, paid today with it on: nothing.
7. Payment and delivery at once, the event repeated, and a manual issue at once: one document and one number.
8. The process dies after the delivery: the minute job issues it.
9. Issuing fails for 10 minutes: the order is still «Completado», the request ends `failed`, one notice.
10. A document already rejected when delivering: one notice, no other document.
11. An in-store sale with «Sin comprobante»: nothing. A nota de venta does not stop the boleta.
12. A voided payment completes no request.
13. With a retry of 5 s and a limit of 20 s in the environment, those are the ones used; a limit that is not a positive number stops the start.
**Tests:** the unit titles from `documentFor gives…` to `an operational value that is not…`; the integration titles from `with the setting off…` to `an issued manual document gets neither notice nor share`; isolation and deletion of its tables.
**Files:** modifies `apps/core/prisma/schema.prisma`, `company-tables.ts`, `orders/composition.ts`, `orders/application/events.ts`, `orders/infrastructure/event-payloads.ts`, `invoicing/application/{issue-sale-document,events}.ts`, `invoicing/infrastructure/{invoicing-env,event-payloads}.ts`, `invoicing/sale-document-composition.ts`, `invoicing/presentation/order-sale-document-actions.tsx` (only the import of `billingBuyerOf`), `composition/{invoicing-event-handlers,scheduled-jobs}.ts`; creates `orders/domain/document-request.ts`, `orders/application/note-fulfillment.ts`, `orders/infrastructure/{document-request-repository,automatic-issue-setting-repository}.ts`, `invoicing/domain/{automatic-document,billing-buyer}.ts`, `invoicing/application/issue-due-document.ts`, `invoicing/infrastructure/document-share-repository.ts`, the migrations. Pattern: `invoicing/application/issue-sale-document.ts`, `automatic-replies/application/republish-due-replies.ts`.
**Review:** own — money, concurrency, isolation, jobs.
**Depends on:** T0.

**Implementation notes:** every order creation updates the `Company` row (`allocateOrderNumber`) and holds it until its commit, so `FOR SHARE` on that row makes issuing and new orders of the business wait for each other. Step 3 of 5.2 reads the setting without a lock; the `FOR SHARE` check runs once more just before `takeNextNumber`, so the lock covers only the last statements.

### T2. Notices to the team

**Scope:** 5.5; texts of the three kinds in es and pt; the target route; opening them in the app; the unsent ones in `republishDueReplies`.
**Out of scope:** when a notice is due (T1, T3); the kinds, recipients and targets of Modo ahorro (M6); `findAttending` and the screen «Mensaje de un cliente», which are not in `main`.
**Commits:** M6 starts from this task. Its commits touch only the files below, build on T0 and `main` alone, and mention nothing of T1: `SaleDocument` is in `main`. The three texts go in a commit apart from the sending.
**Acceptance criteria:**
1. Each reason gives the title and body of the product, in the language of the phone, without the buyer's data.
2. An administrator and a seller receive it once per phone, also without WhatsApp linked; a warehouse keeper, a closed session and a user without access do not. A repeated event sends no other.
3. Touching it opens Pedido #1042. With another business in the session, Inicio. A target the app does not know opens Inicio.
4. A notice whose publication was lost arrives within two minutes.
5. The provider of pushes fails and returns: one push. Of two phones, one fails and the other receives it: neither gets it twice.
6. A kind of Modo ahorro answers `NOTICE_NOT_SUPPORTED` and sends nothing.
**Tests:** `a team notice reaches administrators and sellers and not the warehouse keeper`; `a team notice of another business answers 404`; `a notice whose publication was lost is sent by the minute job`; `a team notice opens its order` (mobile).
**Files:** modifies `notifications/composition.ts`, `notifications/infrastructure/push-device-repository.ts`, `composition/event-handlers.ts`, `automatic-replies/application/republish-due-replies.ts`, `automatic-replies/composition.ts`, `app.ts`, the app files of notices of section 10; creates `notifications/application/{send-team-notice,open-team-notice}.ts`, `orders/presentation/{team-notice-texts,team-notice-routes}.ts`, `invoicing/document-number-composition.ts`. Pattern: `notifications/application/send-chat-message-notice.ts`, `orders/notice-composition.ts`, `orders/presentation/seller-notice-routes.ts`.
**Review:** own — who receives a notice, contract between core and app.
**Depends on:** T0.

### T3. Setting and verdicts

**Scope:** 5.3 and its card «Emisión automática»; 5.4 without T8's row; the check command that accepts an accepted document.
**Out of scope:** issuing (T1); the page of a voided document (T5).
**Acceptance criteria:**
1. Without fiscal data the switch is off, disabled, and says «Completa y guarda tus datos para activarla.»; not active, its other text. One already on can be switched off.
2. An administrator switches it on and off, with a toast. A seller gets 403.
3. A lost answer leaves the switch blocked until the real value is read.
4. The provider rejects B001-124, issued by hand, with the setting on: one notice, also if its order is delivered later. With it off: none.
5. The automatic match completed the order and the boleta becomes «Emitida»: one `document_to_send`. Completed on a screen, or already handed over: none.
6. B001-124 was accepted and then voided by hand: the command says it is voided. The minute job never asks for it.
**Tests:** the integration titles from `without complete fiscal data…` to `a document issued by an automatic payment…`; `the switch returns to the saved value when it was not saved`.
**Files:** modifies `invoicing/application/{send-tax-submission,check-tax-submission,check-tax-document}.ts`, `invoicing/{tax-submission-composition,composition}.ts`, `invoicing/presentation/{schemas,invoicing-texts,tax-documents-command,tax-documents-check-cli}.ts`, `app/routes/invoicing-settings.tsx`; creates `invoicing/application/{change-automatic-issue,note-verdict}.ts`, `invoicing/presentation/automatic-issue-card.tsx`. Pattern: `app/routes/automatic-replies.tsx`.
**Review:** own — it decides when documents are issued, and changes the transactions of the verdicts.
**Depends on:** T1.

### T4. Delivery from the buyer's words

**Scope:** 5.8; the columns `deliveredMessageId` and `toldDoubts`; the notices about a reception; the variable of the recent days; the simulated evaluation cases of receptions.
**Out of scope:** the request for a factura and the mark on the screens (T6); the photo (T7); running the paid evaluation.
**Acceptance criteria:**
1. Product criteria 17 to 21, except the mark in «Entrega».
2. «Sí» after the seller's «¿ya lo recogiste?» delivers. The second reading says otherwise: doubt and notice.
3. A chat without an order that waits: the same stages, versions and calls as before.
4. The same doubt in two messages about Pedido #1042: one notice.
5. With «Respuestas automáticas» on, «ya lo recogí, gracias» gets no reply.
6. With the setting on, the reception of a paid order issues its boleta, with the request not `attended`.
**Tests:** the unit titles of reception; the integration titles from `«ya lo recogí, gracias»…` to `a chat without an order that waits…`; `no log of a reception carries the buyer's words`; the reader's row in `every path…`.
**Files:** modifies `apps/core/prisma/schema.prisma`, `orders/application/{apply-chat-message,chat-source-message}.ts`, `orders/application/reader/{stages,run-reading,load-reading-context,build-message-trace}.ts`, `orders/domain/{chat-message-outcome,seller-notice,reader/readings,reader/trace}.ts`, `orders/infrastructure/chat-message-limits-env.ts`, `orders/infrastructure/reader/stages/intent/versions.ts`, `orders/infrastructure/reader/runtime/stage-config-env.ts`, `orders/presentation/seller-notice-texts.ts`, `orders/composition.ts`, `automatic-replies/domain/plan-reply.ts`, `apps/core/evals/cases/`; creates `orders/domain/reception.ts`, `orders/infrastructure/buyer-orders-repository.ts`, `reader/stages/intent/reception.v1.ts`, `reader/stages/reception/`, the migration. Pattern: `reply-facts.v1.ts`.
**Review:** own — stock and payments through an irreversible mark, concurrency.
**Depends on:** T1.

### T5. The document in the order, and its link

**Scope:** 5.6 and 5.7; the lines and **Enviar boleta** on web and app; the public page and its texts; the variable of the openings; the E2E.
**Out of scope:** the mark of «Entrega» (T6); sending by itself (T8).
**Acceptance criteria:**
1. Boleta B001-124 issued by Yoyos: number, state, «Envíale la boleta a tu cliente.» and the button, on web and app. One issued by hand: the order as today.
2. The button opens the chat of the order with the text and the link. The line does not return on reloading, nor for another seller. If WhatsApp does not open, nothing is recorded.
3. The link opens the PDF without a session. With the id of the document instead, 404. Rejected or voided: 410 with «Esta boleta ya no es válida. Escríbele a la tienda.», and no button.
4. S/ 700.10 without document: its line, with **Emitir comprobante** on the web and «Emítela en la web.» in the app. After issuing by hand, the line goes away.
5. An order without chat uses «Celular»; without any number, «El pedido no tiene el celular del cliente.» and no button.
6. Delivered in the app: the block appears without leaving the screen. If it cannot be read, the order is shown without it.
7. A warehouse keeper gets 403 in the `GET` and in `handed-over`.
**Tests:** the integration titles `the shared link opens…`, `an id of a document does not open…`, `opening WhatsApp removes the line…` and `no log of issuing or of the link…`; `the send line disappears once handed over`; the web and mobile ones of lines and block; the E2E.
**Files:** modifies `app/routes/order-detail.tsx`, `app/routes.ts`, `app.ts`, `orders/presentation/order-view-saved.tsx`, `invoicing/presentation/{sale-document-card-json.ts,order-sale-document-actions.tsx,invoicing-texts.ts}`, `invoicing/sale-document-composition.ts`, `invoicing/infrastructure/{document-share-repository,invoicing-env}.ts`, the app's `order-detail-screen.tsx`; creates `orders/tax-document-recipient-composition.ts`, `invoicing/domain/document-share.ts`, `invoicing/application/{read-order-tax-document,open-shared-document}.ts`, `invoicing/presentation/{order-document-line.tsx,order-tax-document-routes.ts}`, `shared/contracts/order-tax-document.ts`, `app/routes/shared-document.ts`, the new app files of section 10 with their own translations, `tests/e2e/automatic-document.spec.ts`. Pattern: `app/routes/order-sale-documents-file.ts`, `orders/presentation/chat-send-link.ts`, `catalog/presentation/rate-limit.ts`.
**Review:** own — public access to a document, isolation, contract between web and mobile.
**Depends on:** T1, T3 (a voided document, the texts). Merges after T6.

### T6. What the chat leaves in the order

**Scope:** 5.9 with its simulated cases; `deliveredBy` in the order's contract; the delivered line with its origin in «Entrega», on web and app.
**Out of scope:** the origin of a dispatch (T7); issuing (T1).
**Acceptance criteria:**
1. «¿me das factura?» with an open order marks it; before any order, the one the chat creates next has it; with the setting off nothing is asked or written.
2. That order, delivered without RUC, ends `business_data_missing` with its notice, and no boleta.
3. The order says «Entregado el 14 dic, 10:05 · por un mensaje del cliente» on web; the app writes the date as the other lines of its «Entrega» card («Entregado el 14 de diciembre de 2026 a las 10:05 a. m. · por un mensaje del cliente»). Delivered on a screen, the date without an origin.
4. The lists of orders do not change.
**Tests:** `a factura asked before the order exists stays with the order the chat creates`; `a doubtful request for a factura counts as asked`; `the order says that a message of the buyer delivered it` (web, mobile).
**Files:** modifies `shared/contracts/orders.ts`, `orders/presentation/{order-json.ts,saved-delivery-card.tsx,order-saved-texts.ts}`, `orders/composition.ts`, `orders/application/apply-chat-message.ts`, `orders/application/reader/{stages,run-reading,load-reading-context,build-message-trace}.ts`, `orders/domain/reader/{readings,trace}.ts`, `reader/stages/intent/versions.ts`, `reader/runtime/stage-config-env.ts`, `apps/core/evals/cases/`, the app's `order-detail-delivery-card.tsx` and `order-detail-translations.ts`, and the orders of the tests that parse the contract, among them the app's `order-detail-screen.test.tsx`, shared with T5; creates `reader/stages/intent/invoice-request.v1.ts`. Pattern: T4's `reception.v1.ts`.
**Review:** own — it decides between boleta and factura, contract between web and mobile.
**Depends on:** T4.

### T7. Dispatch from the voucher

**Scope:** 5.10; columns and indexes of the voucher; `readImageText`, brought from M2 or built here (section 12); the reader of the courier's voucher; its variable; `shippedByVoucher` in the order's contract and its origin in «Entrega», on web and app.
**Out of scope:** other couriers; PDF; photos of the buyer.
**Before the real photos** everything but `shalom-voucher.ts` is built and tested, with a voucher reader of the tests. **After them**, the reader and its cases are added; if the document is not printed, the name with the agency decides.
**Without the photos** (founder, 2027-01-01): T7 goes into the pull request with `peruVoucherReaders` empty, so no photo is downloaded or read, no order changes and **Marcar enviado** stays manual. The pull request says that product criteria 12 to 16 are pending on Shalom's reading.

**To complete it**, from real vouchers and without touching the decision, the database or the screens:
1. Write the reading function, a `VoucherReader` (6), in `orders/infrastructure/countries/peru/shalom-voucher.ts`.
2. Add its entry, `{ courierCode: "shalom", read }`, to `peruVoucherReaders` in `voucher-readers.ts`, and give the integration test without readers (`with no courier's reader…`) an explicit empty list.
3. Add its cases (criterion 5), with names and documents changed: the photos do not enter Git.

**Acceptance criteria:**
1. Product criteria 12 to 16.
2. The voucher of #1042, marked by hand yesterday, does not mark #1050, and the seller is notified; if #1050 was created today, nothing happens; if #1042 was sent a month ago, #1050 is marked.
3. A chat without an order for that courier: the photo is not downloaded.
4. A photo whose reading times out: one attempt, `voucher_not_read`, no notice, and the buyer's next message is read right after.
5. With the text of about 10 real vouchers, number, date, and document or name with agency are read; with 20 product photos and payment captures, none is a voucher.
6. The order says «· por el voucher de Shalom» next to its dispatch, on web and app.
**Tests:** the unit titles of the voucher; the integration titles from `the seller's voucher…` to `a photo whose reading times out…`; `no log of a voucher carries its text or its number`; `the order says that a voucher shipped it`.
**Files:** modifies `apps/core/prisma/schema.prisma`, `orders/application/{apply-chat-message,chat-message-handler}.ts`, `orders/composition.ts`, `orders/domain/{chat-message-outcome,seller-notice}.ts`, `orders/infrastructure/{buyer-orders-repository,chat-message-limits-env}.ts`, `orders/presentation/{seller-notice-texts.ts,order-json.ts,saved-delivery-card.tsx,order-saved-texts.ts}`, `shared/contracts/orders.ts`, the app's `order-detail-delivery-card.tsx` and `order-detail-translations.ts`, `shared/images/index.ts`, `package.json`, lockfile, `pnpm-workspace.yaml`; brings or creates the two files of the photo text; creates `orders/domain/shipment-voucher.ts`, `orders/application/read-shipment-voucher.ts`, `orders/infrastructure/countries/peru/{voucher-readers,shalom-voucher}.ts`, the migrations. Pattern: `courier-upload-files/infrastructure/countries/peru/formats.ts`, `application/fulfill-order.ts`.
**Review:** own — stock through an irreversible mark, concurrency, new dependency.
**Depends on:** T6. It does not wait for M2 nor, to merge, for the founder's photos.

### T8. Automatic send of the PDF

**Scope:** 5.11; the columns, indexes and function of the send; the kind `document` in `OutgoingMessage` and in the provider's adapter; the other lines of the send.
**Out of scope:** another port, templates, repeating a send.
**Acceptance criteria:**
1. Product criteria 22, 23 and 25.
2. The seller handed it over before «Emitida»: Yoyos sends nothing.
3. No answer in time: «No sabemos si le llegó. Revisa el chat.», not repeated, counted once.
4. The month's limit was reached: «No pudimos enviársela.» and, if nobody was acting, the notice.
5. The event is lost: the minute job sends it, once.
6. Without this task, the others pass their checks without a change.
**Tests:** the T8 titles, with the fake server of M4.
**Files:** modifies `apps/core/prisma/schema.prisma`, `invoicing/application/{note-verdict,events}.ts`, `invoicing/domain/document-share.ts`, `invoicing/infrastructure/document-share-repository.ts`, `invoicing/presentation/invoicing-texts.ts`, `messaging-connection/domain/outgoing-message.ts`, `messaging-connection/infrastructure/meta/send-message.ts`, `composition/{invoicing-event-handlers,scheduled-jobs}.ts`, the app's translations of the document; creates `invoicing/application/send-issued-document.ts` and its migration. Pattern: M4's `send-provider-message.ts`.
**Review:** own — external integration, idempotency.
**Depends on:** T5; **M4 in `main`**. If it is not there when the rest ends, T8 leaves this pull request and becomes its own.

**Implementation notes:** the minute job looks for due sends, so `SaleDocumentShare.sendDueAt` needs two partial indexes where the send is due and not settled, the pair of `OrderDocumentRequest`: `(companyId, sendDueAt)` for one company and `(sendDueAt, companyId)` for the list of companies. Publish at most 50 per company in each run, oldest first.

### T9. Reader fixes after the evaluation

**Scope:** what the first paid evaluation of receptions and facturas showed (5.8, 5.9). No record marked an order wrongly; the failures were doubts nobody was told, clear receptions missed, and generic notices.
**Out of scope:** the reading of products; new outcomes, notices or versions. The two blocks and `confirmReception` are edited in place, because they never reached `main`.
**What changes:**
- Instructions of `reception-v1`, `confirmReception` and `invoice-request-v1`, with general rules and no sentence of a case.
- `applyChatMessage`: one notice for one doubt (5.8). The plan of an automatic reply holds the link back for that message.
- Cases: a reception with a purchase expects the new order and its notice, as `message-to-order.md` says of a closed order; a message that asks for nothing accepts `not_sales` besides `no_intent`, as both are silent. New cases guard the wider rules: a change, a return, a missing unit, another purchase at the shop, and a doubtful or damaged delivery with a purchase.
**Acceptance criteria:**
1. Product criteria of the reception: in doubt nothing is marked and the seller is told.
2. A message that may hold a purchase is never silenced by a doubt of the delivery already told.
3. The evaluation, with the founder's yes, still marks no order wrongly.
**Tests:** `a message nobody can tell is told as a doubt of the delivery, and as any other doubt once that was told or the order is delivered`; `a delivery without stock does not hide that the rest of the message was not understood`; `a message nobody can tell, told as a doubt of the delivery, takes the link away`; the reception with a purchase; the model text of `confirmReception`; no instruction repeats a case.
**Depends on:** T4, T6.

### Final verification

1. Core with the fake provider and simulated AI: the product's criteria 1 to 11, 17 to 21, 24, 26, 27 and 28, on web and on the Android emulator with the new APK, with captures. 12 to 16 with the real photos; 22, 23 and the automatic part of 25 with T8.
2. Setting on, worker stopped, order delivered, worker started: one boleta.
3. Notices on the emulator with administrator, seller and warehouse keeper.
4. Memory of the worker with ten voucher photos in a row.
5. With the founder's yes, the paid evaluation: no wrong «Entregado».

Results go in the pull request description, with the criteria that stay unmet.

## 17. Open items and questions

No open questions.

### Questions decided by the review gate

To be confirmed by the founder in the final pull request.

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| 1. A document voided by hand in the provider's panel after SUNAT accepted it is never known by Yoyos, and its link keeps giving the PDF. How is it closed? | `pnpm tax-documents:check` also accepts an accepted document, and whoever voids it runs it once (5.4, T3) | Design reviewer, approved by the coordinator | The command exists and already runs the manual check, and the domain already accepts a new answer of SUNAT on an issued document: the change is small. Yoyos voids by hand, so whoever voids can run it | Looking up every accepted document of the last days again: calls to the provider for every document. Leaving it for the voiding task: the buyer could open a voided boleta, against the product |
| 2. The founder's real vouchers may not arrive before the rest is ready. What happens to the dispatch from the voucher? | T7 goes in without a reading of any courier: no voucher is read, **Marcar enviado** stays manual and product criteria 12 to 16 are pending on Shalom's reading (T7) | Founder, 2027-01-01 | Issuing must not wait for photos without a date | Waiting for the photos with the whole pull request, or leaving all of T7 out of it |

**Decided unless objected,** accepted by the review gate:

- The setting is a date in the business. An order is eligible only if it was delivered with it on, and that is written with the delivery.
- Retries: one per minute, up to 10 minutes from the first failure, adjustable per environment.
- Whoever completes the order last decides whether the seller is asked to send the boleta: a delivery on a screen that an automatic payment completes hours later does ask.
- A payment voided in the seconds before the issue leaves the order waiting for its next full payment, not lost.
- The link is at the app's address, not the store's, and has its own random id. The id of the document does not open it.
- «Envía la boleta» goes out when the document is «Emitida», not when it is created, so nobody sends one that is refused at once.
- The notice of a rejection, with the setting on, covers also the documents issued by hand.
- If the seller already opened WhatsApp with **Enviar boleta**, Yoyos does not send the PDF by itself.
- The second reading of a reception is one more call of the AI, only when the first says «received».
- The voucher is read with the free text reader, without AI, and only once: if the reading times out, the photo is left aside without a notice.
- The order's contract changes in place: an app installed before cannot read an order until it has the new APK.
- The kinds of notice of Modo ahorro enter with their file, unused until that branch lands.
- The photos of real vouchers do not enter Git.

**Open items**

- **For the coordinator:** send T0's reviewed commit to Modo ahorro, then T2's; tell T7 whether M2 is merged, with its commit, or that T7 builds the photo reading and Modo ahorro takes it.
- **For the founder:** about 10 real voucher photos; the yes to the paid evaluation (US$ 0.30); the new APK on the phones when this is deployed.
- **Deferred with real risk, from the product:** voiding and credit notes, and undoing «Enviado» or «Entregado». Each is its own task if the founder asks for it.
