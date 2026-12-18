# Own boleta and factura PDF with background delivery to the provider: technical design

**Status:** design closed, pending implementation. Approved by the architecture review gate in round 3 (18/12/2026). No questions were asked; the routine decisions in section 2 and the gate's record in section 17 are for the founder to confirm in the final pull request. Based on `docs/drafts/facturaci-n-electr-nica-voucher-propio-d.md`. Base: branch `facturaci-n-electr-nica-voucher-propio-d` at `f09afdfe`.

## 1. Technical goal

Issuing becomes one short transaction: under the order row lock core checks the rules, takes the series number, stores the document with its frozen copy as `queued` and answers. That row is the outbox. After commit core publishes `electronic_receipt_created` and a worker handler sends the document to the provider. The event job system is the retrier of sends: the handler is retried by pg-boss at most 3 times and then stops sending. The every-minute `check-electronic-receipts` job looks up `unconfirmed` rows until there is a verdict, with no time limit, and only publishes the event again for a `queued` row that is due (a lost publication, or a resend after an identifiable «not found»); it never sends. Every new document prints a PDF that core draws from the frozen copy, plus the hash and QR once the provider returns them. Documents issued before this change keep streaming the provider's PDF.

```text
web: Emitir boleta ──► issueReceipt (Tx: order FOR UPDATE, rules, number, insert queued, receiptLock in_doubt) ──► commit
                         │                                                    └─► answer card { status: queued }
                         └─ after commit: publishEvent("electronic_receipt_created")      browser GET …/receipt/:id/pdf ─► drawReceiptPdf(document, stamp=null)
worker: send-electronic-receipt handler ─┐
worker: check-electronic-receipts (cron) ┴─► claim ─► queued (cron): defer + publish the event again, no send
                                                     queued (handler): markSending (→ unconfirmed, lastSentAt) ─► send ─► conditional write
                                                     unconfirmed: lookup ─► conditional write          (no transaction open during HTTP)
                                              sending (unconfirmed) ─► issued | rejected | unconfirmed (no verdict, or verdict not writable) | queued (certainly not received)
                                              unconfirmed ─► issued | rejected | queued (identifiable «not found» ≥ 10 min after lastSentAt) | unconfirmed
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Outbox | The `ElectronicReceipt` row in status `queued` with `nextCheckAt = requestedAt` is the outbox, written in the issue transaction. No separate outbox table: the row already holds everything a send needs (the frozen `document`), its due time and its claim. |
| Immediate send | After commit the issue publishes `electronic_receipt_created { companyId, receiptId }`. Handler `send-electronic-receipt` (worker) claims the row and sends it. A failed publication is logged and the issue still answers success: the row is already due, so the next cron run publishes the event again within a minute. |
| Retrier (T4, founder 2026-12-18) | Sends are retried by the event job system: the handler has the pg-boss policy `retries: 3`, `retryDelaySeconds: 5`, exponential backoff, `expireInSeconds: 60`, concurrency 4 (initial values, adjustable). A send that certainly did not reach the provider (`not_reached`, `token_refused`: the row is back to `queued`) or that could not start (`PERSISTENCE_UNAVAILABLE` before `markSending`, with the claim released) fails the attempt with `err({ retryable: true })`. Any other outcome (`issued`, `rejected`, `unconfirmed`, `deferred`, not claimable) completes the job: the lookups own it from there. Only sends count as attempts. The `check-electronic-receipts` job (every minute, 45 s budget, lease claims, company rotation) never sends: for a due `queued` row it moves `nextCheckAt` to the next delivery interval and publishes the event again (a new job with its own 3 retries); this covers a publication lost after commit and the resend after an identifiable «not found». |
| End of sends | The attempt with `context.attempt = retries + 1` that still ends `queued` writes `nextCheckAt = null` on the row and logs one error `electronic_receipt_send_given_up`, then fails the job permanently (`retryable: false`). **Marker: a `queued` row with `nextCheckAt = null`**, chosen because no existing path leaves a `queued` row without a due time, the due-check index and the claim already skip rows with a null `nextCheckAt` (so no code can send it again), and it needs no migration. `isOverdue` is true for it at once (`isSendGivenUp`), so the card's existing `overdue` notice shows right away; no new state, no button (Comprobar ahora does not apply to `queued`). Jorge resolves it by hand. |
| Cadence of `queued` and `unconfirmed` | Every 5 min while the document is younger than 24 h, then hourly, with no end (initial values, adjustable: `INVOICING_DELIVERY_FAST_SECONDS` 300, `INVOICING_DELIVERY_FAST_WINDOW_SECONDS` 86 400, `INVOICING_DELIVERY_SLOW_SECONDS` 3 600). For `unconfirmed` it is the lookup cadence; for `queued` it is the pause before the cron publishes the event again while a job may still be running. It replaces the `INVOICING_UNCONFIRMED_*` variables and the 24-hour give-up. SUNAT and XML cadences stay as today. |
| Resend guard | Before the HTTP call the send moves the row `queued → unconfirmed` and sets `lastSentAt` (`markSending`, one conditional statement that keeps the claim). From then on the row says what is true, «a send may have reached the provider», so every path that loses the verdict leaves it `unconfirmed`: a worker death after the call, a verdict that cannot be written, an order row held past its lock timeout. An `unconfirmed` row is only ever looked up. It goes back to `queued` in exactly two cases: the outcome proves the provider never received the request (`not_reached`, `token_refused`; `lastSentAt` is put back to its previous value), or a lookup gives an identifiable «not found» at least `INVOICING_NOT_FOUND_GRACE_SECONDS` (600, unchanged) after `lastSentAt`. There is no exception: nothing is ever resent without one of the two. While the send is in flight (up to 22 s, normally under 2 s) a card refresh may read «sin confirmar», which is true at that moment. |
| Verdict write | The send waits for the order row with `lockTimeoutMs` 1000 (no `SKIP LOCKED`), because it holds a verdict the provider will not give again by a send. If the lock still times out, the row stays `unconfirmed` (already written by `markSending`, lock `in_doubt`, no order row needed), due again in one minute, and the next pass looks it up and records the verdict. |
| «Number already used» | When `lastSentAt` was null before `markSending` (first real send) → `rejected`, `duplicate_number`. Otherwise → stays `unconfirmed`, the lookup decides. |
| One document per order | Checked under the order row lock in the issue transaction by reading any receipt of the order, whatever its status. A receipt found with the request's own `receiptId` is a replay and is returned as stored (the «Verificando…» retry racing its first request); any other one is `ORDER_HAS_RECEIPT`. Backstops: the live partial unique index (now with `queued`) and a new partial unique index on `(companyId, orderId) WHERE "pdfSource" = 'own'`. Legacy orders with several attempts stay valid. |
| `Order.receiptLock` | Unchanged shape and contract: `in_doubt` for `queued` and `unconfirmed`, `issued` for `issued`, `null` for `rejected`. The «one per order» rule no longer reads it. Mobile keeps parsing `{ status: "issued" \| "in_doubt" }`. |
| Cancelled order | `canIssue` refuses a cancelled order with `ORDER_CANCELLED` (409). The preview refuses it too. |
| Which PDF | New column `pdfSource` (`own` \| `provider`). Legacy rows are `provider` and keep streaming the provider's link. New rows are `own` and are drawn on each download. |
| PDF storage | Not stored. It is drawn from the frozen `document`, the current totals and the provider stamp (hash) each time. Reason: the inputs never change after the stamp, and drawing an A4 with pdfkit takes milliseconds. |
| PDF drawing | pdfkit with the bundled Inter font, following `dispatch-labels/infrastructure/label-pdf.ts`. The layout, legal texts, amount in words and QR content are Peru's and live in `infrastructure/countries/peru/receipt-pdf/`. The application only knows the port `drawReceiptPdf`. |
| QR content | Built by the Peru module from the document and the provider's hash in SUNAT's printed-representation format (`RUC|type|series|number|IGV|total|date|buyer doc type|buyer doc number|hash`), drawn with `qrcode`. The provider's `qr` field is not used. Reason: it is independent of the provider's undocumented `qr` shape. |
| Amount in words | Drawn by the Peru module from the stored total («ochenta y nueve con 00/100 soles»), available before the provider answers. The provider's `amountInWords` is not used. |
| Issuer copy | The frozen `document.issuer` gains `tradeName` and `address`. The migration backfills both for legacy rows from the company's current fiscal profile so one stored schema parses every row. Legacy rows never draw a PDF. |
| Legacy `pending` | The migration turns it into `unconfirmed` (`unconfirmedAt` = migration time, `lastSentAt = requestedAt`, `nextCheckAt` = now). Legacy `unconfirmed` rows whose checks had stopped are due again. Reason: the product keeps «Sin confirmar» lookups going until a verdict. |
| Legacy `not_registered` rejection | It stays as a stored reason for old rows and shows the «SUNAT no aceptó…» notice. New documents never get it: a definitive «not found» now requeues. Assumption: the founder accepts the generic data-refused text for these few old rows. |
| Number mismatch (A1, A-v2-2) | It no longer stops the checks. The document stays `unconfirmed`, is looked up at the delivery cadence, and appears in the 24-hour error log. |
| 24-hour warning | `overdue` is computed when the card is read: `queued` or `unconfirmed` and `now − requestedAt ≥ INVOICING_OVERDUE_AFTER_SECONDS` (86 400, adjustable). One error log per document, guarded by the new column `overdueLoggedAt`. |
| Production data | Kept. The founder stated on 2026-12-18 that issued receipts exist in production. This overrides the repository memory of 2026-10-26 («no production data»), so the migration converts rows in place and deletes nothing. |
| Synchronous send | Removed from the request together with its budget (`INVOICING_REQUEST_BUDGET_MS`, `INVOICING_TX2_RESERVE_MS`, `INVOICING_PENDING_RECOVERY_SECONDS`), the number give-back and the attempt deletion. `INVOICING_SEND_TIMEOUT_MS` (22 s) bounds the background send. |
| Error code rename | `RECEIPT_ALREADY_LIVE` becomes `ORDER_HAS_RECEIPT` (409), because a rejected document also counts. Web-only contract. |
| Deferred with real risk (flagged by the product draft) | Issuing a replacement through Yoyos after a rejection; alerts on failures (observability task); credit notes, voiding and the daily summary. No Todoist task exists for the first one. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Receipt state machine (`pending`, `unconfirmed`, `issued`, `rejected`), `Cadence`, `nextCheckAt`, `isStuckPending`, `stopChecks` | `apps/core/src/features/invoicing/domain/receipt.ts` | Modified: `pending` → `queued`, the delivery cadence has no end, new transitions |
| `ReceiptDocument` (frozen copy: kind, series, number, issuedOn, issuer `{ taxId, legalName, establishmentCode }`, buyer, lines with `unit`, totals, currency, payment) | `domain/receipt.ts` | Modified: issuer gains `tradeName`, `address` |
| `canIssue(order)`: refuses on `receiptLock !== null` and zero total; cancellation never blocks | `domain/issue-rules.ts` | Modified |
| `issueReceipt`: Tx1 (rules, number, pending insert, lock), synchronous send, Tx2, XML within a 28 s budget | `application/issue-receipt.ts` | Rewritten to the single transaction plus publication |
| `checkReceipt`: claim, lookup outside a transaction, conditional write, order row only when the lock changes, XML step | `application/check-receipt.ts` | Modified: requeue on «not found», no stop, `queued` delegated to the send |
| `runDueReceiptChecks`: company rotation, lease claims, 45/52 s budget | `application/run-due-receipt-checks.ts` | Modified: dispatches by status, counts sends |
| `downloadReceiptFile`: XML from the stored copy, PDF streamed from the provider link (`not_issued` without one) | `application/download-receipt-file.ts` | Modified: `own` draws the PDF |
| `readOrderReceipt` / `readReceiptCard`: latest attempt row, `blocking`, `isLive` | `application/read-order-receipt.ts` | Modified: the latest row is the order's document, `overdue`, `cancelled` block |
| `ReceiptProvider` port (`send`, `lookup`, `openFile`, `fetchXml`) and the `SendOutcome` / `LookupOutcome` unions | `application/receipt-provider.ts`, `application/provider-outcomes.ts` | `ReceiptProvider` reused unchanged; `provider-outcomes.ts` gains the `duplicate_on_resend` stage and the send's verdict stages used by the logs (T2); the v2 and v3 adapters are untouched |
| `ReceiptStoreOps` (`findReceipt`, `takeNextNumber`, `returnNumber`, `insertPendingReceipt`, `saveReceiptOutcome`, `deleteReceipt`) | `application/receipt-store.ts`, `infrastructure/receipt-repository.ts`, `receipt-rows.ts` | Modified: `returnNumber` and `deleteReceipt` removed, `findOrderReceiptId` added |
| `claimNextDueReceipt`, `claimReceipt` (lease `checkClaimedUntil`) | `infrastructure/receipt-checks-repository.ts` | Reused, plus `claimQueuedReceipt` and `markSending` |
| `ElectronicReceipt` table, CHECKs, `ElectronicReceipt_live_order_key` (`pending`, `issued`, `unconfirmed`), `ElectronicReceipt_due_check_idx` | `prisma/schema.prisma`, `prisma/migrations/20261201055624_add_electronic_invoicing` | Modified by a new migration |
| Job `check-electronic-receipts`, `receiptChecksPolicy` | `src/composition/scheduled-jobs.ts`, `receipt-composition.ts` | Reused |
| Event bus (pg-boss, after-commit `publishEvent`, `defineEventHandler`) | `src/shared/events/`, `src/composition/event-handlers.ts` | Reused for one new event |
| pdfkit 0.20, qrcode 1.5, Inter fonts in `assets/fonts` | `apps/core/package.json`, `dispatch-labels/infrastructure/label-pdf.ts` | Reused |
| Card JSON (`attempt`, `canIssueAgain`, `checksStopped`, statuses incl. `pending`) and error statuses | `presentation/receipt-card-json.ts` | Modified |
| Header button, info line, notices, refresh; issue dialog | `presentation/order-receipt-actions.tsx`, `presentation/issue-receipt-dialog.tsx`, `presentation/invoicing-texts.ts`, `presentation/receipt-client.ts` | Modified |
| Web cancel and save texts (`cancelIssued`, `cancelInDoubt`) | `src/features/orders/presentation/receipt-lock-text.ts`, `invoicing-texts.ts` | Modified: one text |
| Mobile cancel line (`receiptIssued`, `receiptInDoubt` chosen by `receiptLock.status`) | `apps/mobile/src/features/orders/presentation/order-detail-screen.tsx:486`, `order-detail-translations.ts` | Modified: one text |
| `receiptLock` in the order contract | `shared/contracts/orders.ts:164` | Unchanged |
| Routes `orders/:orderId/receipt`, `…/receipt/check`, `…/receipt/:receiptId/:file` | `apps/core/app/routes/order-receipt.ts`, `order-receipt-check.ts`, `order-receipt-file.ts` | Modified only in the codes and the card they answer |

## 4. Gaps this design closes

1. Issuing waits for the provider, up to 28 s (§5.1, §11).
2. There is no state for a document that exists in Yoyos but that the provider does not have yet, and nothing sends it later (§5.2, §6).
3. A document whose send failed before reaching the provider is deleted and its number given back, so the seller has nothing to print (§5.1, §5.2).
4. «Sin confirmar» never resends: a definitive «not found» rejects it and checks give up after 24 hours (§5.3).
5. A rejected receipt frees the order, and a cancelled order can be issued (§5.1, §6.3).
6. The PDF is only the provider's and needs a provider link (§5.5, §12).
7. The frozen copy lacks the issuer's trade name and fiscal address the printed document needs (§6.1, §7).
8. Nothing warns the seller or logs a document still without verdict after 24 hours (§5.2, §5.4, §13).
9. Legacy `pending` rows and stopped `unconfirmed` rows must fit the new rules (§7).
10. The web and mobile cancel and save texts depend on «in doubt» vs «issued» (§10).

## 5. Use cases

### 5.1 `issueReceipt` (invoicing, rewritten)

- **input:** `IssueReceiptInput = Readonly<{ receiptId: ReceiptId; orderId: OrderId; receiptKind: ReceiptKind; buyer: unknown; expectedDigest: string }>` (unchanged).
- **access:** `SellerAccess` (`{ companyId, userId, country }`, unchanged).
- **deps:**

```ts
export type IssueReceiptDeps = Readonly<{
  countryOf: (country: string) => InvoicingCountryRules | null;
  transaction: <T>(companyId: string, work: () => Promise<Result<T, IssueReceiptError>>) => Promise<Result<T, IssueReceiptError>>; // lock 2000 ms, statement 3000 ms
  findFiscalProfile: (companyId: string, rules: InvoicingCountryRules) => Promise<Result<FiscalProfileView | null, PersistenceUnavailable | InvalidStoredData>>;
  findReceipt: ReceiptStoreOps["findReceipt"];
  findOrderForReceipt: (orderId: OrderId) => Promise<Result<OrderForReceipt | null, PersistenceUnavailable | InvalidStoredData>>; // FOR UPDATE
  findOrderReceiptId: (orderId: OrderId) => Promise<Result<ReceiptId | null, PersistenceUnavailable>>; // any status
  takeNextNumber: ReceiptStoreOps["takeNextNumber"];
  insertQueuedReceipt: (receipt: QueuedReceipt, document: ReceiptDocument) => Promise<Result<null, PersistenceUnavailable | ReceiptCode>>;
  setReceiptLock: (orderId: OrderId, lock: ReceiptLock | null) => Promise<Result<null, PersistenceUnavailable>>;
  publishReceiptCreated: (payload: Readonly<{ companyId: string; receiptId: ReceiptId }>) => Promise<Result<null, Readonly<{ code: "EVENT_NOT_PUBLISHED"; message: string }>>>;
  sha256Hex: (text: string) => string;
  cadence: Cadence;
  log: InvoicingLog;
  clock: () => Date;
}>;
```

- **output:** `ReceiptWithDocument` (the stored `queued` receipt, or the stored one in any status on a replay).
- **errors:** `INVOICING_UNAVAILABLE`, `PERSISTENCE_UNAVAILABLE`, `INVALID_STORED_DATA`, `INVALID_BUYER` (country rules), `PROFILE_INCOMPLETE`, `TOKEN_REFUSED` (not connected), `ORDER_NOT_FOUND`, `ORDER_HAS_RECEIPT`, `ORDER_CANCELLED`, `NOTHING_TO_INVOICE`, `ORDER_CHANGED` (with the fresh preview), `RECEIPT_ID_CONFLICT`. `PROVIDER_UNREACHABLE` disappears.
- **flow:**
  1. Country rules, else `INVOICING_UNAVAILABLE`. The buyer's shape is parsed without I/O.
  2. Read the fiscal profile; `null` → `PROFILE_INCOMPLETE`.
  3. Replay: `findReceipt(receiptId)`. Found for this order → return it in whatever status. Found for another order → `RECEIPT_ID_CONFLICT`.
  4. Profile not connected → info log `electronic_receipt_not_connected`, `TOKEN_REFUSED`. Nothing is numbered.
  5. Transaction under the order row lock: `findOrderForReceipt` → `findOrderReceiptId` → if the found id equals `input.receiptId`, it is a replay that raced its first request: commit nothing, re-read it with `findReceipt` after the transaction and return it → `canIssue(order, existing)` (has receipt → cancelled → nothing to invoice) → preview and digest compare → buyer with the order total → `takeNextNumber` → build the `ReceiptDocument` with issuer `{ taxId, legalName, tradeName, address, establishmentCode }` → `startReceipt` (`queued`, `nextCheckAt = requestedAt`, `lastSentAt = null`) → `insertQueuedReceipt` (`pdfSource = 'own'`) → `setReceiptLock(in_doubt)`.
  6. After commit: info log `electronic_receipt_created`, then `publishReceiptCreated`. A failure logs warn `electronic_receipt_delivery_not_published` and does not change the answer.
  7. Return the stored receipt and document.

### 5.2 `sendQueuedReceipt` (invoicing, new: `application/send-queued-receipt.ts`)

Sends one claimed `queued` document. Used by the event handler and by the scheduled run.

- **input:** `Readonly<{ companyId: string; receipt: QueuedReceipt; trigger: "created" | "scheduled" }>` (the receipt as claimed, without its document).
- **access:** none beyond the company: it runs in the worker under `withTenantIsolation(companyId)`.
- **deps:**

```ts
export type SendQueuedReceiptDeps = Readonly<{
  findReceipt: ReceiptStoreOps["findReceipt"];                       // loads the frozen document
  /** queued → unconfirmed with lastSentAt and unconfirmedAt, in one conditional statement (WHERE status = 'queued'); keeps the claim. False when the row is no longer queued. */
  markSending: (sending: UnconfirmedReceipt) => Promise<Result<boolean, PersistenceUnavailable>>;
  sendReceipt: ReceiptProvider["send"];
  transaction: <T>(companyId: string, work: () => Promise<Result<T, PersistenceUnavailable>>) => Promise<Result<T, PersistenceUnavailable>>; // lock 1000, statement 1000, timer 3000 ms
  lockOrderReceiptLock: (orderId: OrderId, options: Readonly<{ skipLocked: false }>) => Promise<Result<ReceiptLock | null, PersistenceUnavailable | InvalidStoredData>>; // waits up to lockTimeoutMs
  setReceiptLock: (orderId: OrderId, lock: ReceiptLock | null) => Promise<Result<null, PersistenceUnavailable>>;
  saveCheckResult: CheckReceiptDeps["saveCheckResult"];             // conditional on expected status and lastSentAt, clears the claim
  deferCheck: CheckReceiptDeps["deferCheck"];
  storeReceiptXml: (receipt: IssuedReceipt, trigger: XmlTrigger, signal: AbortSignal) => Promise<Result<IssuedReceipt, XmlUnavailable>>;
  signalAfter: (ms: number) => AbortSignal;
  limits: Readonly<{ sendTimeoutMs: number; xmlFetchTimeoutMs: number; lockedDeferMs: number; overdueAfterMs: number }>;
  cadence: Cadence;
  log: InvoicingLog;
  clock: () => Date;
}>;
```

- **output:** `CheckSummary` (`resolved` | `updated` | `deferred` | `unchanged`), the type the run already counts.
- **errors:** `PERSISTENCE_UNAVAILABLE`, `INVALID_STORED_DATA`, `RECEIPT_NOT_FOUND`.
- **flow:**
  1. Load the document (`findReceipt`). Keep `previousSentAt = receipt.lastSentAt`.
  2. `startSending(receipt, now)` (pure) gives the `unconfirmed` row with `lastSentAt = now`; `markSending` writes it. `false` (no longer `queued`) → log `electronic_receipt_send_skipped` (`reason: "not_queued"`) and `unchanged`. A failure writing it → nothing is sent; the claim's lease ends and the row is due again as `queued`.
  3. `sendReceipt(companyId, document, signal ∧ signalAfter(sendTimeoutMs))`, with no transaction open. From here on the row is `unconfirmed`: if the worker dies, it is looked up, never resent.
  4. Decide with the domain (`applySendOutcome(sending, outcome, previousSentAt, now, cadence)`, pure):
     - `issued` → `issued` with the provider record and the tax authority answer.
     - `rejected` (`provider_rejected`, `tax_authority_rejected`) → `rejected`.
     - `rejected` `duplicate_number` → `rejected` when `previousSentAt === null`; otherwise stays `unconfirmed` (stage `duplicate_on_resend`).
     - `unknown` (deadline, cut, HTTP status, unreadable body, number mismatch) → stays `unconfirmed`, rescheduled at the delivery cadence.
     - `not_reached`, `token_refused` → back to `queued`, `lastSentAt = previousSentAt`, `nextCheckAt` at the delivery cadence. The only path from a send back to `queued`, and only because the request provably never reached the provider.
     - With every result that stays `queued` or `unconfirmed`: `noteOverdue` (when `overdueLoggedAt` is null and `now − requestedAt ≥ overdueAfterMs`, set it and log error `electronic_receipt_overdue`).
  5. One transaction. When the order lock changes (`→ issued`, `→ rejected`), take the order row waiting up to `lockTimeoutMs` (1000 ms). Then `saveCheckResult({ receipt: next, expected: ["unconfirmed"], lastSentAt: sending.lastSentAt })`, which applies only to this send's row; `false` → `unchanged`. Then `setReceiptLock`. `unconfirmed → queued` and `unconfirmed → unconfirmed` keep `in_doubt` and take no order row.
  6. When the transaction fails (the order row still held after its lock timeout, or the database), the verdict is not written. The row is already `unconfirmed`, so `deferCheck(id, now + lockedDeferMs)` and the next pass looks it up (outcomes in §9). Log `electronic_receipt_result_not_saved` and return `deferred`. If even `deferCheck` fails, the lease ends and the row, `unconfirmed`, is looked up at its due time.
  7. When the result is `issued`, run the XML step as the check does today (`storeReceiptXml`, trigger `send`).
  8. Log per §13 and return.

### 5.3 `checkReceipt` (invoicing, modified)

Exact changes:

- A claimed `queued` receipt is not handled here: `runDueReceiptChecks.checkClaimed` dispatches it to `sendQueuedReceipt`. **Comprobar ahora** on a `queued` one answers `NOTHING_TO_CHECK`.
- `isStuckPending` and the `pending` branch disappear.
- `not_found` on an `unconfirmed` receipt: when `now − lastSentAt ≥ notFoundGraceMs`, `requeue(receipt, now)` → `queued`, `nextCheckAt = now` (the next run sends it with the same series and number). Otherwise it is inconclusive and rescheduled. An `issued` receipt that the provider does not show is still inconclusive.
- `unknown` with stage `number_mismatch` reschedules instead of stopping.
- The same overdue rule as in 5.2 runs for `unconfirmed`.
- Rejected reason `not_registered` is no longer produced.

### 5.4 `runDueReceiptChecks` (invoicing, modified)

- A claimed `queued` row goes to `republishClaimed` (dependency): `deferCheck(id, nextCheckAt(receipt, now))` releases the claim and pushes the due time, then `publishReceiptCreated` publishes the event again. A failed publication is logged (`electronic_receipt_delivery_not_published`) and the row is due again at its next interval. Any other status → `checkReceipt`. The cron never calls `sendQueuedReceipt`.
- `ChecksRunOutput.sent` counts the events published again. The rest is unchanged.

### 5.5 `downloadReceiptFile` (invoicing, modified)

- New dep `drawReceiptPdf: (input: Readonly<{ document: ReceiptDocument; totals: ReceiptTotals; stamp: Readonly<{ hash: string }> | null }>) => Promise<Result<Uint8Array, Readonly<{ code: "PDF_RENDER_FAILED"; message: string }>>>`, supplied by the composition from the company's country.
- `file = "pdf"` and `pdfSource = "own"`: draw it in any status. `stamp` is the provider record's hash when the receipt has one: `issued`, or `rejected` after it was issued. `totals` are the receipt's current totals, which the signed XML may have adjusted. Answer `{ kind: "pdf", filename: "B001-124.pdf", body, contentType: "application/pdf" }`.
- `pdfSource = "provider"`: unchanged (stream, `not_issued` without a link).
- XML: unchanged.

### 5.6 `readOrderReceipt` / `readReceiptCard` (invoicing, modified)

- The latest row of the order is its document. Since one document per order is enforced, the latest row is always the only `own` one, and for a legacy order the one the header already showed.
- `OrderReceiptCard` becomes `unavailable` | `no_profile` | `none { blocking: "nothing_to_invoice" | "cancelled" | null }` | `receipt { receipt: ReceiptCardRow; overdue: boolean }`.
- `ReceiptCardRow` gains `issuedAt` for rejected rows (`afterIssue`) and drops nothing else. `overdue` uses the injected `clock`.
- The refresh of a row that exists never reads the order: any document blocks issuing.

### 5.7 `previewReceipt` (invoicing, modified)

`canIssue(order, existing)` with the same rules as the issue, so the dialog sees `ORDER_CANCELLED` and `ORDER_HAS_RECEIPT` before **Emitir**.

### 5.8 Event handler `send-electronic-receipt` (invoicing composition, new)

`electronic_receipt_created { companyId, receiptId }` → `claimQueuedReceipt(receiptId, now, now + claimLease)` (an UPDATE that sets the lease only while the row is `queued` and unclaimed) → `null` logs info `electronic_receipt_send_skipped` (`reason: "not_claimable"`: another job holds it, or it was sent already) and completes the job → `sendQueuedReceipt(trigger "created")`. Outcome mapping (`sendOutcomeToHandlerResult`, pure): a `queued` row after the send (certainly not reached) and `PERSISTENCE_UNAVAILABLE` from the send (the handler first releases the claim) → `err({ retryable: true })`, unless `attempt >= retries + 1`: then the handler writes `nextCheckAt = null`, logs `electronic_receipt_send_given_up` and answers `err({ retryable: false })`; everything else → `ok`. `PERSISTENCE_UNAVAILABLE` on the claim logs `electronic_receipt_send_skipped` (`reason: "claim_failed"`) and answers `err({ retryable: true })` (nothing was sent), with the same last-attempt rule.

## 6. Domain and typing

### 6.1 Types

```ts
// domain/receipt.ts
type ReceiptBase = Readonly<{ id; companyId; orderId; receiptKind; series; number; requestedAt: Date; totals: ReceiptTotals; amountsCheck: AmountsCheck | null;
  nextCheckAt: Date | null; lastSentAt: Date | null; overdueLoggedAt: Date | null; pdfSource: PdfSource }>;
export type PdfSource = "own" | "provider";             // which PDF prints: drawn by Yoyos, or the provider's link (documents before this change)
export type QueuedReceipt = ReceiptBase & Readonly<{ status: "queued" }>;   // replaces PendingReceipt
export type UnconfirmedReceipt = ReceiptBase & Readonly<{ status: "unconfirmed"; unconfirmedAt: Date }>;
export type IssuedReceipt = …;   // unchanged
export type RejectedReceipt = ReceiptBase & Readonly<{ status: "rejected"; rejectedAt: Date; issuedAt: Date | null; reason: RejectionReason; providerMessage: string | null; provider: ProviderRecord | null }>;
export type Receipt = QueuedReceipt | UnconfirmedReceipt | IssuedReceipt | RejectedReceipt;

export type ReceiptDocument = Readonly<{ …; issuer: Readonly<{ taxId: TaxId; legalName: string; tradeName: string | null; address: string; establishmentCode: EstablishmentCode }>; … }>;

export type Cadence = Readonly<{
  deliveryFastEveryMs: number; deliveryFastForMs: number; deliverySlowEveryMs: number;     // queued and unconfirmed, no end
  taxAuthorityFirstMs; taxAuthorityEveryMs; taxAuthorityUntilMs; xmlFastEveryMs; xmlFastForMs; xmlSlowEveryMs; xmlUntilMs;  // unchanged
}>;
```

Justifications: `QueuedReceipt` is a state the product adds («Enviando a SUNAT»); `pending` meant «waiting inside the request», which no longer exists. `lastSentAt` is the only fact that tells a first send from a resend and starts the «not found» grace, and `requestedAt` no longer does either. `markUnconfirmed` disappears: `startSending` is the only way into `unconfirmed` for a new document. `overdueLoggedAt` makes the 24-hour error log happen once without a separate record. `pdfSource` is the only way to tell an old document from a new one; inferring it from dates or links would be guessing. `issuedAt` on `RejectedReceipt` already exists in the column and tells «rejected after it was issued» apart for the notice. `RejectionReason` keeps `not_registered` for legacy rows only.

### 6.2 Transitions (pure, in `domain/receipt.ts`)

| Function | From → to | Rule |
| --- | --- | --- |
| `startReceipt(input, now, cadence)` | — → `queued` | `nextCheckAt = now`, `lastSentAt = null`, `pdfSource = "own"`, lock `in_doubt` |
| `startSending(receipt, now)` | `queued` → `unconfirmed` | `lastSentAt = now`, `unconfirmedAt = now`, lock stays `in_doubt` |
| `applySendOutcome(sending, outcome, previousSentAt, now, cadence)` | `unconfirmed` (the row `startSending` wrote) → `issued` \| `rejected` \| `unconfirmed` \| `queued` | Table in 5.2; `queued` only for `not_reached` and `token_refused`, with `lastSentAt = previousSentAt` |
| `issue` | `queued` \| `unconfirmed` → `issued` | Unchanged otherwise |
| `reject` | `queued` \| `unconfirmed` → `rejected`; `issued` → `rejected` only for `tax_authority_rejected` with SUNAT pending | It keeps `issuedAt` from an issued receipt |
| `requeue(receipt, now, notFoundGraceMs)` | `unconfirmed` → `queued` | Only when `lastSentAt` is null or `now − lastSentAt ≥ grace`; `nextCheckAt = now` |
| `noteOverdue(receipt, now, overdueAfterMs)` | `queued` \| `unconfirmed` → same status | Sets `overdueLoggedAt` the first time `now − requestedAt ≥ overdueAfterMs`, and returns whether it did |
| `isOverdue(receipt, now, overdueAfterMs)` | — | `queued` or `unconfirmed` and past the threshold (card) |
| `nextCheckAt` | — | `queued`, `unconfirmed`: `now + (age < deliveryFastForMs ? fast : slow)`, never `null`; `issued`: unchanged; `rejected`: `null` |

`lockFor`: `queued` and `unconfirmed` → `in_doubt`, `issued` → `issued`, `rejected` → `null`. `isStuckPending`, `stopChecks` and the `pending` branch are removed.

### 6.3 Issue rules

```ts
export type IssueRefusal = Readonly<{ code: "ORDER_HAS_RECEIPT" | "ORDER_CANCELLED" | "NOTHING_TO_INVOICE"; message: string }>;
export function canIssue(order: OrderForReceipt, existingReceipt: ReceiptId | null): Result<null, IssueRefusal>;
```

The order of checks is existing receipt → cancelled → total ≤ 0. `OrderForReceipt` already carries `cancelled`.

### 6.4 Country interface for the printed document

```ts
// application/download-receipt-file.ts (inline dependency type)
export type DrawReceiptPdf = (input: Readonly<{ document: ReceiptDocument; totals: ReceiptTotals; stamp: Readonly<{ hash: string }> | null }>)
  => Promise<Result<Uint8Array, Readonly<{ code: "PDF_RENDER_FAILED"; message: string }>>>;
```

Implemented by `infrastructure/countries/peru/receipt-pdf/draw-receipt-pdf.ts`. The Peru module holds the layout, «BOLETA DE VENTA ELECTRÓNICA» / «FACTURA ELECTRÓNICA», «Op. gravada», «IGV (18 %)», «Moneda: Soles», «Forma de pago: Contado», «Clientes Varios», the unit names («Unidad», «Servicio»), the date format, the footer, `amountInWords(total)` and `taxAuthorityQrContent(document, hash)`. These are legal texts of Peru's fiscal document, kept in one texts table of the module (`receipt-pdf-texts.ts`). They are not part of the app's i18n because they belong to the document's country, not the user's language. The composition (`receipt-composition.ts`) picks the module through `invoicingCountryOf`.

| Layer | Types and authority |
| --- | --- |
| domain | `Receipt` union, transitions, `ReceiptDocument`, `canIssue`; no country, no clock |
| application | use cases with `Result`; ports `ReceiptProvider`, `DrawReceiptPdf` |
| infrastructure | rows ↔ `Receipt` with Zod, claims, Peru PDF, provider adapters (unchanged) |
| presentation | card JSON (web-only), texts, header and dialog |

## 7. Persistence

Migration `<timestamp>_receipt_own_pdf_and_delivery` (Prisma-generated, then adapted per the database-migrations skill; the data statements run as the migration role, filtered by company through joins):

1. `ALTER TABLE "ElectronicReceipt"`:
   - `ADD COLUMN "pdfSource" text NOT NULL DEFAULT 'provider'`, then `ALTER COLUMN "pdfSource" DROP DEFAULT` (existing rows become `provider`, and the repository writes `own` explicitly), plus `CHECK ("pdfSource" IN ('own', 'provider'))`.
   - `ADD COLUMN "lastSentAt" timestamptz(3)`, `ADD COLUMN "overdueLoggedAt" timestamptz(3)`.
2. Data (before the new status CHECK):
   - `UPDATE … SET status = 'unconfirmed', "unconfirmedAt" = now(), "nextCheckAt" = now() WHERE status = 'pending'`.
   - `UPDATE … SET "lastSentAt" = "requestedAt" WHERE status IN ('unconfirmed', 'issued', 'rejected')`.
   - `UPDATE … SET "nextCheckAt" = now() WHERE status = 'unconfirmed' AND "nextCheckAt" IS NULL`.
   - `UPDATE "ElectronicReceipt" r SET document = jsonb_set(jsonb_set(r.document, '{issuer,address}', to_jsonb(p.address)), '{issuer,tradeName}', coalesce(to_jsonb(p."tradeName"), 'null'::jsonb)) FROM "FiscalProfile" p WHERE p."companyId" = r."companyId"`.
3. Constraints:
   - Drop and recreate `ElectronicReceipt_status_check` with `('queued', 'unconfirmed', 'issued', 'rejected')`.
   - Recreate `ElectronicReceipt_issuedAt_check`: `issued` requires it, `queued` and `unconfirmed` forbid it, `rejected` may have it.
   - No CHECK compares `lastSentAt` or `overdueLoggedAt` with `requestedAt`: they come from the worker's clock and `requestedAt` from the web's, so a worker clock a few milliseconds behind would make a valid write fail.
   - `rejectionReason` CHECK unchanged (it keeps `not_registered`).
4. Indexes:
   - Drop and recreate `ElectronicReceipt_live_order_key ON ("companyId", "orderId") WHERE status IN ('queued', 'issued', 'unconfirmed')`.
   - New `ElectronicReceipt_own_order_key` UNIQUE `ON ("companyId", "orderId") WHERE "pdfSource" = 'own'`.
   - `ElectronicReceipt_due_check_idx` unchanged.
5. No RLS change: the table keeps its policies. `ElectronicReceiptXml`, `ReceiptSeries` and `FiscalProfile` are unchanged.

`schema.prisma`: `pdfSource String`, `lastSentAt DateTime? @db.Timestamptz(3)`, `overdueLoggedAt DateTime? @db.Timestamptz(3)` on `ElectronicReceipt`, and the model comment names the two partial indexes.

Rows read: `receipt-rows.ts` parses `status` with `z.enum(["queued", "unconfirmed", "issued", "rejected"])`, `pdfSource` with `z.enum(["own", "provider"])` and the document issuer with `tradeName: z.string().nullable()` and `address: z.string()`. Anything else is `INVALID_STORED_DATA`.

The migration locks `ElectronicReceipt` briefly. The table holds a few hundred rows at most, so the updates run in the same transaction as the DDL.

## 8. Contracts between applications

No change in `shared/contracts`. Mobile keeps reading `receiptLock: { status: "issued" | "in_doubt" } | null` from the order aggregate. `in_doubt` now covers `queued` and `unconfirmed`, and the mobile app shows the same text for both statuses.

Web-only contracts (`features/invoicing/presentation/`), validated before sending:

```ts
const receiptRowSchema = z.strictObject({
  id: z.string(), receiptKind: z.enum(receiptKinds), series: z.string(), number: z.number(),
  status: z.enum(["queued", "unconfirmed", "issued", "rejected"]),
  issuedAt: z.string().nullable(), buyer: buyerSchema, totals: totalsSchema,
  taxAuthority: taxAuthorityLineSchema.nullable(),                       // accepted | pending | stopped | voided, unchanged
  rejection: z.strictObject({ reason: z.enum(["provider_rejected", "duplicate_number", "tax_authority_rejected", "not_registered"]), providerMessage: z.string().nullable(), afterIssue: z.boolean() }).nullable(),
  overdue: z.boolean(),
});
export const receiptCardSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("unavailable") }),
  z.strictObject({ kind: z.literal("no_profile") }),
  z.strictObject({ kind: z.literal("none"), blocking: z.enum(["nothing_to_invoice", "cancelled"]).nullable() }),
  z.strictObject({ kind: z.literal("receipt"), receipt: receiptRowSchema }),
]);
```

`canIssueAgain`, `checksStopped`, `pending` and `kind: "attempt"` are removed. The issue answers the `receipt` card of the stored document.

| Code | HTTP | Change |
| --- | --- | --- |
| `ORDER_HAS_RECEIPT` | 409 | Replaces `RECEIPT_ALREADY_LIVE` |
| `ORDER_CANCELLED` | 409 | New, from the preview and the issue |
| `PDF_RENDER_FAILED` | 503 | New, from the file route |
| `PROVIDER_UNREACHABLE` | — | Removed from the issue |
| `NOTHING_TO_CHECK` | 409 | Also for **Comprobar ahora** on a `queued` document |

## 9. Events and cross-feature integration

- **Event** `electronic_receipt_created`, payload `{ companyId: string; receiptId: string }`. It is declared in `features/invoicing/application/events.ts` by declaration merging into `AppEvents` (`declare module "@core/src/shared/events/application/app-events" { interface AppEvents { electronic_receipt_created: ElectronicReceiptCreated } }`, as `features/chats/application/events.ts` does), so `publishEvent` and `defineEventHandler` are typed, and parsed with `z.strictObject` in `features/invoicing/infrastructure/event-payloads.ts`. The issue publishes it after commit.
- **Handler** `send-electronic-receipt` in invoicing's composition, registered in `src/composition/event-handlers.ts`. Policy: `retries: 3`, `retryDelaySeconds: 5`, exponential backoff, `expireInSeconds: 60`, concurrency 4 per worker process, 7-day retention (initial values, adjustable). Its retries are pg-boss's; the contract is in `docs/event-bus.md`.
- **Orders capabilities** reused unchanged: `findOrderForReceipt`, `lockOrderReceiptLock`, `setReceiptLock`. Orders never imports invoicing.

| Failure window | What happens | Effect for the seller |
| --- | --- | --- |
| Commit done, publication fails | Warn log. The row is due (`nextCheckAt = requestedAt`) | The next cron run publishes the event again and the handler sends it, within about a minute |
| Handler claims, worker dies before `markSending` | The row is still `queued` and nothing was sent. pg-boss fails the attempt and retries it; if the job is lost, the lease (2 min) expires and the cron publishes the event again | None |
| Worker dies after `markSending`, before or after the HTTP call | The row is `unconfirmed` with `lastSentAt` set. At its due time it is looked up, never resent: found → `issued`; identifiable «not found» 10 min after `lastSentAt` → `queued` and sent again with the same number | «Sin confirmar» for a few minutes |
| Verdict received, order row held past 1000 ms by a seller's save | Nothing is written beyond `markSending`; the row stays `unconfirmed`, due in one minute, and the lookup records the verdict (an accepted document is found; a provider refusal of an unregistered document reads «not found», is requeued after 10 min and refused again on the resend, which has `lastSentAt` set but is refused for its data, not for its number) | «Sin confirmar» for about a minute |
| The handler and the cron race on the same row | Both claim with `… AND ("checkClaimedUntil" IS NULL OR …)`, so only one wins | None |
| Write fails after a verdict (database) | Error log `electronic_receipt_result_not_saved`; the row is `unconfirmed`, so the next pass looks it up | As above |
| Provider down for the 3 retries | The last attempt writes `nextCheckAt = null`, logs `electronic_receipt_send_given_up`; the row stays `queued`, nothing sends it again, the lookups of `unconfirmed` documents are unaffected | Prints, warning at once; Jorge resolves it by hand |
| Provider down, then up within the retries | A retry sends it as the same number; one document | None |

## 10. Mobile

| File | Change |
| --- | --- |
| `apps/mobile/src/features/orders/presentation/order-detail-translations.ts` | `orderCancellation.receiptInDoubt` removed in `es` and `pt`. `receiptIssued` stays the only text («Este pedido tiene boleta o factura. Cancelarlo no la anula. Escríbenos si necesitas anularla.») |
| `apps/mobile/src/features/orders/presentation/order-detail-screen.tsx` | With `order.receiptLock` set, the confirmation adds `receiptIssued` whatever its status |
| Its test | The cancel confirmation shows the same line for `issued` and `in_doubt`, and nothing without a lock |

There is no SQLite migration and no sync change.

## 11. Transactions and concurrency

**Issue** (one transaction, company scope, `lockTimeoutMs` 2000, `statementTimeoutMs` 3000):

1. `SELECT … FROM "Order" WHERE id = $1 FOR UPDATE` (through `findOrderForReceipt`).
2. `SELECT id FROM "ElectronicReceipt" WHERE "companyId" = $c AND "orderId" = $o LIMIT 1`.
3. Rules and digest. Any refusal rolls back, so no number is taken.
4. `UPDATE "ReceiptSeries" SET "nextNumber" = "nextNumber" + 1 … RETURNING` (unchanged).
5. `INSERT` the `queued` row, then `UPDATE "Order" SET "receiptLock"`.
6. Commit.

Two simultaneous issues of one order serialize on the order row. The second one finds the first's receipt and answers `ORDER_HAS_RECEIPT` without taking a number. Two requests with the same `receiptId` (the in-doubt retry racing its first request) serialize the same way, and the second one, finding its own id, returns the stored document instead. If the order lock were bypassed, `ElectronicReceipt_own_order_key` would turn a second insert into `ORDER_HAS_RECEIPT`. Two issues of different orders take consecutive numbers through the series row update. A cancel that commits first makes the issue answer `ORDER_CANCELLED`. A cancel that waits for the issue cancels an order with a document, which the product accepts.

**Send and check writes** (scheduled scope: lock 1000, statement 1000, timer 3000 ms): no transaction is open during HTTP. `markSending` is its own statement, `UPDATE … SET status = 'unconfirmed', "lastSentAt" = $now, "unconfirmedAt" = $now WHERE id AND status = 'queued'`, and keeps the claim. The send's result write is `UPDATE … WHERE id AND status = 'unconfirmed' AND "lastSentAt" = $sentAt`, preceded by the order row (`FOR UPDATE`, waiting up to the 1000 ms lock timeout) only when the lock changes; a timeout leaves the row `unconfirmed` for the lookup (§9). Lookup writes keep today's `FOR UPDATE SKIP LOCKED` and one-minute deferral, since a lookup can be repeated.

**Duplicates:** the issue replay by `receiptId` returns the stored document (an automatic retry). A new dialog attempt after the order got a document gets `ORDER_HAS_RECEIPT` (a human retry). The provider never receives two numbers for one document, because the number is fixed in the row and a resend reuses it.

## 12. Code organization

Paths under `apps/core/src/features/invoicing/` unless stated.

| File | Change |
| --- | --- |
| `domain/receipt.ts` | Statuses, `ReceiptDocument.issuer`, `PdfSource`, `lastSentAt`, `overdueLoggedAt`, new cadence, `applySendOutcome`, `requeue`, `noteOverdue`, `isOverdue`; removes `isStuckPending`, `stopChecks` |
| `domain/issue-rules.ts` | `canIssue(order, existingReceipt)` |
| `application/issue-receipt.ts` | One transaction plus publication (5.1) |
| `application/send-queued-receipt.ts` | New (5.2) |
| `application/check-receipt.ts` | 5.3 |
| `application/run-due-receipt-checks.ts` | 5.4 |
| `application/download-receipt-file.ts` | 5.5, `DrawReceiptPdf` |
| `application/read-order-receipt.ts` | 5.6 |
| `application/preview-receipt.ts`, `application/receipt-rules.ts` | `canIssue` with the existing receipt |
| `application/provider-outcomes.ts` | The `duplicate_on_resend` stage and the send's verdict stages used by the logs (T2) |
| `application/receipt-store.ts` | `insertQueuedReceipt`, `findOrderReceiptId`; removes `returnNumber`, `deleteReceipt`, `insertPendingReceipt` |
| `application/events.ts` | New: `electronic_receipt_created`, merged into `AppEvents` |
| `infrastructure/event-payloads.ts` | New: strict parser |
| `infrastructure/receipt-rows.ts`, `receipt-repository.ts`, `receipt-series-repository.ts` | New columns and statuses, `findOrderReceiptId`, no give-back |
| `infrastructure/receipt-checks-repository.ts` | `claimQueuedReceipt`, `markSending`, the result write guarded by `lastSentAt`, writes `lastSentAt` and `overdueLoggedAt` |
| `infrastructure/invoicing-env.ts` | `INVOICING_DELIVERY_*`, `INVOICING_OVERDUE_AFTER_SECONDS`; removes `INVOICING_UNCONFIRMED_*`, `INVOICING_REQUEST_BUDGET_MS`, `INVOICING_TX2_RESERVE_MS`, `INVOICING_PENDING_RECOVERY_SECONDS` |
| `infrastructure/countries/peru/receipt-pdf/draw-receipt-pdf.ts` | New: pdfkit A4, multi-page lines table |
| `infrastructure/countries/peru/receipt-pdf/amount-in-words.ts` | New |
| `infrastructure/countries/peru/receipt-pdf/tax-authority-qr.ts` | New: QR content and PNG |
| `infrastructure/countries/peru/receipt-pdf/receipt-pdf-texts.ts` | New: the document's legal texts |
| `receipt-composition.ts` | Wires the send, the handler, the PDF port and the new limits |
| `composition.ts` | `invoicingCountryOf` also yields `drawReceiptPdf` |
| `presentation/receipt-card-json.ts`, `presentation/schemas.ts` | §8 |
| `presentation/order-receipt-actions.tsx`, `presentation/issue-receipt-dialog.tsx`, `presentation/receipt-client.ts`, `presentation/invoicing-texts.ts`, `presentation/receipt-lock-label.ts` | Product screens |
| `apps/core/src/features/orders/presentation/receipt-lock-text.ts` | One cancel text, save text for every live state |
| `apps/core/src/composition/event-handlers.ts` | Registers `send-electronic-receipt` (shared file, one entry) |
| `apps/core/app/routes/order-receipt.ts`, `order-receipt-file.ts` | Card kind `receipt`, PDF content type |
| `prisma/schema.prisma`, `prisma/migrations/<ts>_receipt_own_pdf_and_delivery/` | §7 |
| `apps/mobile/src/features/orders/presentation/order-detail-*.ts(x)` | §10 |

dependency-cruiser keeps forbidding any import of `countries/` outside the two composition files. The `scripts/ci.sh` grep for country names in `domain/` and `application/` must stay green: «SUNAT», «boleta», «IGV» appear only in the Peru module and in the presentation texts.

## 13. Observability

Common identity fields: `companyId`, `orderId`, `receiptId`, `receiptKind`, `series`, `number`. Logs never contain tokens, the payload, the document, buyer data, links, QR, hash or amounts.

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `electronic_receipt_created` | info | `issue-receipt.ts`, after commit | identity, `durationMs` |
| `electronic_receipt_not_connected` | info | `issue-receipt.ts` | `companyId`, `orderId`, `receiptKind` (unchanged) |
| `electronic_receipt_delivery_not_published` | warn | `issue-receipt.ts` | `companyId`, `receiptId`, `errorCode` |
| `electronic_receipt_not_sent` | warn | `send-queued-receipt.ts` | identity, `trigger`, `stage` (`connection` \| `unreadable_token` \| `token_refused`), `result: "queued"`, `providerStatusCode`, `providerDurationMs` |
| `electronic_receipt_unconfirmed` | warn | `send-queued-receipt.ts` | identity, `trigger`, `stage` (`deadline` \| `connection_cut` \| `http_status` \| `unreadable_body` \| `number_mismatch` \| `duplicate_on_resend`), `result: "unconfirmed"`, `providerStatusCode`, `providerDurationMs` |
| `electronic_receipt_issued` | info | `send-queued-receipt.ts`, `check-receipt.ts` | identity, `trigger` (`created` \| `scheduled` \| `manual`), `result: "issued"`, `taxAuthorityCode`, `xmlStored`, `providerDurationMs`, `ageMs` |
| `electronic_receipt_rejected` | warn | `send-queued-receipt.ts`, `check-receipt.ts` | identity, `trigger`, `stage` (`send` \| `lookup`), `result: "rejected"`, `reason`, `providerStatusCode` |
| `electronic_receipt_requeued` | info | `check-receipt.ts` | identity, `trigger`, `sinceLastSendMs` |
| `electronic_receipt_send_given_up` | error | handler (`receipt-delivery-composition.ts`) | identity, `attempts`, `stage` (the last `not_sent` stage) |
| `electronic_receipt_overdue` | error | `send-queued-receipt.ts`, `check-receipt.ts` | identity, `status`, `stage` (`send` \| `lookup`), `reason` (the last `stage` of the attempt), `ageMs` |
| `electronic_receipt_check_inconclusive` | info / warn | `check-receipt.ts` | unchanged |
| `electronic_receipt_result_not_saved` | error | both | identity, `outcome`, `errorCode`, `stage` (`order_lock_timeout` \| `persistence`) |
| `electronic_receipt_send_skipped` | info | handler, `send-queued-receipt.ts` | `companyId`, `receiptId`, `trigger`, `reason` (`not_claimable` \| `not_queued` \| `claim_failed`), `errorCode` |
| `electronic_receipt_pdf_failed` | error | `download-receipt-file.ts` | `companyId`, `receiptId`, `errorCode` |
| `electronic_receipt_checks_run` | info / warn | `run-due-receipt-checks.ts` | existing fields plus `sent` |

## 14. Tests

### Unit (core, Vitest, fakes)

`domain/receipt.test.ts`
- `test("starts a new receipt queued, due at once, without a send, printing its own PDF")`
- `test("a send success moves a queued receipt to issued with the provider record")`
- `test("number already used on the first send rejects the receipt as duplicate_number")`
- `test("number already used on a resend leaves the receipt unconfirmed")`
- `test("a send the provider certainly did not receive keeps the receipt queued and restores the previous send time")`
- `test("a send without verdict makes the receipt unconfirmed")`
- `test("requeues an unconfirmed receipt only after the grace since its last send")`
- `test("queued and unconfirmed receipts are scheduled every 5 minutes the first day and hourly after, without end")`
- `test("notes the overdue log once, after 24 hours, only for queued or unconfirmed receipts")`
- `test("a rejection after issue keeps its issued time")`

`domain/issue-rules.test.ts`
- `test("refuses an order that already has a receipt in any status, rejected included")`
- `test("refuses a cancelled order")`
- `test("refuses an order with nothing to invoice")`

`application/issue-receipt.test.ts`
- `test("stores the document queued with its number and answers without calling the provider")`
- `test("freezes the issuer's trade name and fiscal address in the document")`
- `test("publishes receipt created after commit and still succeeds when publishing fails")`
- `test("refuses a cancelled order without taking a number")`
- `test("refuses an order that already has a rejected receipt")`
- `test("a not connected business takes no number")`
- `test("a replay with the same receipt id returns the stored document in its current status")`
- `test("answers order changed with the fresh preview when the digest differs")`

`application/send-queued-receipt.test.ts`
- `test("marks the document unconfirmed with its send time before calling the provider")`
- `test("sends nothing when marking the send fails or the receipt is no longer queued")`
- `test("puts the document back to queued with its previous send time when the provider certainly did not receive it")`
- `test("token refused keeps the document queued and a later send issues it once the credentials work")`
- `test("sets the order lock to issued and stores the XML after a success")`
- `test("releases the order lock on a rejection")`
- `test("leaves the document unconfirmed for a lookup when the order row stays held past the lock timeout")`
- `test("writes the verdict only for its own send")`
- `test("logs overdue once when a document still has no verdict after 24 hours")`

`application/check-receipt.test.ts`
- `test("requeues an unconfirmed receipt on an identifiable not found 10 minutes after its last send")`
- `test("keeps an unconfirmed receipt on a not found sooner than 10 minutes after its last send")`
- `test("keeps looking up after a number mismatch instead of stopping")`
- `test("manual check of a queued receipt answers nothing to check")`

`application/run-due-receipt-checks.test.ts` (T4: a claimed queued receipt is deferred and published again, never sent; a failed publication is logged)

`application/send-outcome-to-handler-result.test.ts` (T4)
- `test("a send that certainly did not reach the provider is retryable")`
- `test("a send that issued, was rejected or is unconfirmed completes the job")`
- `test("the last attempt that did not reach the provider gives up instead of retrying")`

`domain/receipt.test.ts` (T4)
- `test("a queued receipt without a next check is overdue at once")`
- `test("sends claimed queued receipts and checks the rest")`

`application/download-receipt-file.test.ts`
- `test("draws the own PDF of a queued receipt without a stamp")`
- `test("draws the own PDF with the hash once the receipt is issued")`
- `test("streams the provider PDF of a receipt issued before this change")`

`infrastructure/countries/peru/receipt-pdf/*.test.ts`
- `test("writes 89.00 as «ochenta y nueve con 00/100 soles»")`
- `test("prints the stored issue date, not the send date, for a document saved before midnight and sent after it")`
- `test("writes amounts with thousands and cents in words")`
- `test("builds the QR content from the document and the hash")`
- `test("draws a boleta with the issuer, the number, the buyer, the lines, the totals and the amount in words")`
- `test("draws «Clientes Varios» for a boleta without a buyer")`
- `test("draws no QR and no hash without a stamp")`
- `test("continues the lines on a second page beyond one page of lines")`

Web presentation (core, Testing Library)
- `test("shows «Boleta B001-124 · enviando a SUNAT» and Imprimir comprobante for a queued receipt")`
- `test("closes the dialog, downloads the PDF and announces the boleta after issuing")`
- `test("shows the overdue warning for a receipt without verdict after 24 hours")`
- `test("shows the rejection notice with the number-used remedy and Configurar facturación")`
- `test("disables Boleta and Factura on a cancelled order with its reason")`
- `test("offers no issue for an order with a rejected receipt")`
- `test("the cancel note is the same for every state except rejected")`
- `test("after a lost answer re-reads the order and shows the document or keeps the dialog")`

### Integration (core, PostgreSQL, fake provider server)

- `test("migration turns pending receipts into unconfirmed due receipts and marks old receipts as provider PDF")`
- `test("migration backfills the issuer address and trade name of old documents")`
- `test("two simultaneous issues of one order create one document and take one number")`
- `test("issuing a cancelled order answers 409 ORDER_CANCELLED and takes no number")`
- `test("the receipt route issues in under a second while the provider does not answer")`
- `test("the created event sends the document and makes it issued")`
- `test("the scheduled run publishes the event again for a queued document whose event was lost, and the handler sends it")`
- `test("a provider down then up within the retries issues the document with one number")`
- `test("a provider down for all retries stops sending, shows the notice at once, and leaves the lookups of unconfirmed documents unaffected")`
- `test("a send deadline makes the document unconfirmed and a later lookup finds it without a second send")`
- `test("an identifiable not found after 10 minutes resends with the same number")`
- `test("number already used on a resend leaves it unconfirmed and the lookup issues it")`
- `test("the handler and the scheduled run never send the same document twice")`
- `test("a worker that dies after marking the send leaves the document unconfirmed and the next pass looks it up instead of sending")`
- `test("a replay of the same receipt id racing its first request returns the stored document")`
- `test("a document of an order cancelled after issuing is still sent")`
- `test("the PDF keeps the frozen issuer and amounts after the order and the fiscal profile change")`
- `test("the PDF route answers application/pdf for a queued document of the company and 404 for another company's")`
- `test("XML download and SUNAT checks work on a document sent in the background")`
- `test("no log line carries the token, the buyer, the hash or amounts")` (extends `token-secrecy.integration.test.ts`)

### Mobile (Jest)

- `test("the cancel confirmation shows the same receipt line for issued and in doubt")`

### E2E (web, happy path)

- `test("the seller issues a boleta, downloads its PDF at once and sees it issued after the background send")`

### Pending manual checks

- One real boleta and one real factura through v2: the PDF's QR scans to SUNAT's lookup, and the provider accepts the background send with `hora_de_emision` at send time and the stored `fecha_de_emision` (A-v2-7).
- The printed PDF against SUNAT's required fields for the printed representation (product assumption), on paper.
- The provider's answer to a resend of a number it already has.
- The header and the dialog at phone width.
- The mobile cancel line on the Android emulator.

## 15. Limits and checks during implementation

- Verify that the v2 body accepts a `fecha_de_emision` earlier than the send day (a document saved at 23:58 and sent after midnight). If the provider refuses it, the adapter keeps the stored date and the refusal follows the rejection path. The adapter is not changed in advance.
- Verify the stored `document` of legacy rows before the backfill: a company without a fiscal profile cannot have receipts, so the join covers every row.
- Accepted effects of the rolling deploy window, harmless at this size and not bugs when they appear in the logs:
  - an old web instance reads a `queued` row as invalid stored data for a few seconds; the card retries every 10 s;
  - an old web instance inserts a `pending` row after the migration, the status CHECK refuses it, and the seller sees the usual error and emits again;
  - an old worker claims a `queued` row and logs `invalid_stored_electronic_receipt` until its lease ends; the new worker sends it afterwards.
- Accepted visible effect of the send: while a send is in flight (up to `INVOICING_SEND_TIMEOUT_MS`, 22 s; normally under 2 s) the row is already `unconfirmed`, so a card refresh in that window shows «· sin confirmar» before «Boleta B001-124». It is true at that moment and it is the price of never resending without a lookup (§2 «Resend guard»).
- The Inter font in `assets/fonts` must cover «Ñ», «ó» and «°». The label PDF already prints Spanish names with it.
- Out of scope: storing PDFs, redrawing legacy documents, replacements through Yoyos, alerts, credit notes, voiding, daily summary.
- Existing rule kept: the v3 adapter is not exercised by the new flow beyond its current tests.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1:  T1  Issue without waiting: data, states and the card contract      (core backend + minimal presentation adaptation)
Wave 2:  T2  Background delivery to the provider                            — after T1, in parallel with T3
         T3  Yoyos's PDF and the order view                                  — after T1, in parallel with T2
```

3 tasks, and why not fewer: T1 is about 1,400 expected lines, T2 about 1,450 and T3 about 1,400, so any merge passes the 1,500-line split threshold; T2 and T3 work in disjoint areas (application and worker vs. the Peru PDF module and the React presentation) and gain from running in parallel. T1 goes first because it changes the columns, the statuses and the card contract both others build on. Each task leaves typecheck, unit, integration and E2E green on its own: T1 adapts every consumer of the contract it changes (the three presentation files, their tests and the E2E) to the new shape with today's visible behaviour, and T2 and T3 only add. The PDF renderer has no migration or screen of its own, so it rides with the view that prints it.

Shared files in wave 2, each with a disjoint edit: `receipt-composition.ts` (T2 wires the send and the handler, T3 the `drawReceiptPdf` port) and `apps/core/tests/e2e/electronic-invoicing.spec.ts` (T2 adds the background issue assertion, T3 the PDF assertion). The second to merge rebases on the first.

### T1. Issue without waiting: data, states and the card contract

**Scope:** migration `<ts>_receipt_own_pdf_and_delivery` and `schema.prisma` (§7); domain types, `startReceipt`, `lockFor`, the delivery cadence in `nextCheckAt`, `isOverdue`, `canIssue` (§6.1–6.3, without the send transitions); rows and repositories (new columns and statuses, `insertQueuedReceipt`, `findOrderReceiptId`, no number give-back or attempt deletion); `issueReceipt` in one transaction with the replay rule (5.1, without the publication); `previewReceipt` refusals (5.7); `readOrderReceipt` / `readReceiptCard` with `overdue` and `cancelled` (5.6); card JSON, schemas and error codes (§8) and the receipt route; `checkReceipt` and the run without `pending` and `isStuckPending` (a claimed `queued` row is deferred to its next due time until T2); removal of `INVOICING_REQUEST_BUDGET_MS`, `INVOICING_TX2_RESERVE_MS`, `INVOICING_PENDING_RECOVERY_SECONDS`; the minimal adaptation of `order-receipt-actions.tsx`, `receipt-lock-label.ts`, `issue-receipt-dialog.tsx`, `receipt-client.ts` and their tests to the new contract (kind `receipt`, `queued` shown as today's in-doubt state, `ORDER_HAS_RECEIPT`, no **Emitir de nuevo**, `ORDER_CANCELLED` shown with the existing generic error), and of `tests/e2e/electronic-invoicing.spec.ts` (the issue answers at once with the number in the header).
**Out of scope:** sending, lookups and requeue (T2); the event and its publication (T2); the PDF and the `own` download branch (T3: until then `own` answers `FILE_UNAVAILABLE` `not_issued`); the product's texts, notices, overdue warning and dialog download (T3); the mobile text (T3).
**Acceptance criteria:**
1. «Pedido #1042» (S/ 89.00), provider fake not answering: `POST orders/:id/receipt` `intent: issue` answers 200 within 1 s with card `{ kind: "receipt", receipt: { status: "queued", series: "B001", number: 124, overdue: false } }`, the row has `pdfSource = 'own'`, `lastSentAt = null`, `nextCheckAt = requestedAt`, the issuer's `tradeName` and `address`, and the order lock is `in_doubt`. The fake received nothing.
2. Two concurrent issues (consumer and business) of one order → one row, the other gets 409 `ORDER_HAS_RECEIPT`, and the series advanced once. Two concurrent requests with the same `receiptId` → both answer the same document. An order with a rejected receipt → 409 `ORDER_HAS_RECEIPT`. A cancelled order → 409 `ORDER_CANCELLED` from the preview and the issue, no number.
3. A `queued` row with `requestedAt` 24 h ago → the card has `overdue: true`.
4. Migration on a database with a `pending`, a stopped `unconfirmed`, an `issued` and a `rejected` row → `unconfirmed` due now, `unconfirmed` due now, all four `provider`, documents with issuer `address`.
5. `pnpm --dir apps/core typecheck`, `lint`, `test:unit`, integration and the invoicing E2E pass with the adapted presentation.
6. Tests in §14 for domain (statuses, cadence, overdue), issue rules, issue, the migration, concurrency, replay, cancelled order and card green.
**Files:** modifies `domain/receipt.ts`, `domain/issue-rules.ts`, `application/issue-receipt.ts`, `application/check-receipt.ts`, `application/run-due-receipt-checks.ts`, `application/read-order-receipt.ts`, `application/preview-receipt.ts`, `application/receipt-rules.ts`, `application/receipt-store.ts`, `application/receipt-test-support.ts`, `infrastructure/receipt-rows.ts`, `infrastructure/receipt-repository.ts`, `infrastructure/receipt-series-repository.ts`, `infrastructure/receipt-checks-repository.ts`, `infrastructure/invoicing-env.ts`, `receipt-composition.ts`, `presentation/receipt-card-json.ts`, `presentation/schemas.ts`, `presentation/order-receipt-actions.tsx`, `presentation/receipt-lock-label.ts`, `presentation/issue-receipt-dialog.tsx`, `presentation/receipt-client.ts`, `apps/core/app/routes/order-receipt.ts`, `apps/core/prisma/schema.prisma`, `apps/core/tests/e2e/electronic-invoicing.spec.ts` and the tests next to each (including `presentation/order-receipt.integration.test.ts`, `infrastructure/receipt-repository.integration.test.ts`, `infrastructure/invoicing-schema.integration.test.ts`); creates `prisma/migrations/<ts>_receipt_own_pdf_and_delivery/migration.sql`; pattern to follow: the current `application/issue-receipt.ts` Tx1 (`record`) and `prisma/migrations/20261204102228_fiscal_profile_provider_setup`.
**Review:** own — data migration of existing production receipts, concurrency (number, order lock, replay).
**Depends on:** nothing.
**Implementation notes:**
- `findOrderReceiptId` filters `"companyId"` and `"orderId"` and selects only `id … LIMIT 1`, so the existing `ElectronicReceipt_companyId_orderId_requestedAt_idx` serves it. It needs no index beyond the two in §7.
- Migration: open with `SET LOCAL lock_timeout = '5s'`, as the other migrations do, so the DDL fails fast instead of queueing behind worker claims and an issue transaction during the deploy. The few-hundred-row backfill can stay in the same transaction (§7).
- The card refresh (every 10 s while a document has no verdict) stays one indexed query. `overdue` is computed from `requestedAt` already on the row, with no extra read.

### T2. Background delivery to the provider

**Scope:** the send transitions `startSending`, `applySendOutcome`, `requeue`, `noteOverdue` (§6.2); `sendQueuedReceipt` (5.2) with `markSending` and the verdict write; `checkReceipt` requeue, no stop on number mismatch and overdue (5.3); the run's dispatch and `sent` count (5.4); event `electronic_receipt_created` (declared through `AppEvents`, parsed strictly), its publication after the issue commits (5.1 step 6) and handler `send-electronic-receipt` (5.8, §9); `claimQueuedReceipt`; `INVOICING_DELIVERY_*` and `INVOICING_OVERDUE_AFTER_SECONDS` replacing `INVOICING_UNCONFIRMED_*`; the delivery logs of §13; the E2E assertion that the issued document turns «Emitida» after the background send.
**Out of scope:** the PDF, every text and screen (T3); the migration and the card contract (T1).
**Acceptance criteria:**
1. After the issue of B001-124, the handler sends it: with the fake answering success the row becomes `issued` with the order lock `issued`. With the fake down the row is back to `queued` with `lastSentAt` null, due 5 min later, and a later run sends it as B001-124. With the fake refusing the token for a day it stays `queued` and is sent once the fake accepts it.
2. Fake deadline on the send → `unconfirmed`. A lookup 3 min after `lastSentAt` answering «not found» → still `unconfirmed`, nothing sent. At 10 min «not found» → `queued`, and the next run resends B001-124, never B001-125.
3. Resend answered «number already used» → `unconfirmed`, and the lookup «found» → `issued`. First send answered «number already used» → `rejected` `duplicate_number`, lock released.
4. The fake accepts the send while a test transaction holds the order row for 2 s: the row stays `unconfirmed`, nothing is sent again, and the next pass's lookup makes it `issued`.
5. A worker stopped right after `markSending` (simulated by not running the send): the next run looks the document up and never sends it.
6. A document 24 h old still without verdict → one `electronic_receipt_overdue` error log across two runs, `overdueLoggedAt` set, still due hourly.
7. A failed publication of the event → the issue still answers 200 and the cron sends the row within its next run.
8. Tests in §14 for the send transitions, send, check, run, handler and the integration delivery flows green, and the E2E sees «Boleta B001-124» after the background send.
**Files:** modifies `domain/receipt.ts`, `application/issue-receipt.ts` (publication only), `application/provider-outcomes.ts` (the `duplicate_on_resend` stage and the send's verdict stages used by the logs), `application/check-receipt.ts`, `application/run-due-receipt-checks.ts`, `application/receipt-store.ts`, `infrastructure/receipt-checks-repository.ts`, `infrastructure/invoicing-env.ts`, `receipt-composition.ts`, `apps/core/src/composition/event-handlers.ts`, `apps/core/tests/e2e/electronic-invoicing.spec.ts` and the tests next to each (including `infrastructure/receipt-checks-repository.integration.test.ts`, `run-due-receipt-checks.integration.test.ts`, `token-secrecy.integration.test.ts`); creates `application/send-queued-receipt.ts` and its test, `application/events.ts`, `infrastructure/event-payloads.ts`; pattern to follow: `application/check-receipt.ts` (claim, no transaction during HTTP, conditional write) and `features/chats/application/events.ts` with its registration in `composition/event-handlers.ts`.
**Review:** own — concurrency (claims, leases, job and handler racing), external fiscal integration.
**Depends on:** T1.
**Implementation notes:**
- Scheduled run: start a send only when at least `sendTimeoutMs` is left before the run's `hardEndMs`. Otherwise release the claim with `deferCheck(id, now)` and let the next run send it. A send cut short by the run's hard end may already have reached the provider, and would make the document «Sin confirmar» for no reason. Lookups keep today's rule.
- The claim's `returned` column list in `receipt-checks-repository.ts` adds `lastSentAt`, `overdueLoggedAt` and `pdfSource`, and still leaves out `document`. `claimQueuedReceipt` returns the same columns. It is a single `UPDATE … WHERE "companyId" = $c AND id = $id AND status = 'queued' AND (lease free) RETURNING …` on the primary key, with no SELECT before it. The send reads `document` once by `("companyId", id)` through `findReceipt`, outside any transaction.
- `outcomeColumns` / `checkColumns` must write `lastSentAt` and `overdueLoggedAt`, so an inconclusive lookup keeps `overdueLoggedAt`. Otherwise the 24-hour error line repeats on every run.

### T3. Yoyos's PDF and the order view

**Scope:** `DrawReceiptPdf` and the Peru renderer (§6.4: layout, texts, amount in words, QR, multi-page); the `own` branch of `downloadReceiptFile` (5.5) and the file route; the product's order header: info line per state, rejection notices (with `afterIssue` and legacy `not_registered`), the overdue warning, cancelled-order disabling, refresh announcements, the issue dialog closing and downloading the PDF, «¿Emitir de todos modos?» without the cancelled line, the web cancel and save texts; the mobile cancel text (§10); the E2E assertion that the PDF downloads at once.
**Out of scope:** any state, send or migration logic (T1, T2); redrawing legacy documents.
**Acceptance criteria:**
1. A `queued` B001-124 of S/ 89.00 for Carla Rojas, DNI 45678912: **Imprimir comprobante** downloads an A4 PDF with «BOLETA DE VENTA ELECTRÓNICA», «B001-124», «Fecha de emisión: 18/12/2026», the buyer, each line with «Cant.», «Unidad», «Descripción», «P. unit.», «Importe», «Op. gravada S/ 75.42», «IGV (18 %) S/ 13.58», «Total S/ 89.00», «Son: ochenta y nueve con 00/100 soles», and no QR or hash.
2. Once it is `issued` (row set by the test), the same button prints it with the QR and the hash. An order whose receipt has `pdfSource = provider` still streams the provider's PDF.
3. After issuing, the dialog closes in about a second, the PDF downloads, «Boleta B001-124 lista. La estamos enviando a SUNAT.» is announced and focus goes to **Imprimir comprobante**. The info line reads «Boleta B001-124 · enviando a SUNAT», «· sin confirmar» for `unconfirmed`, «Boleta B001-124» for `issued`.
4. `overdue: true` shows «No pudimos enviar la boleta B001-124 a SUNAT. Escríbenos para revisarla.» as an alert. A `rejected` `duplicate_number` shows the number-used notice with **Configurar facturación**. A cancelled order disables **Boleta** and **Factura** with its reason.
5. The cancel note reads «Este pedido tiene la boleta B001-124. Cancelarlo no la anula. Escríbenos si necesitas anularla.» for `queued`, `unconfirmed` and `issued`. On mobile the line is the same for `issued` and `in_doubt`.
6. A 30-line order prints two pages with the totals after the last line. A document saved at 23:58 on 18/12/2026 prints «18/12/2026».
7. Tests in §14 for the Peru PDF, the download, the web presentation, mobile and the E2E green.
**Files:** modifies `application/download-receipt-file.ts`, `composition.ts`, `receipt-composition.ts`, `presentation/order-receipt-actions.tsx`, `presentation/issue-receipt-dialog.tsx`, `presentation/receipt-client.ts`, `presentation/invoicing-texts.ts`, `presentation/receipt-lock-label.ts`, `apps/core/src/features/orders/presentation/receipt-lock-text.ts`, `apps/core/app/routes/order-receipt-file.ts`, `apps/mobile/src/features/orders/presentation/order-detail-translations.ts`, `apps/mobile/src/features/orders/presentation/order-detail-screen.tsx`, `apps/core/tests/e2e/electronic-invoicing.spec.ts` and their tests; creates `infrastructure/countries/peru/receipt-pdf/{draw-receipt-pdf,amount-in-words,tax-authority-qr,receipt-pdf-texts}.ts` with tests; pattern to follow: `features/dispatch-labels/infrastructure/label-pdf.ts` (pdfkit, Inter) and the current `presentation/order-receipt-actions.tsx`.
**Review:** own — money on a fiscal document (totals, IGV and amount in words printed to the buyer).
**Depends on:** T1.
**Implementation notes:**
- The PDF route reads one receipt row by `("companyId", id)` (`findReceipt`) and nothing else: the issuer comes from the frozen `document`, not from the fiscal profile or the order.
- Read the Inter font files once per process into module-level buffers and register them from the buffers on each document. Do not read them from disk on every download: the card's issue flow downloads right after each issue.

### T4. Retries of the send by the event job system (founder, 2026-12-18, after the plan)

**Scope:** replaces «the cron is the retrier» with the decisions of §2 («Retrier», «End of sends»): handler policy `retries: 3`; the pure outcome mapping and the last-attempt rule in the handler (§5.8); `isSendGivenUp` in `isOverdue`; the cron publishing the event again instead of sending (§5.4); the log `electronic_receipt_send_given_up`; both drafts. No migration: the marker is a `queued` row with `nextCheckAt = null`.
**Out of scope:** any button, state or text (the existing overdue notice is the signal); lookups and the resend rule of `unconfirmed` documents (unchanged).
**Acceptance criteria:**
1. Provider down for the first attempts and up within the 3 retries: one send reaches it, the row is `issued` as B001-124.
2. Provider down for all attempts: no further send reaches the provider, the row is `queued` with `nextCheckAt = null`, the card has `overdue: true`, one `electronic_receipt_send_given_up` error is logged; a later cron run neither sends nor publishes it.
3. An `unconfirmed` document keeps being looked up in the same run, and an identifiable «not found» ≥ 10 min after `lastSentAt` requeues it and the cron publishes the event again.
4. A due `queued` row whose publication was lost is published again by the cron and sent by the handler.
**Files:** modifies `application/events.ts` (policy), `application/run-due-receipt-checks.ts`, `domain/receipt.ts` (`isOverdue`), `receipt-delivery-composition.ts`, `receipt-composition.ts`, `docs/event-bus.md` only if its contract changes (it does not), and the tests next to each; creates `application/send-outcome-to-handler-result.ts` and its test.
**Review:** own — concurrency between the job's retries and the cron's republication.
**Depends on:** T2.

### Final verification

The manual checks of §14 against the real provider and on the Android emulator. Their results go in the pull request description.

## 17. Questions decided by the review gate

No question was asked of the founder: every open point was routine or already decided by the product draft. The architecture review gate (reviewer) approved the design in round 3 with no objection to the decided list in section 2. The design changes it asked for are recorded here so the founder can confirm them in the final pull request.

1. **May a send whose verdict was lost be sent again without a lookup?** Answer: no, never. Before the HTTP call the send marks the row `unconfirmed` with `lastSentAt` (`markSending`), and the verdict write waits up to 1000 ms for the order row. A lost verdict therefore always leaves the row `unconfirmed` for a lookup. Decided by: reviewer, round 1 (blocker B1), resolved in round 2. Reason: it is the product's rule that nothing is resent without an identifiable «not found» 10 minutes after the last send, and dropping an accepted verdict on a common race (a seller saving the order) showed «sin confirmar» for minutes. Discarded:
   - keeping `queued` during the send with a `SKIP LOCKED` deferral, which resent without a lookup;
   - stating the crash window as an accepted exception.

   Accepted cost: a refresh during the in-flight send can show «sin confirmar» for a second or two (section 15; product States note).
2. **How is the work split so that each task is green on its own and within size?** Answer: three tasks. T1 (data, states and the card contract) adapts every consumer of the contract it changes. After it, T2 (background delivery) and T3 (PDF and order view) run in parallel. Decided by: reviewer, round 1 (blocker B2), resolved in round 2. Reason: two tasks left T1 unable to pass typecheck and E2E and above the 1,500-line threshold. Discarded:
   - two sequential tasks;
   - a separate PDF task running parallel to T1;
   - a separate contract task with a single dependent.
3. **Round 1 suggestions, accepted as proposed by the reviewer:**
   - a replay of the same `receiptId` racing its first request returns the stored document;
   - no CHECK compares two clocks;
   - test titles were added for the product's AC3, AC9, AC12 and AC13;
   - the event is declared through `AppEvents`;
   - the rolling-deploy effects are listed as accepted;
   - the handler logs `electronic_receipt_send_skipped`.
4. **Round 2 and round 3 corrections, accepted as proposed:**
   - sections 14 and 15 were restored after a truncation;
   - `provider-outcomes.ts` is listed in T2 and in sections 3 and 12;
   - the in-flight «sin confirmar» window is noted in section 15 and in the product draft.

### Deferred items with real risk

To become Todoist tasks only if the founder asks:

- **Issuing a replacement through Yoyos after a rejection.** Every rejection leaves a sale whose valid boleta or factura exists only in the provider's panel and the chat.
- **Alerts on failures** (the observability task). Until then a rejection or a document without verdict after 24 hours is known only from the seller or the `electronic_receipt_overdue` and `electronic_receipt_rejected` logs.
- **Credit notes, voiding and the daily summary of boletas** (Todoist «Evaluar notas de crédito, anulación y resumen diario de boletas en facturación»).
- **A number used by another system inside the same provider company.** If the first send's «number already used» answer is lost, the lookup can find the other system's document and record it as issued. The product accepts «lookup finds it → Emitida». The series help text already tells sellers to use series only Yoyos issues from.
