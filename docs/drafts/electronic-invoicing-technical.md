# Electronic invoicing: technical design

**Status:** design closed, pending implementation. The architecture review gate approved it in round 3 (design and performance), after rejecting round 1 (scheduled job, mobile delivery edits on a frozen order, Factpro v3 contract) and round 2 (Factpro's `data.numero` is the full «SERIE-NÚMERO» id). The gate's answers to the questions are in section 17, «Questions decided by the review gate», for the founder to confirm in the final pull request.

**Based on:** `docs/drafts/electronic-invoicing.md`, the closed product definition (Todoist 6j6GmpVmPmVF6CP3).

**Code base:** branch `jorgeluis594/facturaci-n-electr-nica-perfil-fiscal-de`, commit `a22a4a61`.

**Factpro API:** v3, base URL `https://api.factpro.la/api/v3`, from Factpro's public documentation (`docs.factpro.la`).

## 1. Technical goal

A company in Peru saves a fiscal profile:
- its issuer data;
- one boleta series and one factura series, each with its next number;
- its Factpro token, encrypted and write-only.

From a paid order with a defined delivery, the seller issues one boleta or factura. Core does the following, in order:
1. numbers it under a lock;
2. records the attempt;
3. calls Factpro's v3 API;
4. stores Factpro's answer: number, hash, QR, file links and SUNAT state;
5. stores the signed XML, whose amounts become the stored base and IGV.

Every attempt ends in an honest state: `pending`, `issued`, `rejected` or `unconfirmed`. An attempt in doubt is resolved only by looking up its own series and number (`POST /consulta`), never by issuing another one.

While the order has a live receipt, orders refuses, on every path:
- item edits;
- changes to a priced delivery field.

Recipient and address amendments stay allowed, including from mobile. Mobile learns about the freeze from the order it already loads.

```text
web settings/invoicing ──save──▶ invoicing.saveFiscalProfile ──▶ FiscalProfile + ReceiptSeries (token sealed)
web order view card ──issue──▶ invoicing.issueReceipt
   Tx1: orders.findOrderForReceipt (FOR UPDATE) → rules → number from ReceiptSeries → ElectronicReceipt(pending) → orders.setReceiptLock
   Factpro POST /api/v3/documentos (≤ 22 s within the 28 s budget, outside any transaction) → XML fetch (within the 28 s request budget)
   Tx2: ElectronicReceipt(issued | rejected | unconfirmed) → orders.setReceiptLock / clear
worker cron check-electronic-receipts (45 s budget, signal, rotating companies)
   claim one due receipt (lease) → POST /api/v3/consulta {serie, numero} → write (order row SKIP LOCKED only when the lock changes)
orders (web, mobile PUT /delivery, checkout, chat) ──reads Order.receiptLock──▶ refuses items / priced delivery changes with ORDER_HAS_RECEIPT
mobile ◀── GET /api/orders/:id/aggregate { receiptLock: { status } | null }
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Owning feature | A new core feature, `apps/core/src/features/invoicing`. It owns the fiscal profile, the series, the receipts, the Factpro adapter and the checks. It depends on `orders` through orders' public composition; `orders` never imports it. |
| Country | Everything specific to Peru lives in two places: `features/invoicing/domain/peru/` (RUC, series formats, buyer identity documents, IGV split, «Clientes Varios», the S/ 700.00 rule, the Lima date) and `features/invoicing/infrastructure/factpro/`. The country is chosen in one place only, `invoicing/composition.ts`: `invoicingCountryOf(company.country)` returns the Peru rules for `PE` and `null` otherwise. With `null`, every invoicing operation answers `INVOICING_UNAVAILABLE` (404). `boleta` and `factura` are proper names of the Peru module, like Yape and Plin. |
| Order freeze | `Order` gains one nullable JSONB column, `receiptLock`, owned by `orders`. It holds `{ receiptId, status: "issued" \| "in_doubt" }` while a receipt is live and `null` otherwise, and carries no document type, series or buyer data. Invoicing writes it only through the orders capability `setReceiptLock`, inside its own transaction and under the order row lock. Orders reads it in the aggregate and refuses item edits and priced delivery changes with `ORDER_HAS_RECEIPT`. |
| `OrderForReceipt` | Defined once in T0, in `orders/domain/order-state-machine.ts` next to `ReceiptLock`: the fields invoicing reads (`id`, `number`, `cancelled`, `items`, `delivery`, `deliveryCharge`, `total`, `receiptLock`) plus `paymentStatus: "paid" \| "pending"`. Orders builds it with `orderForReceiptOf(aggregate)`, which takes `paymentStatus` from the existing `paymentSummary`, so the "confirmed payments cover the total" rule stays in orders only and invoicing never re-implements it. The order-detail loader calls `orderForReceiptOf` on the aggregate it already has. |
| Delivery edits from mobile on a frozen order | `PUT /api/orders/:id/delivery` keeps its contract. When the order has a `receiptLock`, a selection is an **amendment** if it keeps the stored method, rate, district and agency. An amendment is applied with the existing `amendDelivery`: the stored pricing and charge stay, no quote is made, and `expectedPrice` is not compared. Any other selection answers `ORDER_HAS_RECEIPT`. Orders without a lock still re-quote on every request, as today (section 5.12). |
| Live receipt uniqueness | A partial unique index on `ElectronicReceipt (companyId, orderId) WHERE status IN ('pending','issued','unconfirmed')`. The order row lock serializes the check, and the index closes the race. A violation of this index maps to `RECEIPT_ALREADY_LIVE`. |
| Numbering | Each company has one `ReceiptSeries` row per document type, holding `series` and `nextNumber`. The number is taken inside the issue transaction with `UPDATE … SET "nextNumber" = "nextNumber" + 1 … RETURNING`, so two simultaneous issues of the same series get consecutive numbers. A unique index on `ElectronicReceipt (companyId, series, number)` guards integrity. A violation of it maps to `PERSISTENCE_UNAVAILABLE` with an error log `electronic_receipt_number_taken`, never a 500. |
| When the number is consumed | When the attempt is recorded, before Factpro is called. Two outcomes delete the attempt: a refused token, and a failure certainly before reaching Factpro. In both, the number goes back only if it is still the last one taken (`nextNumber = number + 1`). Otherwise the gap stays; gaps are accepted as normal. |
| Numbers are ours | Yoyos sends `numero` explicitly (Factpro's example uses `"#"` for automatic numbering). Factpro answers `data.numero` as the full document id (`"B001-124"`), on `/documentos` and on `/consulta`. The gateway compares it with `documentIdOf(series, number)` = `` `${series}-${number}` ``, the same id `signed-xml.ts` checks in `cbc:ID`. This is assumption A1; its fallback never creates a second valid receipt. |
| No double issue | An attempt in doubt keeps its series and number forever. It is resolved only by `POST /consulta` with that series and number. A new attempt, with a new number, is allowed only after a definitive rejection. While the attempt is `pending` or `unconfirmed`, issuing again is refused (index plus `receiptLock`). A lookup failure of any kind leaves the attempt «Sin confirmar». No fallback re-sends the document or allows a new number. |
| Factpro call | Synchronous inside the web request, outside any database transaction. The whole issue answer must fit in 28 s, under the product's 30 s, counting Tx1: the send deadline is `min(22 s, started + 28 s − now − 4 s)` (`INVOICING_SEND_TIMEOUT_MS` = 22 s; 4 s are reserved for Tx2), so a slow Tx1 shortens the send instead of pushing the answer past 30 s. A shorter deadline only makes `unknown` earlier; no state rule changes. The XML fetch gets `min(5 s, started + 28 s − now)`; with less than 1 s left, the first XML fetch is left to the check due 5 minutes later. |
| Stuck attempts | The pending insert sets `nextCheckAt = requestedAt + 60 s` (`INVOICING_PENDING_RECOVERY_SECONDS`, above the send deadline). If no Tx2 moves it first, the scheduled check turns the attempt `unconfirmed` and looks it up. A crash between Tx1 and Tx2 therefore never leaves an attempt pending forever, and never re-sends with a new number. |
| Checks | There is one scheduled job, `check-electronic-receipts`, on the worker: every minute, standard queue, no retry, 58 s expiry. Within a run:<br>• It stops starting checks after 45 s (`INVOICING_CHECK_RUN_BUDGET_MS`) or when the job's `signal` aborts.<br>• Every external call's deadline is capped so the run ends by 52 s.<br>• The first company rotates with a pass sequence, as in `recover-due-stock-deductions`.<br>• Each company gets at most 5 checks per round; unused budget goes to companies that still have due receipts.<br>• Each receipt is **claimed** with a 2-minute lease (`checkClaimedUntil`) before Factpro is called, so an overlapping run or **Comprobar ahora** never looks it up twice.<br>• A scheduled check that needs the order row uses `FOR UPDATE SKIP LOCKED` and defers by one minute when a seller holds the row.<br>One predicate, `nextCheckAt <= now`, covers every due receipt. **Comprobar ahora** runs the same use case on demand, through the same claim. |
| Cadence | Computed by a pure rule; all initial values can be changed through the environment.<br>• «Sin confirmar»: every 5 min for 1 h, then hourly to 24 h.<br>• SUNAT confirmation: the first check 10 min after the issue (Factpro sends to SUNAT in a background task every 5 min), then hourly for 3 days.<br>• Missing XML: every 5 min for 1 h, then hourly for 3 days. |
| IGV: who computes it | Factpro v3 computes the document's base and IGV from `precio` (unit price including IGV) with `incluye_tax: true`. Yoyos sends no totals. Yoyos computes the same split per line from integer cents: `base = round_half_up(lineTotal × 100 / 118)` and `igv = lineTotal − base`. This split serves for the preview and for the stored values until the signed XML is stored. Factpro's rounding is undocumented (assumption A9). |
| IGV: reconciliation | The signed XML is the fiscal record. When it is stored, its document-level `TaxableAmount`, `TaxAmount` and `PayableAmount` are compared with the stored base, IGV and total:<br>• All three equal: `amountsCheck = 'matches'`.<br>• Payable equals the total but base or IGV differ: the stored base and IGV are overwritten with the XML's values, `amountsCheck = 'tax_adjusted'`, and a warn is logged.<br>• Payable differs from the order total: the stored values are kept, `amountsCheck = 'total_differs'`, and an error is logged. The receipt stays issued; it is a valid document.<br>The card always shows the stored values. The total cannot differ by construction: `Σ precio × cantidad` equals the order total in cents. |
| Token | Sealed with AES-256-GCM (Node `crypto`). The key is `INVOICING_TOKEN_KEY` (32 bytes, base64), one per environment. Each seal uses a random 12-byte IV, and the result is stored as one `bytea` column. The token is decrypted only inside the Factpro adapter, right before the request. After the save input, no domain or application type carries the clear token. |
| XML | Yoyos keeps the signed XML of every issued receipt in its own table, `ElectronicReceiptXml` (founder's acceptance criterion). Core fetches it from Factpro's `archivos.xml` right after recording the issue, within the request budget. It checks that the XML is the document it issued, reconciles the amounts, and stores it. If the fetch fails, the receipt is still «Emitida» (the issue does not depend on the copy), and the checks keep fetching it for 3 days. **Descargar XML** serves the stored copy. While the copy is missing, it fetches, stores and serves it on demand. |
| PDF | Core stores Factpro's `archivos` (pdf, xml, cdr) and serves the PDF through its own route, which fetches it from the stored link and streams it. Links never reach the browser or the logs, because they work as access links. The PDF bytes are not copied: the criterion names the XML, which is the legal document, and the PDF is its printable rendering. |
| What is stored per attempt | • Columns for identity, state, series, number, amounts (base, IGV, total), the amounts check, dates, the next check and the claim.<br>• JSONB `document`: the data sent (buyer, lines, totals, date) plus the issuer snapshot it was issued with (`taxId`, `legalName`, `establishmentCode`), as the product's «Information that is kept» requires.<br>• JSONB `provider`: Factpro's `data` and `archivos` (filename, hash, QR, amount in words, file links).<br>• SUNAT state code and Factpro's description.<br>• Rejection reason and Factpro's verbatim message.<br>• The signed XML, in `ElectronicReceiptXml`. |
| Web transport | React Router routes, with no new `/api` JSON routes:<br>• the page `settings/invoicing` (loader and action);<br>• resource routes for the order card (`orders/:orderId/receipt`: read, preview, issue), the check (`orders/:orderId/receipt/check`) and the downloads (`orders/:orderId/receipt/:receiptId/:file`).<br>Mobile does not call invoicing. |
| Card refresh | While the latest attempt is live, the card's 10 s refresh reads only that receipt's row: no `document` (except `document->'buyer'`), no `provider`, no order. Only a card without a live attempt reads the order, for `blocking` and `canIssueAgain`. The refresh pauses while the tab is hidden (`document.visibilityState`) and runs once when the tab is shown again, so open background tabs never poll for days. |
| Mobile contract | `orderAggregateSchema` gains `receiptLock: { status: "issued" \| "in_doubt" } \| null`. Mobile shows the freeze and the cancel line from it, and handles `409 ORDER_HAS_RECEIPT` as a refusal fallback. Mobile gets the state, not the document type: every mobile text is generic, and only the cancel line varies by state. The product text («yes/no with its type») is aligned when the draft is promoted. |
| Checkout contract | `publicCheckoutSchema` gains `deliveryLocked: boolean`, true while the order has a live receipt. The buyer never sees the receipt. |
| Chat messages | `isOpenForMessageItems` and the SQL candidate `findOpenChatOrderCandidate` also require `receiptLock` to be `null`. `messageOpenIntervals` does not read it (see section 15). |
| Request idempotency | The browser generates the `receiptId` (UUID) once per dialog attempt. A repeat with the same id returns the stored attempt in whatever state it has; this is an automatic replay after a lost answer. Another id while an attempt is live answers `409 RECEIPT_ALREADY_LIVE`. **Emitir de nuevo** generates a new id. |
| What the seller saw | The preview returns a `digest` of the lines, totals and document type. The issue request sends it back as `expectedDigest`. Core rebuilds the document under the order lock and, when the digests differ, answers `409 ORDER_CHANGED` with the fresh preview. |
| Tests against Factpro | A fake Factpro HTTP server (`features/invoicing/infrastructure/factpro/fake-factpro-server.ts`, test-only, Node `http`) implements `/documentos`, `/consulta`, `/empresas` and the `archivos` links in the v3 shape, scripted per test. Integration and E2E tests point `FACTPRO_API_URL` to it. CI makes no real network call. |
| Company isolation tests | Route-level tests: a user of company A who reads, issues, checks or downloads with B's ids gets not found. There is no per-table RLS test: memory records that new tenant tables do not require one, and the migration applies the standard policy. |
| Migrations | Plain Prisma migrations. Contracts change in place, since there are no production customers. |
| Deferred with real risk | Two items, both flagged in the product draft for Todoist tasks if the founder asks:<br>• Credit notes and voiding. A cancelled order keeps an issued receipt in Yoyos.<br>• The daily summary of boletas, if Factpro does not send it (A5). |

### Facts taken from Factpro's v3 documentation

The adapter is built on these facts, not on lorito's shape. Where they differ, the v3 documentation wins.

| Topic | Documented behavior used |
| --- | --- |
| Authentication | `Authorization: Bearer <token>` on every call. `GET /api/v3/empresas` answers «Autenticacion exitosa» for a valid token. |
| Issue | `POST /api/v3/documentos`. Body fields:<br>• `serie`, `numero`, `tipo_operacion` "1", `fecha_de_emision`, `moneda`, `enviar_automaticamente_al_cliente`, `formato_pdf`;<br>• `cliente { cliente_tipo_documento, cliente_numero_documento, cliente_denominacion, cliente_direccion, cliente_email, cliente_telefono }`;<br>• `items[] { unidad, codigo, descripcion, cantidad, precio, incluye_tax, tipo_tax, descuento }`;<br>• `condicion_de_pago[] { tipo_de_condicion, forma_de_pago, monto }`.<br>No totals are sent: Factpro computes them. No issuer block is sent: the issuer is the Factpro company that owns the token. The example has no `tipo_documento` and no `codigo_pais`: the document type is taken from the series (`B…` boleta, `F…` factura). Yoyos sends only the example's fields (A11). |
| Factpro codes | Client document: `1` «DOC.TRIB.NO.DOM.SIN.RUC» (SUNAT `0`, used for «Clientes Varios», A10), `2` DNI, `3` CE, `4` RUC, `5` passport. `tipo_tax` `1` is IGV 18 %. |
| Answer | `{ exito, mensaje, data: { numero, archivo, letras, hash, qr, tipo_estado, descripcion_estado }, archivos: { pdf, xml, cdr }, eventos[] }`. `data.numero` is the full document id, for example `"F100-82"`, not the number alone. A failure is `{ exito: false, mensaje }`, and the docs' example has `mensaje: null`. |
| Lookup | `POST /api/v3/consulta { serie, numero }` answers in the same shape. This settles the old A1: the lookup exists. |
| SUNAT state | `tipo_estado`: `01` registrado, `03` enviado sin respuesta, `05` aceptado, `09` rechazado, `11` anulado, `13` por anular, `19` sin respuesta. |
| Sending to SUNAT | A document is registered synchronously («01 REGISTRADO»). Without automatic CDR, Factpro sends it to SUNAT in a background task every 5 minutes; with automatic CDR on, it sends at once. |
| Not documented | HTTP status codes; the "not found" lookup answer; the duplicate-number message; rounding; the daily summary; whether `archivos` links need the token and whether the XML is plain or zipped; idempotency; rate-limit numbers. Everything in this list is an assumption below. |

### Assumptions about Factpro (not settled by the v3 docs)

Each assumption names the behavior the design falls back to when implementation or the provider proves it false. The only integration point is the Factpro adapter. Every assumption is in the final manual check list (section 14).

| # | Assumption | Fallback if false |
| --- | --- | --- |
| A1 | An explicit `numero` in `/documentos` is honored: a success answers `data.numero` equal to `documentIdOf(series, number)` (`"B001-124"` for series B001 and number 124). A `/consulta` "found" answer carries the same id. The comparison is on that full string, trimmed and upper-cased, never on the integer alone. | The gateway classifies an answer whose id differs as `unknown` (stage `number_mismatch`) and logs `electronic_receipt_number_mismatch`. The receipt stays «Sin confirmar» with its checks stopped (`nextCheckAt` null) and the text «revísala en Factpro». No second valid receipt can follow. The adapter then switches to the confirmed numbering before any customer uses it. |
| A2 | A missing document answers `/consulta` with `exito: false` and a message identifiable as "not found", or HTTP 404. A document still missing 10 min after it was sent (`INVOICING_NOT_FOUND_GRACE_SECONDS`, initial 600) never appears later: the docs say registration is synchronous. Only then is "not found" definitive, giving `rejected` with reason `not_registered`. | If "not found" cannot be told apart from other failures, the check never concludes `not_registered`. The receipt stays «Sin confirmar» until its checks stop, with «revísala en Factpro». A wrong guess can never allow a second valid receipt. |
| A3 | `exito: false` on `/documentos` means Factpro did not register the document. A duplicate number has a message identifiable as "duplicated" (reason `duplicate_number`). The docs' failure example has `mensaje: null`, so the message can be missing. | If a document answered `exito: false` turns out to be registered (seen in the manual check), that classification becomes `unknown`, so it is looked up before a new number is allowed. An unidentifiable duplicate is shown as `provider_rejected` with Factpro's verbatim text. A `null` message is stored as `null`, and the card then shows the rejection without the «Detalle de Factpro:» line. |
| A4 | A refused token answers HTTP 401 or 403. | `exito: false` and any 401/403 trigger one `GET /empresas` with the same token, under a 3 s deadline. An authentication failure there classifies the issue as `token_refused`. A success, or an unreachable `/empresas`, classifies it as `provider_rejected`. |
| A5 | Factpro takes boletas to SUNAT by itself (directly or by daily summary), and `tipo_estado` eventually reaches `05` or `09`. | Boletas stay «SUNAT: por confirmar» after 3 days of checks. The deferred task in the product draft covers sending the summary. |
| A6 | A factura without a buyer address is accepted (product assumption). `cliente_direccion` is sent as `"-"`. | The field becomes required in the dialog (product draft). |
| A7 | Factpro's `archivos.pdf` and `archivos.xml` can be fetched server-side without the token, and `archivos.xml` answers the signed XML as text, not zipped. | Without the token: the adapter adds the bearer token, read and decrypted as for issuing. Zipped: the adapter extracts the single `.xml` entry before the checks of section 5.10. |
| A8 | The issuer on the signed document is the Factpro company that owns the token, and its RUC equals the profile's RUC. The profile's address, ubigeo and establishment code are not sent. | Storing the XML compares its issuer RUC (`cac:AccountingSupplierParty`) with the profile's and logs `electronic_receipt_issuer_differs` (warn). The receipt stays issued. The settings page text asks the seller to use their own token. |
| A9 | Factpro computes each line's base as the line total divided by 1.18, rounded half up to 2 decimals, and sums the lines. | Reconciliation on storing the XML (section 6.3) makes the stored values those of the signed document and logs the difference. Nothing else changes. |
| A10 | «Clientes Varios» on a boleta is client document type `1` (no document), number `"00000000"` and that name. | Document type `2` (DNI) with `"00000000"`, changed only in the payload mapping. |
| A11 | `/documentos` takes the document type from the series prefix, and accepts a body without `tipo_documento` and `cliente.codigo_pais` (both absent from the v3 example). | If Factpro refuses a body without them, the mapping adds `tipo_documento` (`"03"` boleta, `"01"` factura) and `codigo_pais` `"PE"`; the change is in `factpro-payload.ts` only. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Order aggregate and state machine | `apps/core/src/features/orders/domain/order-state-machine.ts` (`OrderAggregate`, `RatedDeliverySelection`, `DeliveryPricing`, `canSetDelivery`, item transitions) | Reused. Gains `receiptLock`, `ReceiptLock` and `OrderForReceipt`. |
| Edit locks | `orders/domain/order-edit.ts` (`checkLocks`: `ORDER_CANCELLED`, `DELIVERY_LOCKED`; `DeliveryEdit` replace/amend; `DeliveryAmendment`; `amendDelivery`) | Gains the receipt lock for items and replacement, and `deliveryAmendmentOf`. |
| Item edits | `orders/application/edit-order.ts`, `apply-items-edit.ts` (web save, `PATCH /api/orders/:id/items`, review corrections) | Refuse when locked. |
| Delivery writes | `orders/application/set-delivery.ts` (`PUT /:id/delivery`, always re-quotes); `checkout.ts` (`confirmCheckoutDelivery`, which replaces through `canSetDelivery`) | Amendment-or-refusal when locked (section 5.12). |
| Chat closure | `orders/domain/message-order.ts` (`isOpenForMessageItems`); `orders/infrastructure/order-repository.ts` (`findOpenChatOrderCandidate`); `domain/message-changes.ts` (undo → `order_moved_on`); `domain/order-review.ts` | Gain `receiptLock === null`. |
| Order row lock | `withLockedForUpdate` in `apps/core/src/shared/infrastructure/persistance.ts`; `findOrderForUpdate` in `order-repository.ts` | Reused by `findOrderForReceipt`. |
| Transactions | `withinTransaction(callback, { lockTimeoutMs, statementTimeoutMs })` | Reused, with 2000 / 3000 ms as other producers use. |
| Scheduled job shape | `orders/application/recover-due-stock-deductions.ts` (`passSequence` rotation, `passBudget`, `SKIP LOCKED`, own tenant transaction per item); `composition/scheduled-jobs.ts` (`stockDeductionRecoveryPolicy`: no retry, 58 s, standard) | Same shape for the checks job. |
| Payment coverage | `paymentSummary` in the state machine (`status: "paid"` when confirmed payments cover the total; takes the full `OrderAggregate`) | Reused by orders inside `orderForReceiptOf`; invoicing reads only `paymentStatus`. |
| Aggregate contract | `orderAggregateSchema` in `shared/contracts/orders.ts` (strict) | Gains `receiptLock`. |
| Buyer checkout contract | `publicCheckoutSchema` in `shared/contracts/order-checkout.ts` (strict) | Gains `deliveryLocked`. |
| Company country | `Company.country` (NOT NULL with CHECK); `ReadyAccess.company.country` in `users/application/user-access.ts` (confirmed by the gate) | Reused to gate the feature. |
| Peru geography | `shared/peru-geography.ts` | Reused for the profile's district. |
| Lima day | `shared/orders-date.ts` (`limaCalendarDay`) | Reused for `fecha_de_emision`. |
| Settings pages | `apps/core/app/routes/payment-settings.tsx`; `app/routes.ts` | Pattern reused for `settings/invoicing`. |
| Order view | `apps/core/app/routes/order-detail.tsx` (loads the aggregate through `orders.getAggregate`); `orders/presentation/order-view*.tsx` and the cards | Gains the card, lock notes and cancel line. |
| Cross-company job listing | `SECURITY DEFINER` functions (`docs/persistence.md`) | Pattern reused for due checks. |
| Logger | `apps/core/src/shared/infrastructure/logger.ts` (`redact` includes `token`, `authorization`, `body`, `url`, `address`, `name`) | Fallback only. The design never passes the token or payload to the logger. |
| Mobile order screens | `apps/mobile/src/features/orders/presentation/order-detail-screen.tsx`, `order-delivery-screen.tsx` (saves through `PUT /delivery`), `order-items-editor.tsx`; `infrastructure/order-api.ts` | Gain the lock. |
| XML parsing | None in core | New dependency `fast-xml-parser` (pure JavaScript), used only in the invoicing infrastructure. |
| Encryption | None in core | New `token-seal.ts` in the invoicing infrastructure. |
| Factpro reference | `~/lorito-killer/src/document/factpro/{types,gateway}.ts` | Only its field vocabulary is reused. Its shape (`valor_unitario`, totals, `success`/`links`, `response.code`) is replaced by v3. Its payload logging is not repeated. |
| Fiscal data, receipts, series | — | Do not exist. |

## 4. Gaps this design closes

1. No place stores a company's fiscal data, series or provider token (→ section 7, T4).
2. Core has no secret storage (→ section 6.5, T4).
3. No receipt entity, numbering or one-live-per-order guarantee exists (→ sections 7 and 11, T5).
4. No IGV split exists for prices that include IGV, and nothing reconciles amounts with the signed document (→ section 6.3, T1, T5).
5. No provider adapter, in-doubt handling or bounded checks exist (→ sections 5.4–5.6 and 9, T5, T7).
6. Orders does not know an order is invoiced, so every edit path would change an issued order, and mobile has no amend path (→ sections 5.11 and 5.12, T2).
7. Mobile and checkout cannot show the freeze up front (→ sections 8 and 10, T2, T3).
8. No web surface exists (→ T4, T6).

## 5. Use cases

All invoicing use cases share these rules:
- they take `access: SellerAccess = { companyId, userId, country }`, built by presentation from the session;
- they return `Result`;
- they answer `INVOICING_UNAVAILABLE` when `invoicingCountryOf(access.country)` is `null`.

Shared error members:

```ts
type InvoicingUnavailable = Readonly<{ code: "INVOICING_UNAVAILABLE"; message: string }>;
type PersistenceUnavailable = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
```

### 5.1 `getFiscalProfile` (invoicing)

- `input`: none. `access`: `SellerAccess`.
- `deps`: `findFiscalProfile(companyId) → Result<FiscalProfileView | null, PersistenceUnavailable | InvalidStoredData>`.
- Output: `FiscalProfileView | null`, where `null` means the profile was never configured. `FiscalProfileView` has `tokenSaved: true` and no token field.

### 5.2 `saveFiscalProfile` (invoicing)

- `input`: `{ issuer: { taxId, legalName, tradeName: string | null, address, districtCode, establishmentCode }, series: { boleta: { series, nextNumber }, factura: { series, nextNumber } }, token: { kind: "keep" } | { kind: "replace"; value: string } }`.
- `deps`:
  - `transaction(companyId, work)`;
  - `lockFiscalProfile(companyId) → Result<StoredProfileState | null, PersistenceUnavailable>`: locks the profile row and both series rows `FOR UPDATE`. `StoredProfileState` holds the current series and whether a token is saved.
  - `findLastUsedNumber(series) → Result<number | null, PersistenceUnavailable>`: the highest number of any attempt with that series, filtering `"companyId"` explicitly (backward scan of the unique `(companyId, series, number)`).
  - `saveFiscalProfile(profile: ValidFiscalProfile, token: { kind: "keep" } | { kind: "replace"; sealed: SealedToken }) → Result<null, PersistenceUnavailable>`;
  - `sealToken(token: ProviderToken) → Result<SealedToken, TokenSealUnavailable>`.
- Errors:
  - `INVALID_FISCAL_PROFILE`, with `issues: { field, rule }[]`, where `rule` is `required`, `format`, or `not_above_last_used` with `lastUsed`;
  - `TOKEN_REQUIRED` (keep, with nothing saved);
  - `TOKEN_SEAL_UNAVAILABLE`;
  - `PERSISTENCE_UNAVAILABLE`;
  - `INVOICING_UNAVAILABLE`.
- Flow:
  1. Parse the issuer and series with the Peru rules.
  2. Seal the token if it is replaced, before the transaction.
  3. In the transaction: lock; refuse `keep` when no token is saved. For each series that equals the stored one or was used before, check that `nextNumber` is greater than `findLastUsedNumber`. Save and commit.
  4. Log `fiscal_profile_saved`.

  A repeat with the same data is harmless. That lets the form resolve criterion 25: when a save gets no answer, the form shows «No sabemos si se guardaron tus datos. Verificando…», reloads the profile and compares it with what was sent (T4).

### 5.3 `previewReceipt` (invoicing)

- `input`: `{ orderId, documentType: "boleta" | "factura" }`.
- `deps`: `findOrderForReceipt(orderId)` (orders capability, without a lock here), `findFiscalProfile`, `findLatestReceipt(orderId)`, `clock`.
- Output: `ReceiptPreview = { documentType, series, issueDate, lines, totals, buyerRequiredAbove: Money, digest }`, or the order's blocking reason.
- Errors: `ORDER_NOT_FOUND`, `PROFILE_INCOMPLETE`, `ORDER_NOT_PAID`, `DELIVERY_UNDEFINED`, `ORDER_CANCELLED`, `NOTHING_TO_INVOICE` (total S/ 0.00), `RECEIPT_ALREADY_LIVE`.
- `totals` is Yoyos's split (section 6.3). The preview says nothing about reconciliation: the seller sees the split that SUNAT's rule produces.

### 5.4 `issueReceipt` (invoicing)

- `input`: `{ receiptId: ReceiptId; orderId: OrderId; documentType; buyer: unknown; expectedDigest: string }`.
- `access`: `SellerAccess`.
- `deps`:

```ts
export type IssueReceiptDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, IssueReceiptError>>) => Promise<Result<T, IssueReceiptError>>;
  findOrderForReceipt: (orderId: OrderId) => Promise<Result<OrderForReceipt | null, PersistenceUnavailable | InvalidStoredData>>; // FOR UPDATE inside the transaction
  lockOrderReceiptLock: (orderId: OrderId, options: Readonly<{ skipLocked: false }>) => Promise<Result<ReceiptLock | null, PersistenceUnavailable | InvalidStoredData>>; // Tx2: row lock only
  setReceiptLock: (orderId: OrderId, lock: ReceiptLock | null) => Promise<Result<null, PersistenceUnavailable>>;
  findFiscalProfile: (companyId: CompanyId) => Promise<Result<FiscalProfileView | null, PersistenceUnavailable | InvalidStoredData>>;
  findReceipt: (receiptId: ReceiptId) => Promise<Result<Receipt | null, PersistenceUnavailable | InvalidStoredData>>;
  takeNextNumber: (documentType: DocumentType) => Promise<Result<Readonly<{ series: Series; number: ReceiptNumber }>, PersistenceUnavailable>>;
  returnNumber: (documentType: DocumentType, series: Series, number: ReceiptNumber) => Promise<Result<boolean, PersistenceUnavailable>>; // true when given back
  insertPendingReceipt: (receipt: PendingReceipt) => Promise<Result<null, PersistenceUnavailable | Readonly<{ code: "RECEIPT_ALREADY_LIVE" | "RECEIPT_ID_CONFLICT"; message: string }>>>;
  saveReceiptOutcome: (change: ReceiptChange) => Promise<Result<null, PersistenceUnavailable>>; // conditional on the expected stored status
  deleteReceipt: (receiptId: ReceiptId) => Promise<Result<null, PersistenceUnavailable>>;
  sendReceipt: (companyId: CompanyId, document: ReceiptDocument, signal: AbortSignal) => Promise<SendOutcome>; // never throws: every answer is an outcome
  storeReceiptXml: (receipt: IssuedReceipt, signal: AbortSignal) => Promise<Result<IssuedReceipt, XmlUnavailable>>; // 5.10, composed
  clock: () => Date;
}>;
```

- Output: the stored `Receipt` after the attempt.
- Errors: those of 5.3, plus:
  - `INVALID_BUYER`, with `issues`;
  - `ORDER_CHANGED`, with the fresh `ReceiptPreview`;
  - `RECEIPT_ID_CONFLICT`, when the id exists for another order, or for another company (primary-key violation on insert);
  - `TOKEN_REFUSED`;
  - `PROVIDER_UNREACHABLE`, when the document was certainly not sent;
  - `PERSISTENCE_UNAVAILABLE`.
- Flow (`started` = `clock()` on entry):
  1. Without I/O, parse the buyer with the Peru rules for the document type. Outside a transaction, read the profile (`PROFILE_INCOMPLETE` when `null`) and check for a replay with `findReceipt(receiptId)`:
     - the id exists for this order: return it;
     - it exists for another order: `RECEIPT_ID_CONFLICT`.
  2. **Tx1** (company scope, lock 2000 ms, statement 3000 ms):
     1. `findOrderForReceipt` locks the order row `FOR UPDATE`.
     2. Apply `canIssue(order)`: not cancelled, paid, delivery defined, total > 0, `receiptLock === null`.
     3. Build the `ReceiptDocument` (lines, IGV split, buyer, the issuer snapshot from the profile read in step 1, Lima date from `clock`) and its digest. If the digest differs from `expectedDigest`, answer `ORDER_CHANGED`.
     4. Check the S/ 700.00 boleta rule against the built total.
     5. `takeNextNumber`, then `insertPendingReceipt` with `nextCheckAt = requestedAt + 60 s`.
     6. `setReceiptLock(orderId, { receiptId, status: "in_doubt" })`.
     7. Commit.
  3. Outside any transaction, call `sendReceipt` with an `AbortSignal` of `min(22 s, started + 28 s − now − 4 s)`.
  4. **Tx2** (company scope, lock 2000 ms, statement 3000 ms, transaction timer 4000 ms): `lockOrderReceiptLock(orderId, { skipLocked: false })` locks the order row only (no aggregate load), then the receipt. Apply the outcome with the receipt state machine. The write is conditional on the stored status still being `pending` or `unconfirmed`: a late Tx2, after the recovery check turned the receipt `unconfirmed`, still records a definitive answer. The write also clears `checkClaimedUntil`. With these timeouts a blocked Tx2 fails within about 4 s, so the answer stays inside the 28 s budget; the failure is step 6.

| `SendOutcome` | Receipt | Order lock | Result |
| --- | --- | --- | --- |
| `issued` (with `provider` and `sunat` from `tipo_estado`) | `issued`; `issuedAt` = now; `xmlStoredAt` null; `nextCheckAt` per rule (XML in 5 min) | `{ status: "issued" }` | `ok(receipt)` |
| `rejected` (reason `provider_rejected` or `duplicate_number`; verbatim message) | `rejected` | `null` | `ok(receipt)` |
| `token_refused` | deleted; `returnNumber` | `null` | `err(TOKEN_REFUSED)` |
| `not_reached` (DNS, connection refused, or TLS before the request was written) | deleted; `returnNumber` | `null` | `err(PROVIDER_UNREACHABLE)` |
| `unknown` (deadline, connection cut after writing, 5xx, 429, unreadable body, number mismatch under A1) | `unconfirmed`; `nextCheckAt` = now + 5 min (or `null` for a number mismatch) | `{ status: "in_doubt" }` | `ok(receipt)` |

  5. Only when Tx2 recorded `issued`, run `storeReceiptXml` (5.10) with a deadline of `min(5 s, started + 28 s − now)`, skipped below 1 s. The step reconciles the amounts. A failure is logged and leaves `xmlStoredAt` null. The answer is the issued receipt either way, and the check for the XML is due in 5 min.
  6. If Tx2 fails, log `electronic_receipt_result_not_saved` and answer the stored `pending` receipt. Its `nextCheckAt` (`requestedAt + 60 s`) makes the job turn it `unconfirmed` and look it up. Factpro's answer is lost, but the series and number are not.

### 5.5 `checkReceipt` (invoicing)

- `input`: `{ receiptId }` with `trigger: "manual"`, or a `ClaimedReceipt` (the row the job's claim returned) with `trigger: "scheduled"`.
- `deps`:
  - `transaction`;
  - `claimReceipt(receiptId, now, leaseUntil) → Result<ClaimedReceipt | "claimed_elsewhere" | null, …>` (manual only; `null` = not found);
  - `lockOrderReceiptLock(orderId, { skipLocked }) → Result<ReceiptLock | null | "skipped", …>` (orders capability, 5.9);
  - `setReceiptLock`;
  - `saveCheckResult(change)`: conditional on the expected status; clears the claim and sets `nextCheckAt`;
  - `deferCheck(receiptId, nextCheckAt)`: clears the claim;
  - `lookupReceipt(companyId, { series, number }, signal) → LookupOutcome`: `POST /consulta`;
  - `storeReceiptXml`;
  - `clock`.
- `ClaimedReceipt` is the receipt without `document`, which a check never needs.
- Output: the `Receipt` after the check.
- Errors:
  - `RECEIPT_NOT_FOUND`;
  - `NOTHING_TO_CHECK`: the state needs no check (`rejected`; `pending` younger than 60 s; or `issued` with SUNAT final and the XML stored);
  - `CHECK_IN_PROGRESS` (manual only): another check holds the claim; the card shows «No pudimos comprobarlo. Inténtalo en unos minutos.»;
  - `CHECK_INCONCLUSIVE`: Factpro unreachable or the answer not definitive. The receipt is unchanged except `nextCheckAt`.
  - `PERSISTENCE_UNAVAILABLE`.
- Flow:
  1. **Claim.**
     - Manual: `claimReceipt` sets `checkClaimedUntil = now + 2 min` (`INVOICING_CHECK_LEASE_SECONDS`) only if no live claim exists, in one `UPDATE … RETURNING`. A manual check does not require the receipt to be due.
     - Scheduled: the job already claimed the row (5.6).
  2. **Decide what is needed**, without I/O:
     - a `pending` receipt older than 60 s is treated as `unconfirmed` (stage `stuck_pending`);
     - `unconfirmed`, or `issued` with SUNAT pending: look up;
     - `issued` with SUNAT final and no XML: only `storeReceiptXml`.
  3. **Lookup**, outside transactions, with a deadline of `min(10 s, run cap)` (`INVOICING_CHECK_TIMEOUT_MS`).
  4. **Write.** If the transition changes the order lock (found, not registered, SUNAT rejected), open a transaction and call `lockOrderReceiptLock`:
     - scheduled: with `skipLocked`. `"skipped"` → `deferCheck(now + 1 min)`, and the lookup result is dropped.
     - manual: blocking.

     The whole write transaction uses one set of timeouts per trigger: scheduled lock 1000 / statement 1000 / timer 3000 ms, as the stock job; manual lock 2000 / statement 3000 / timer 4000 ms, as Tx2. Then write the receipt conditionally and set the lock. Transitions that keep the lock write only the receipt row, with no order lock.
  5. **XML.** When the receipt is (or becomes) `issued` without `xmlStoredAt`, run `storeReceiptXml` with `min(5 s, run cap)`. A receipt resolved from «Sin confirmar» therefore gets its XML in the same check; the lookup's `archivos` gives the link.

| Stored | Lookup (`tipo_estado` when found) | Next |
| --- | --- | --- |
| `pending`, younger than 60 s | not called | unchanged, claim released (`NOTHING_TO_CHECK`): the issue request is still waiting |
| `unconfirmed` (or stuck `pending`) | found with `data.numero` = `documentIdOf(series, number)`, any `tipo_estado` except `09` | `issued` with provider data and SUNAT from the code; lock `issued` |
| `unconfirmed` | found with `09` | `rejected` `sunat_rejected`; lock `null` |
| `unconfirmed` | not found, and sent more than the grace ago (A2) | `rejected` `not_registered`; lock `null` |
| `unconfirmed` | not found within the grace; unreachable; unreadable | stays (`unconfirmed`); `nextCheckAt` per rule; `CHECK_INCONCLUSIVE` |
| `issued`, SUNAT pending | `05` | SUNAT accepted |
| `issued`, SUNAT pending | `09` | `rejected` `sunat_rejected` with Factpro's description; lock `null` |
| `issued`, SUNAT pending | `11` or `13` (voided in Factpro) | SUNAT `voided` with the description; checks for SUNAT stop; the receipt stays issued (voiding is out of scope) |
| `issued`, SUNAT pending | `01`, `03`, `19` | unchanged; `nextCheckAt` per rule (`null` after 3 days) |
| `issued`, XML not stored | not needed | `storeReceiptXml`; success sets `xmlStoredAt` and the amounts check |

   A "found" answer whose `data.numero` is another id is `unknown` with stage `number_mismatch` (A1): the receipt stays as it is, its checks stop, and the error is logged.

   Writes are conditional on the status read when claiming. A concurrent issue Tx2 that already moved the receipt makes this check return the stored receipt.

### 5.6 `runDueReceiptChecks` (invoicing, scheduled)

```ts
export type RunDueReceiptChecksDependencies = Readonly<{
  /** Definer function: company ids with nextCheckAt <= now and no live claim; one statement. */
  listCompaniesWithDueChecks: (now: Date) => Promise<Result<readonly CompanyId[], PersistenceUnavailable>>;
  /** Under the company's RLS, one statement: claims the earliest due, unclaimed receipt (FOR UPDATE SKIP LOCKED inside) and returns it without `document`. */
  claimNextDueReceipt: (companyId: CompanyId, now: Date, leaseUntil: Date) => Promise<Result<ClaimedReceipt | null, PersistenceUnavailable | InvalidStoredData>>;
  checkClaimed: (companyId: CompanyId, receipt: ClaimedReceipt, signal: AbortSignal) => Promise<Result<CheckSummary, CheckReceiptError>>;
  passSequence: () => number;
  budget: Readonly<{ startCutoffMs: number; hardEndMs: number; perCompanyPerRound: number }>; // 45 000, 52 000, 5
  log: InvoicingLog;
  clock: () => Date;
}>;
export async function runDueReceiptChecks(signal: AbortSignal, deps: RunDueReceiptChecksDependencies): Promise<Result<ChecksRunOutput, PersistenceUnavailable>>;
```

- **Rotation.** The companies are ordered by id and rotated by `passSequence() % n`, as in `recover-due-stock-deductions`, so no company is always last.
- **Rounds.** In each round, each company in turn claims and checks one receipt at a time, up to 5. A company whose claim returns `null` leaves the run: later rounds serve only the companies that filled their share, as `recover-due-stock-deductions` does with `filled`. Another round runs only while the budget remains and some company filled its share. Budget a company does not use goes to the others.
- **Budget.** No new claim starts after `startCutoffMs` or once `signal` aborts. Each check receives `AbortSignal.any([signal, timeout(hardEndMs − elapsed)])`, so the lookup and XML deadlines never run past 52 s. A receipt claimed but cut by the deadline is written as inconclusive (`nextCheckAt` per rule), with its claim cleared. If that write fails, the 2-minute lease expires before the run after next.
- **Overlap.** A claim is an `UPDATE … SET "checkClaimedUntil" = $leaseUntil WHERE id = (SELECT id … WHERE "nextCheckAt" <= $now AND ("checkClaimedUntil" IS NULL OR "checkClaimedUntil" < $now) ORDER BY "nextCheckAt" LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING …`. Two runs, or a run and **Comprobar ahora**, never hold the same receipt, so Factpro is called once per receipt per due time. The claim repeats `"companyId" = $companyId` explicitly in the inner select, as `message-trace-repository.ts` does, so it is a plain range on the `(companyId, nextCheckAt)` index rather than relying on the RLS qualifier; `findLatestReceiptCard` and `findLastUsedNumber` repeat it the same way on their `companyId`-leading indexes.
- **Failures.** A failing company is counted in `failedCompanies` and the others continue.
- **Output.** `{ pass, companies, checked, resolved, inconclusive, deferredLocked, failedCompanies, budgetExhausted, listCompaniesMs, durationMs }`, logged once per run.
- **Steady load under A5.** About 100 boletas a day leave about 100 receipts with SUNAT pending, each looked up hourly. That is about 2 lookups a minute per such company, well inside one run's budget. When Factpro is slow, the budget caps a run at about 4 to 5 lookups of 10 s, and the rest wait for the next minute without duplicates.
- **Throughput ceiling.** Checks in a run are sequential, so a run serves about 45 s divided by the time per check: around 45 checks a minute for all companies at 1 s each. A company with 100 boletas a day waiting for SUNAT costs about 1.7 lookups a minute, so the ceiling is a few dozen such companies before due receipts start to lag. That is ample with no customers. The `electronic_receipt_checks_run` warn with `budgetExhausted: true` is the signal to revisit the cadence or run checks concurrently (section 15).

### 5.7 `readOrderReceipt` and `readReceiptCard` (invoicing)

- `readOrderReceipt({ order: OrderForReceipt }, access, deps)` is used by the order-detail loader. It passes `orderForReceiptOf` of the aggregate it already loaded, so the order is not read twice, and gets `OrderReceiptCard`.
- `readReceiptCard({ orderId }, access, deps)` is used by the card resource route on refresh:
  1. `findLatestReceiptCard(orderId)` (filtering `"companyId"` explicitly) reads one indexed row: the columns plus `document->'buyer'`, without `document` or `provider`.
  2. If that attempt is live, the card is built from it alone.
  3. Otherwise (no attempt, or a rejected one), it reads `findOrderForReceipt` (no lock) for `blocking` and `canIssueAgain`.
- `OrderReceiptCard` = `{ kind: "unavailable" } | { kind: "no_profile" } | { kind: "none"; blocking: IssueBlock | null } | { kind: "attempt"; receipt: ReceiptCardRow; blocking: IssueBlock | null }`, where `IssueBlock` is `order_cancelled | not_paid | delivery_undefined | nothing_to_invoice`.

### 5.8 `downloadReceiptFile` (invoicing)

- `input`: `{ orderId, receiptId, file: "pdf" | "xml" }`.
- `deps`:
  - `findReceipt`;
  - `findReceiptXml(receiptId) → Result<SignedXml | null, PersistenceUnavailable>`;
  - `storeReceiptXml` (5.10);
  - `fetchProviderFile(companyId, link, signal) → Result<ReadableFile, FileUnavailable>`.
- XML: the stored copy. When it is missing, `storeReceiptXml` (5 s), then the stored copy. PDF: streamed from `provider.files.pdf`, with a first-byte deadline of 10 s (`INVOICING_PDF_FIRST_BYTE_TIMEOUT_MS`) and an idle deadline of 15 s between chunks (`INVOICING_PDF_IDLE_TIMEOUT_MS`). A first-byte timeout is `FILE_UNAVAILABLE` (503); an idle timeout after streaming started aborts the upstream socket and ends the response, and is logged as `electronic_receipt_file_failed`.
- Errors: `RECEIPT_NOT_FOUND` (also for another order or company); `FILE_UNAVAILABLE` (not issued, or Factpro failed and no copy exists).

### 5.9 Orders capabilities (public, `orders/composition.ts`)

- `findOrderForReceipt(orderId) → Result<OrderForReceipt | null, …>`:
  - inside an active transaction, it locks the order row like `findOrderForUpdate`;
  - without a transaction (the preview), it reads without a lock.
  - It returns `orderForReceiptOf(aggregate)`: `Pick<OrderAggregate, "id" | "number" | "cancelled" | "items" | "delivery" | "deliveryCharge" | "total" | "receiptLock">` plus `paymentStatus: "paid" | "pending"` from `paymentSummary`.
- `lockOrderReceiptLock(orderId, { skipLocked: boolean }) → Result<ReceiptLock | null | "skipped", PersistenceUnavailable | InvalidStoredData>`: lock only. It runs `SELECT id, "receiptLock" FROM "Order" WHERE id = $1 FOR UPDATE [SKIP LOCKED]`, loads no items, payments or buyer, and answers `"skipped"` when the row is held. Checks use it instead of `findOrderForReceipt`.
- `setReceiptLock(orderId, lock: ReceiptLock | null) → Result<null, PersistenceUnavailable>`: writes only `Order.receiptLock`. It requires the active transaction of the order's company.

### 5.10 `storeReceiptXml` (invoicing; a step shared by 5.4, 5.5 and 5.8)

- `input`: an `issued` receipt.
- `deps`:
  - `fetchProviderFile` (the stored `provider.files.xml`);
  - `readSignedXml(bytes) → Result<SignedXmlFacts, XmlInvalid>`: infrastructure, on `fast-xml-parser`. It returns `{ xml, documentId, issuerTaxId, amounts: { taxable, igv, payable } }` from the document-level UBL elements `cbc:ID`, `cac:AccountingSupplierParty`, `cac:TaxTotal/cbc:TaxAmount`, `cac:TaxTotal/cac:TaxSubtotal/cbc:TaxableAmount` and `cac:LegalMonetaryTotal/cbc:PayableAmount`.
  - `saveReceiptXml(receiptId, xml, fetchedAt, amounts: StoredAmounts, amountsCheck) → Result<null, PersistenceUnavailable>`: in one short transaction, inserts with `ON CONFLICT DO NOTHING`, sets `xmlStoredAt` and `amountsCheck`, and updates `taxableAmount`/`igvAmount` when adjusted.
  - `clock`.
- Flow:
  1. Fetch.
  2. Check, in pure code (`domain/signed-xml.ts`): UTF-8, at most 2 MB (`INVOICING_XML_MAX_BYTES`), `documentId` equal to `series-number` (`B001-124`).
  3. `reconcileAmounts(stored, signed)` (pure, section 6.3).
  4. Compare the issuer RUC with the profile (A8, log only).
  5. Save.

  A copy is written once and never replaced.
- Errors (`XmlUnavailable`):
  - `XML_FETCH_FAILED`: unreachable, non-2xx, or deadline;
  - `XML_INVALID`: empty, too large, not XML, another document's id, or missing amounts;
  - `PERSISTENCE_UNAVAILABLE`.

  None of them changes the receipt's state.

### 5.11 Existing orders use cases that change

| Use case | Change |
| --- | --- |
| `editOrder` (`edit-order.ts`; `checkLocks` in `domain/order-edit.ts`) | The items part, or a delivery **replacement**, on an order with `receiptLock` → `ORDER_HAS_RECEIPT`. It comes after `ORDER_CANCELLED` and `DELIVERY_LOCKED`, so those keep precedence. Customer and delivery **amendments** stay allowed. Already-applied parts are still dropped first, so a replay succeeds. |
| `applyItemsEdit` (mobile `PATCH /:id/items`, review corrections) | Same `ORDER_HAS_RECEIPT`. |
| `setDelivery` (`PUT /:id/delivery`, mobile) | Amendment or refusal when locked (5.12). Unchanged without a lock. |
| `confirmCheckoutDelivery` | `kind: "replace"` on a locked order → `ORDER_HAS_RECEIPT` (buyer text in the product). `kind: "keep"` with a new recipient stays allowed. `checkoutView` sets `deliveryLocked`. |
| `undoMessageChanges`, order review corrections | Refused through `isOpenForMessageItems` (`order_moved_on`). The web shows the lock text when `receiptLock` is set (criterion 32). |
| `applyChatMessage` | No code change: the candidate query and `isOpenForMessageItems` exclude locked orders, so the chat reads the order as `closed`. |
| `cancelOrder` | No change: cancelling is allowed and restores stock. `receiptLock` stays, because the receipt stays live. |
| Payment register, approve, reject, void | No change: they never touch `receiptLock`. |

### 5.12 Delivery edits from mobile on a frozen order (`set-delivery.ts`)

Mobile's delivery screen saves the whole `RatedDeliverySelection` through `PUT /api/orders/:id/delivery` with `expectedPrice`. On a frozen order, mobile disables method, district, rate and agency, so a valid save differs from the stored delivery only in fields `DeliveryAmendment` already covers.

```ts
/** orders/domain/order-edit.ts — pure. Null when the selection changes anything priced. */
export function deliveryAmendmentOf(stored: OrderDelivery, selection: RatedDeliverySelection): DeliveryAmendment | null;
```

The name differs on purpose from `amendmentOf(delivery: DeliveryDraft)` in `orders/presentation/order-view-state.ts`, which decides the same thing for the web form's draft. T2 adds a test that runs both on the same cases (same method, rate, district and agency → amendment; any of them changed → not), so web and mobile cannot drift.

| Stored method | It is an amendment when the selection keeps… | Amendment |
| --- | --- | --- |
| `home` | method `home`, the same `rateId` and `destination.districtCode` | `{ recipient, address, instructions }` |
| `agency` | method `agency`, the same `rateId`, `districtCode` and `agencyId` | `{ recipient }` |
| `store` | method `store` | `{ recipient }` |
| undefined | (never: an order without delivery cannot be invoiced) | `null` |

`setOrderDelivery` flow:
1. Lock and load the order, as today.
2. If `order.receiptLock === null`, the flow is unchanged: re-quote and compare `expectedPrice`.
3. Otherwise apply `checkLocks` with `kind: "amend"`, so cancelled and shipped orders keep their own refusal first. Then:
   - `deliveryAmendmentOf` returns an amendment: apply `amendDelivery`. The stored `DeliveryPricing` and `deliveryCharge` are kept, nothing is quoted, and `expectedPrice` is ignored. Persist through the same write `editOrder` uses for amendments, and answer the aggregate.
   - `deliveryAmendmentOf` returns `null`: answer `ORDER_HAS_RECEIPT`.

A rate whose current price changed after the issue therefore never changes a frozen charge. A selection that tries to change the district is refused instead of re-priced. The contract does not change.

## 6. Domain and typing

### 6.1 Types (invoicing)

| Type | Why it exists |
| --- | --- |
| `ReceiptId` (brand, UUID) | Client-generated identity and idempotency key of one attempt. |
| `DocumentType = "boleta" \| "factura"` (Peru module) | The two documents this version issues; proper names. |
| `Series` (brand: `^B[A-Z0-9]{3}$` for a boleta, `^F[A-Z0-9]{3}$` for a factura); `ReceiptNumber` (brand: integer 1–99 999 999) | SUNAT formats, with one parser each returning `Result`. |
| `TaxId` (brand: RUC, 11 digits starting with 1 or 2); `EstablishmentCode` (brand: 4 digits) | Issuer rule and factura buyer rule from the product. |
| `ProviderToken` (brand: non-empty, ≤ 500 characters, trimmed) | Exists only in the `saveFiscalProfile` input; never in a read model. |
| `SealedToken` (infrastructure brand over `Uint8Array`) | The only form in which the token is stored. |
| `ValidFiscalProfile` / `FiscalProfileView` | Write shape and read shape (`tokenSaved: true`, no token). |
| `ReceiptBuyer` | `{ kind: "anonymous" } \| { kind: "person"; document: { type: "dni" \| "foreign_id" \| "passport"; number }; name } \| { kind: "business"; taxId; legalName; address: string \| null }`. A boleta accepts `anonymous` or `person`; a factura only `business`. Replaces pairs of nullable fields. |
| `ReceiptLine` | `{ description, unit: "product" \| "service", quantity, unitPrice, total, base, igv, code: string \| null }`, with Money values in PEN. `unitPrice` includes IGV and is what `precio` carries. |
| `ReceiptTotals` | `{ taxable, igv, total }`. |
| `ReceiptDocument` | The frozen snapshot of what is sent: `{ documentType, series, number, issuedOn: date, issuer: { taxId, legalName, establishmentCode }, buyer, lines, totals, currency: "PEN", payment: "cash" }`, stored as JSONB. The issuer snapshot is what the receipt was issued with; a later profile change does not alter it. |
| `ProviderRecord` | `{ filename, hash, qr, amountInWords: string \| null, files: { pdf, xml, cdr: string \| null } }`, from v3's `data` and `archivos`. |
| `SunatAnswer` | `{ kind: "pending"; code: "01" \| "03" \| "19" } \| { kind: "accepted"; code: "05" } \| { kind: "voided"; code: "11" \| "13" }`, each with Factpro's `description`. `09` is never stored as a `SunatAnswer`: it is a transition to `rejected`. |
| `AmountsCheck` | `"matches" \| "tax_adjusted" \| "total_differs"`; `null` until the XML is stored. |
| `Receipt` | A discriminated union by `status` (below). |
| `ReceiptLock`, `OrderForReceipt` (orders domain) | `ReceiptLock` is `{ receiptId: string; status: "issued" \| "in_doubt" }`; `OrderForReceipt` is the projection of 5.9, with `paymentStatus` computed by orders. Both are orders' own types, with no document name, series or buyer. |
| `SignedXml` (brand over string; check in `domain/signed-xml.ts`) | The stored legal document. The check proves it is the receipt's own XML before it is kept. |
| `SendOutcome`, `LookupOutcome` (application) | Every provider answer as data, so the adapter never throws and the use case decides the state:<br>• send: `issued`, `rejected`, `token_refused`, `not_reached`, `unknown`;<br>• lookup: `found` (with `ProviderRecord` and `tipo_estado`), `not_found`, `unknown`. |

```ts
type ReceiptBase = Readonly<{ id: ReceiptId; companyId: CompanyId; orderId: OrderId; documentType: DocumentType; series: Series; number: ReceiptNumber;
  requestedAt: Date; totals: ReceiptTotals; amountsCheck: AmountsCheck | null; nextCheckAt: Date | null }>;
type RejectionReason = "provider_rejected" | "duplicate_number" | "sunat_rejected" | "not_registered";
/** documentIdOf("B001", 124) = "B001-124": the id Factpro answers in data.numero and the XML carries in cbc:ID. */
export function documentIdOf(series: Series, number: ReceiptNumber): string;
export type Receipt =
  | (ReceiptBase & Readonly<{ status: "pending" }>)
  | (ReceiptBase & Readonly<{ status: "unconfirmed"; unconfirmedAt: Date }>)
  | (ReceiptBase & Readonly<{ status: "issued"; issuedAt: Date; provider: ProviderRecord; sunat: SunatAnswer; xmlStoredAt: Date | null }>)
  | (ReceiptBase & Readonly<{ status: "rejected"; rejectedAt: Date; reason: RejectionReason; providerMessage: string | null;
      provider: ProviderRecord | null }>);
// The stored document travels separately (ReceiptWithDocument) for the issue and the download; checks and the card never load it.
```

### 6.2 Receipt state machine (`invoicing/domain/receipt.ts`)

Pure transitions with `now` as input. Each returns `Result<Receipt, ReceiptTransitionError>` and the order lock to write:

```text
(new) ─start─▶ pending (nextCheckAt = requestedAt + 60 s)
pending ─issued─▶ issued            pending ─rejected─▶ rejected
pending ─unknown | recover─▶ unconfirmed
pending ─token_refused | not_reached─▶ (deleted)
unconfirmed ─found─▶ issued         unconfirmed ─found 09 | not_registered─▶ rejected
issued(sunat pending) ─05─▶ issued(accepted)     ─11/13─▶ issued(voided)
issued(sunat pending) ─09─▶ rejected (sunat_rejected)
rejected: final
```

`lockFor(receipt)`:
- `pending | unconfirmed` → `{ status: "in_doubt" }`;
- `issued` → `{ status: "issued" }`;
- `rejected` → `null`.

`changesLock(before, after)` tells a check whether it needs the order row. `isLive(receipt)` is true for `pending`, `issued` and `unconfirmed`.

`nextCheckAt(receipt, now, cadence)`:
- `pending` → `requestedAt + 60 s`.
- `unconfirmed` → every 5 min until `requestedAt + 1 h`, then every 60 min until `requestedAt + 24 h`, then `null`. A number mismatch (A1) is `null` at once.
- `issued` → the earliest of:
  - while `xmlStoredAt` is null: every 5 min until `issuedAt + 1 h`, then every 60 min until `issuedAt + 72 h`;
  - while SUNAT is pending: `issuedAt + 10 min`, then every 60 min until `issuedAt + 72 h`.

  `null` when neither applies.
- `rejected` → `null`.

### 6.3 IGV split and reconciliation (`invoicing/domain/peru/igv.ts`)

```ts
export function splitIgvIncluded(totalCents: bigint): Readonly<{ baseCents: bigint; igvCents: bigint }>; // base = round half up of total*100/118; igv = total - base
export function buildReceiptLines(order: OrderForReceipt): Result<Readonly<{ lines: readonly ReceiptLine[]; totals: ReceiptTotals }>, NothingToInvoice>;
export function reconcileAmounts(stored: ReceiptTotals, signed: Readonly<{ taxable: Money; igv: Money; payable: Money }>):
  Readonly<{ check: AmountsCheck; totals: ReceiptTotals }>;
```

Building the lines:
- One line per item with `subtotal > 0`:
  - description: `productName` plus the variant values, joined with « · » («Traje de Príncipe Azul · Talla M»);
  - unit `product`; the quantity; `unitPrice` (IGV included); `total = subtotal`; `code = sku`.
- A line «Entrega» (unit `service`, quantity 1) when `deliveryCharge > 0`.
- Each line is split with `splitIgvIncluded`. Then `totals.taxable = Σ base`, `totals.igv = Σ igv` and `totals.total = Σ total`. The total must equal `order.total`; the left-out S/ 0.00 items add nothing. This is checked, and a difference is `INVALID_STORED_DATA`, never adjusted.

What is sent: per line, `precio = unitPrice`, `cantidad = quantity`, `incluye_tax: true`, `tipo_tax: "1"`, `descuento: 0`. The single `condicion_de_pago` carries `monto = totals.total`. Factpro's total (`Σ precio × cantidad`) therefore equals the order total exactly. Only the base and IGV split depend on Factpro's rounding (A9).

Agreement to the cent:
- SUNAT validates IGV per line as `base × 18 %` within ±1 sol, and per document as the sum of the lines.
- Yoyos's rule rounds the base from the line total and takes the IGV as the remainder, so base plus IGV always equal the line and the document total.
- If Factpro uses the same rule (A9), the XML's taxable and IGV equal Yoyos's to the cent.
- If Factpro rounds per unit before multiplying, a line with quantity above 1 may differ by a cent or more. `reconcileAmounts` then makes the signed document's values the stored ones.

`reconcileAmounts`:

| Condition | Check | Stored totals |
| --- | --- | --- |
| `payable ≠ stored.total` | `total_differs` | Unchanged; error log (it should be impossible) |
| `payable = total`, taxable and IGV equal | `matches` | Unchanged |
| `payable = total`, taxable or IGV differ, `taxable + igv = payable` | `tax_adjusted` | Taxable and IGV from the XML; warn log |
| `payable = total`, `taxable + igv ≠ payable` | `total_differs` | Unchanged; error log |

Worked checks (unit tests):
- 89.00 → 75.42 + 13.58;
- 3 × 29.90 = 89.70 → 76.02 + 13.68, plus «Entrega» 10.00 → 8.47 + 1.53, for a total of 99.70 = 84.49 + 15.21;
- 0.01 → 0.01 + 0.00;
- 700.01 → 593.23 + 106.78.

### 6.4 Peru rules (`invoicing/domain/peru/`)

- `fiscal-profile.ts`:
  - `parseFiscalProfile(input) → Result<ValidFiscalProfile, FieldIssues>` checks the RUC; razón social 1–200; nombre comercial optional, ≤ 200; dirección 1–200; `parsePeruDistrictCode`; the establishment code; both series with their type prefix; next number ≥ 1.
  - `checkNextNumber(next, lastUsed)`.
- `buyer.ts`: `parseReceiptBuyer(documentType, total, input)`.
  - Boleta: document number and name both empty → `anonymous`; only one of them → `incomplete`. A DNI has 8 digits; a CE or passport has 1–12 letters or digits. A total above 700.00 with `anonymous` → `buyer_required`.
  - Factura: the RUC rule, razón social 1–200, address optional ≤ 200.
- `issue-date.ts`: `issueDateOf(now)` → `"YYYY-MM-DD"` in `America/Lima`.
- `issue-rules.ts`: `canIssue(order)`, which reads `order.paymentStatus` (never the payments), with the precedence the card follows: `ORDER_CANCELLED` > `RECEIPT_ALREADY_LIVE` > `ORDER_NOT_PAID` > `DELIVERY_UNDEFINED` > `NOTHING_TO_INVOICE`.
- `digest.ts`: `receiptDigest(documentType, lines, totals)` is the SHA-256 hex of the canonical JSON. The canonical form is pure; the hash is computed in application through an injected hasher.
- `sunat-state.ts`: `sunatStateOf(tipoEstado)` maps the Factpro code to `SunatAnswer` or `rejected`. An unknown code is `unknown`, which leaves the state unchanged and is logged.

### 6.5 Token sealing (`invoicing/infrastructure/token-seal.ts`)

`sealToken(token, key) → Result<SealedToken, …>` and `openToken(sealed, key) → Result<ProviderToken, TokenUnreadable>` use AES-256-GCM, with the layout `version (1 byte) | iv (12) | tag (16) | ciphertext`.

The key is read once at startup from `INVOICING_TOKEN_KEY`. A missing or malformed key has two effects:
- every invoicing operation answers `INVOICING_MISCONFIGURED` (503);
- `invoicing_token_key_invalid` is logged once at startup, without the value.

Key rotation is out of this version; one key version byte is reserved for it.

### 6.6 Layers

| Layer | Types and authority |
| --- | --- |
| Domain (invoicing) | `Receipt`, transitions, `nextCheckAt`, `changesLock`, Peru parsers, IGV split, lines, `reconcileAmounts`, `sunatStateOf`, the digest's canonical form, the signed-XML identity check. |
| Application (invoicing) | Use cases; `SendOutcome` and `LookupOutcome`; deciding the state from outcomes; the run budget. |
| Infrastructure (invoicing) | Prisma repositories (claim, conditional writes); `token-seal.ts`; the Factpro gateway (v3 payload mapping, strict Zod response parsing, classification with the `/empresas` probe); file fetch; `readSignedXml`; due-check listing. |
| Presentation (invoicing and web routes) | Form and request schemas (`invoicing/presentation/schemas.ts`), the card projection, error code → HTTP status. |
| Orders | `ReceiptLock`, `OrderForReceipt`, `deliveryAmendmentOf`, every refusal. It knows nothing of Factpro, series or buyers. |

## 7. Persistence

One Prisma migration, `add_electronic_invoicing`, generated with the CLI per `.agents/skills/database-migrations/SKILL.md`. Every new table has:
- `companyId` defaulting to `current_setting('app.company_id')`;
- RLS enabled and forced, with the standard policy;
- DML granted to `core_app`;
- composite foreign keys that include `companyId`.

Amounts use `Decimal(15, 2)`, the precision `Order` uses.

**`FiscalProfile`** (one per company; it exists only once saved complete)

| Column | Type | Rule |
| --- | --- | --- |
| `companyId` | uuid PK, FK → `Company` | |
| `taxId` | text | `CHECK (taxId ~ '^[12][0-9]{10}$')` |
| `legalName`, `address` | text | `CHECK (length between 1 and 200)` |
| `tradeName` | text null | ≤ 200 |
| `districtCode` | text | `CHECK (districtCode ~ '^[0-9]{6}$')` |
| `establishmentCode` | text | `CHECK (~ '^[0-9]{4}$')` |
| `providerToken` | bytea | Sealed; never selected by the profile read |
| `updatedAt`, `updatedBy` | timestamptz, uuid | |

**`ReceiptSeries`**
- PK `(companyId, documentType)`;
- `documentType` text, `CHECK IN ('boleta','factura')`;
- `series` text, with a `CHECK` of prefix B for boleta and F for factura and 4 characters;
- `nextNumber` bigint, `CHECK (nextNumber BETWEEN 1 AND 100000000)`;
- FK `(companyId)` → `FiscalProfile`.

**`ElectronicReceipt`** (`@@unique([companyId, id])`, as every tenant table, for the XML table's composite FK)

| Column | Type | Rule |
| --- | --- | --- |
| `id` | uuid PK | Client-generated |
| `companyId`, `orderId` | uuid | FK `(companyId, orderId)` → `Order (companyId, id)` `ON DELETE RESTRICT` |
| `documentType`, `series`, `number` | text, text, bigint | Unique `(companyId, series, number)` |
| `status` | text | `CHECK IN ('pending','issued','rejected','unconfirmed')` |
| `requestedAt`, `issuedAt`, `unconfirmedAt`, `rejectedAt` | timestamptz | `CHECK`: `issuedAt` is set when the status is `issued` and null when it is `pending` or `unconfirmed`; a `rejected` receipt may have it (set when SUNAT rejects an issued receipt, null when an `unconfirmed` one is found with `09` or never registered) |
| `taxableAmount`, `igvAmount`, `totalAmount` | `Decimal(15, 2)` | `CHECK (taxableAmount + igvAmount = totalAmount)` |
| `amountsCheck` | text null | `CHECK IN ('matches','tax_adjusted','total_differs')`; set with the XML |
| `document` | jsonb | Strict schema on write and read |
| `provider` | jsonb null | Strict schema `{ filename, hash, qr, amountInWords, files }`; set when issued |
| `sunatCode`, `sunatDescription` | text null | `sunatCode CHECK IN ('01','03','05','09','11','13','19')` |
| `rejectionReason`, `providerMessage` | text null | The reason has a `CHECK IN (…)`; the message is ≤ 2000 characters, stored verbatim |
| `nextCheckAt` | timestamptz null | Set on insert (`requestedAt + 60 s`) |
| `checkClaimedUntil` | timestamptz null | The claim lease; cleared by every check write |
| `xmlStoredAt` | timestamptz null | Set with the XML row. `CHECK (xmlStoredAt IS NULL OR status IN ('issued','rejected'))`: a receipt SUNAT rejects later keeps its XML. |

**`ElectronicReceiptXml`**
- PK `(companyId, receiptId)`, FK → `ElectronicReceipt (companyId, id)` `ON DELETE RESTRICT`;
- `content text NOT NULL`: the signed XML as received, UTF-8;
- `sha256 text NOT NULL`;
- `byteSize integer CHECK (byteSize BETWEEN 1 AND 2097152)`;
- `fetchedAt timestamptz NOT NULL`.

A row is inserted once and never updated or deleted, since it is a fiscal record. The separate table keeps the card and job reads from loading the document.

**Indexes on `ElectronicReceipt`.** The two partial indexes (the live-receipt unique and the job index) and every CHECK live only in the migration SQL, never as `@@index`/`@@unique` in `schema.prisma` (a plain `@@unique([companyId, orderId])` would forbid issuing again after a rejection, criterion 18). After the migration, a no-change `prisma migrate dev --create-only` must emit nothing for them. `CONCURRENTLY` is not needed on the new, empty tables.

- primary key `id`: a violation (an id that exists in another company, invisible under RLS) maps to `RECEIPT_ID_CONFLICT`;
- unique `(companyId, id)`;
- partial unique `(companyId, orderId) WHERE status IN ('pending','issued','unconfirmed')`, mapped to `RECEIPT_ALREADY_LIVE`;
- unique `(companyId, series, number)`, mapped to `PERSISTENCE_UNAVAILABLE` with an error log;
- `(companyId, orderId, requestedAt DESC)`, for the card;
- partial `(companyId, nextCheckAt) WHERE nextCheckAt IS NOT NULL`, for the job.

The definer function and the per-company claim share the job index. Because pending receipts get a `nextCheckAt` on insert, `nextCheckAt <= now` covers stuck pendings, «Sin confirmar», SUNAT and XML retries. The claim condition on `checkClaimedUntil` is a residual filter on the few due rows.

**`Order.receiptLock`**: jsonb null. It is orders' column, with the strict schema `{ receiptId: uuid, status: "issued" | "in_doubt" }`, parsed in `mapAggregate` and in `lockOrderReceiptLock`. An invalid value is `INVALID_STORED_DATA`.

**Cross-company listing:** `invoicing_companies_with_due_checks(now timestamptz) RETURNS SETOF uuid`.
- It is `SECURITY DEFINER`, owned by the migration role, with `PUBLIC` revoked and execute granted to `core_app`.
- It returns distinct `companyId` with `nextCheckAt <= now` and no live claim, ordered by `companyId`.
- No other column leaves it.

**Data:** there is nothing to migrate, since no production companies exist. Development data is untouched, because every column is new and nullable or in a new table.

Rows read are validated with strict Zod schemas in `invoicing/infrastructure/receipt-repository.ts` and `fiscal-profile-repository.ts`. Invalid stored data is `INVALID_STORED_DATA`, never a guess.

## 8. Contracts between applications

`shared/contracts/orders.ts` changes in place:

```ts
/** Set while the order has a live boleta or factura; items and priced delivery changes are refused meanwhile. */
receiptLock: z.strictObject({ status: z.enum(["issued", "in_doubt"]) }).nullable(),
```

The field is on `orderAggregateSchema`, not on the summary. Core sends it on every aggregate response, and mobile validates it with the same schema. `in_doubt` covers «Pendiente» and «Sin confirmar» (the cancel line variant).

`shared/contracts/order-checkout.ts` changes in place: `publicCheckoutSchema` gains `deliveryLocked: z.boolean()`.

`PUT /api/orders/:id/delivery` keeps its request and response. Its meaning on a locked order is section 5.12.

A new error code joins the shared `ApiErrorCode` list: `ORDER_HAS_RECEIPT`, `409`. It comes from:
- `PATCH /api/orders/:id/items`;
- `PUT /api/orders/:id/delivery` (priced change on a locked order);
- the web save action;
- the buyer's checkout delivery confirmation.

Mobile maps it to the lock text and reloads the order.

Invoicing contracts are web-only and live in `features/invoicing/presentation/schemas.ts`. They have no `shared/` file, since mobile does not consume them.

| Route (React Router) | Method | Request | Success | Errors |
| --- | --- | --- | --- | --- |
| `settings/invoicing` loader | GET | — | `{ profile: FiscalProfileView \| null }` | 404 outside Peru |
| `settings/invoicing` action | POST form | Fields + `token` (empty = keep) | `{ saved: true, profile }` | `INVALID_FISCAL_PROFILE` 400 with field issues, `TOKEN_REQUIRED` 400, 503 |
| `orders/:orderId/receipt` loader | GET | — | `OrderReceiptCard` projection (`readReceiptCard`) | 404 |
| `orders/:orderId/receipt` action `preview` | POST | `{ documentType }` | `ReceiptPreview` | As 5.3 → 409 / 422 |
| `orders/:orderId/receipt` action `issue` | POST | `{ receiptId, documentType, buyer, expectedDigest }` | Card projection of the attempt | `INVALID_BUYER` 400; `ORDER_CHANGED` 409 (with the preview); `RECEIPT_ALREADY_LIVE` 409; `ORDER_NOT_PAID`, `DELIVERY_UNDEFINED`, `ORDER_CANCELLED`, `NOTHING_TO_INVOICE`, `PROFILE_INCOMPLETE` 409; `TOKEN_REFUSED` 422; `PROVIDER_UNREACHABLE` 503; `RECEIPT_ID_CONFLICT` 409 |
| `orders/:orderId/receipt/check` action | POST | `{ receiptId }` | Card projection | `CHECK_INCONCLUSIVE` 503; `CHECK_IN_PROGRESS` 409; `NOTHING_TO_CHECK` 409 |
| `orders/:orderId/receipt/:receiptId/:file` loader | GET | `file ∈ pdf, xml` | XML from the stored copy (fetched and stored on demand if missing); PDF streamed from Factpro; `Content-Disposition: attachment; filename="B001-124.pdf"`, `Cache-Control: no-store` | 404, 503 |

The card projection carries:
- `documentType`, `series`, `number`, `status`, `issuedAt`;
- the full `ReceiptBuyer` (type, document, name, and the factura's address), so **Emitir de nuevo** reopens the dialog with the previous data (criterion 14) without another read;
- `totals` (the stored values);
- the SUNAT line: `accepted` with the description; `pending`; `stopped` when `nextCheckAt` is null and SUNAT is still pending; `voided` with the description;
- the rejection (`reason`, `providerMessage`, which can be `null`: the card then omits «Detalle de Factpro:»);
- `checksStopped` for «Sin confirmar»;
- `canIssueAgain` and `blocking`.

It never carries links, hash, QR, the token, the stored payload or `amountsCheck`. Every response is validated with its schema before sending.

## 9. Events and cross-feature integration

There is no domain event. Invoicing coordinates the complete intention and calls the orders capabilities `findOrderForReceipt`, `lockOrderReceiptLock` and `setReceiptLock` inside its own transactions (guide 4.7). Orders does not react to receipts; it only reads its own column.

| Failure window | What happens | Effect for the seller |
| --- | --- | --- |
| Tx1 fails | Nothing is recorded and no number is taken | «No se pudo enviar…» (503); issue again |
| Process dies after Tx1, before sending | The receipt is `pending` with `nextCheckAt` 60 s ahead. The job claims it, turns it `unconfirmed` and looks it up. Not found after the grace → `rejected` `not_registered`. | «Sin confirmar», then «Factpro no registró esta boleta…» |
| Process dies after sending | Same as above; the lookup finds the receipt if Factpro issued it | «Sin confirmar» → «Emitida» |
| Factpro answers, Tx2 fails | Same as above (logged `electronic_receipt_result_not_saved`) | Same |
| XML fetch fails or the budget leaves no time | The receipt is `issued`; the check fetches the XML within 5 min | «Emitida»; **Descargar XML** retries on demand |
| Browser loses core's answer | The stored state is authoritative: the card refresh reads it, and a replay with the same `receiptId` returns it | The card shows the real state |
| The job and **Comprobar ahora** at once | The claim gives the receipt to one of them; the other gets `CHECK_IN_PROGRESS`, or the job skips the row | One lookup, one state change |
| Two job runs overlap (Factpro slow) | Each claims different rows; each stops starting work at 45 s | No duplicate lookups |
| The seller holds the order row during a scheduled check | `SKIP LOCKED` → deferred one minute | None |
| Token changed mid-dialog | Each send opens the current sealed token | Works without reload |

The scheduled job is registered in `apps/core/src/composition/scheduled-jobs.ts` as `check-electronic-receipts`:
- cron `* * * * *`, `America/Lima`;
- policy `{ retryLimit: 0, expireInSeconds: 58, queuePolicy: "standard" }`;
- it calls `runDueReceiptChecks(signal)` from `invoicing/composition.ts`, with a worker-local `passSequence`.

## 10. Mobile

| File | Change |
| --- | --- |
| `apps/mobile/src/features/orders/infrastructure/order-api.ts` | Map `receiptLock` into the screen model (`receiptLock: { inDoubt: boolean } \| null`). Map `409 ORDER_HAS_RECEIPT` to a `receipt_locked` refusal. |
| `presentation/order-detail-screen.tsx` | While `receiptLock` is set: no **Editar productos**, and the products note. A shipped, delivered or cancelled note wins. The cancel confirmation adds the receipt line (issued or in-doubt variant). On `receipt_locked` from a save: show the text, reload, discard the edit. |
| `presentation/order-delivery-screen.tsx` (and `delivery-fields.tsx` if the controls live there) | While `receiptLock` is set, the screen runs in a frozen mode:<br>• method, district, rate and agency are disabled with the note; recipient and address stay editable;<br>• `rateId` is prefilled from `delivery.pricing.rateId` and `agencyId` from the stored agency, instead of being reset to `""`;<br>• the district is not quoted again, and the shown total is the stored `deliveryCharge`;<br>• the `enabled` (method enabled in settings) and `selectionReady` (fresh quote) gates are bypassed, so a rate deleted or a method disabled after the issue never blocks a recipient edit;<br>• the save sends the stored method, rate, district and agency with `expectedPrice` = the stored `deliveryCharge` (core ignores it on a frozen order, section 5.12).<br>`receipt_locked` on save → text, reload. |
| `presentation/translations.ts` / `order-detail-translations.ts` | The product texts. |

There is no local SQLite change: the flag is read from the aggregate the screens already load. No new retry rules.

| Situation | Decision |
| --- | --- |
| The screen was loaded before the issue, and it saves items | Core answers `ORDER_HAS_RECEIPT`. Mobile shows the lock text, reloads and discards the edit (product fallback). |
| The screen was loaded before the issue, and it saves a recipient | It is accepted as an amendment; the charge is unchanged. |
| A queued new sale (sync queue) | Not affected: a new order has no receipt. |

## 11. Transactions and concurrency

**Before Tx1.** The replay check and the profile read run outside the transaction, so the order row is held only for the rules, the number and the inserts.

**Issue (Tx1).**
1. `withinTransaction` with company scope (lock 2000 ms, statement 3000 ms).
2. Order row `FOR UPDATE` (`withLockedForUpdate`).
3. Rules and digest.
4. `UPDATE "ReceiptSeries" … RETURNING` takes the row lock of that series.
5. Insert the pending receipt (partial unique index).
6. Write `Order.receiptLock`.
7. Commit.

The lock order is always Order → ReceiptSeries. Profile saves take only ReceiptSeries and FiscalProfile, so no cycle exists.

Concurrency cases:
- **Two tabs on the same order.** The second waits on the order lock, then sees `receiptLock` → `RECEIPT_ALREADY_LIVE` (409 «Este pedido ya tiene una boleta o factura.»). If both somehow pass, the partial unique index refuses the second insert, and the repository maps that violation to the same code.
- **Two orders, same series.** Each locks its own order. The series row serializes the `UPDATE`, so they get consecutive numbers (B001-124, B001-125). If `(companyId, series, number)` is ever violated (only possible if the counter were set below a used number, which the profile save prevents), the repository maps it to `PERSISTENCE_UNAVAILABLE` and logs `electronic_receipt_number_taken`.
- **Issue against an item edit on the same order.** Both lock the order row, and whichever goes second sees the other's result: `ORDER_CHANGED` for the issue, `ORDER_HAS_RECEIPT` for the edit.
- **Issue against a payment void.** Serialized by the order lock. After the issue, the void succeeds and does not touch the receipt.

**Outcome (Tx2).** Lock 2000 ms, statement 3000 ms, transaction timer 4000 ms. Order row `FOR UPDATE` through `lockOrderReceiptLock({ skipLocked: false })` (blocking: it is the seller's own request; one statement, no aggregate load), then the receipt row. The write is `UPDATE … WHERE id = $1 AND status = $expected`. Zero rows means someone else resolved the receipt; the use case re-reads and returns the stored one.

**Checks.**
- The claim is a single `UPDATE … RETURNING` with an inner `FOR UPDATE SKIP LOCKED`, so concurrent claimers never wait on each other.
- A check that changes the lock takes the order row:
  - scheduled: `FOR UPDATE SKIP LOCKED` through `lockOrderReceiptLock`, deferring on `"skipped"`;
  - manual: blocking.
- Then the receipt's conditional update, in the same transaction. One set of timeouts per trigger covers the whole transaction: scheduled lock 1000 / statement 1000 / timer 3000 ms (as the stock job); manual (**Comprobar ahora**) lock 2000 / statement 3000 / timer 4000 ms (as Tx2), so a manual check behind a seller's save waits as long as an issue does.
- A check that keeps the lock updates only the receipt row, conditionally.

The order row is never held during an HTTP call.

**Profile save.** It locks FiscalProfile and both ReceiptSeries rows `FOR UPDATE` (inserted when absent with `INSERT … ON CONFLICT DO NOTHING`, then locked), then reads `max(number)` per requested series, then updates. A concurrent issue waits on the series row, so «Próximo número» can never be set at or below a number taken meanwhile.

**Number return.** `UPDATE "ReceiptSeries" SET "nextNumber" = $n WHERE … AND series = $series AND "nextNumber" = $n + 1`, inside Tx2. Zero rows leaves the gap, logged as `electronic_receipt_number_not_returned`.

**Duplicates.** The same `receiptId` replayed returns the stored attempt (automatic retry). A `receiptId` that exists in another company passes the replay check (RLS hides it) and fails the insert on the primary key; the repository maps that to `RECEIPT_ID_CONFLICT` (409), never a 500. A new id while a receipt is live gets 409 (human retry). There is no idempotency table.

## 12. Code organization

```text
apps/core/src/features/invoicing/
├── domain/
│   ├── receipt.ts                 # Receipt union, transitions, isLive, lockFor, changesLock, nextCheckAt
│   ├── signed-xml.ts              # identity and size check of the signed XML
│   └── peru/
│       ├── fiscal-profile.ts      # issuer + series parsers, checkNextNumber
│       ├── buyer.ts               # ReceiptBuyer parser, S/ 700.00 rule
│       ├── igv.ts                 # splitIgvIncluded, buildReceiptLines, reconcileAmounts
│       ├── sunat-state.ts         # tipo_estado → SunatAnswer | rejected | unknown
│       ├── issue-rules.ts         # canIssue + precedence
│       ├── issue-date.ts          # Lima date
│       └── digest.ts              # canonical form of the preview
├── application/
│   ├── get-fiscal-profile.ts  save-fiscal-profile.ts
│   ├── preview-receipt.ts  issue-receipt.ts  check-receipt.ts  run-due-receipt-checks.ts
│   ├── read-order-receipt.ts  download-receipt-file.ts  store-receipt-xml.ts
│   └── provider-outcomes.ts       # SendOutcome, LookupOutcome
├── infrastructure/
│   ├── fiscal-profile-repository.ts  receipt-repository.ts  receipt-series-repository.ts  receipt-checks-repository.ts  receipt-xml-repository.ts
│   ├── signed-xml-reader.ts       # readSignedXml (fast-xml-parser)
│   ├── token-seal.ts  invoicing-env.ts
│   └── factpro/
│       ├── factpro-payload.ts     # ReceiptDocument → v3 /documentos JSON
│       ├── factpro-response.ts    # strict Zod parsers of the v3 answer + classification
│       ├── factpro-gateway.ts     # send (with the /empresas probe), fetch file
│       ├── factpro-lookup.ts      # POST /consulta
│       └── fake-factpro-server.ts # test-only scripted v3 HTTP server
├── presentation/
│   ├── schemas.ts  receipt-card-json.ts
│   ├── invoicing-settings-form.tsx
│   ├── order-receipt-card.tsx  issue-receipt-dialog.tsx  receipt-lock-label.ts
└── composition.ts                 # invoicingCountryOf, wired use cases, runDueReceiptChecks
apps/core/app/routes/invoicing-settings.tsx, order-receipt.ts, order-receipt-file.ts, order-receipt-check.ts
```

Orders changes:
- `domain/order-state-machine.ts`: `ReceiptLock`, `OrderForReceipt`, lock checks in the item transitions;
- `domain/order-edit.ts`: `checkLocks` and `deliveryAmendmentOf`;
- `domain/message-order.ts`;
- `application/set-delivery.ts`: the amendment-or-refusal rule;
- `infrastructure/order-repository.ts`: map and write `receiptLock`, the candidate query, `findOrderForReceipt`, `lockOrderReceiptLock`;
- `presentation/order-json.ts`: the contract field;
- `application/checkout.ts`: `deliveryLocked`;
- `composition.ts`: exports the three capabilities;
- the web cards (`order-products-card.tsx`, `order-delivery-card.tsx`, `order-status-card.tsx`, `order-view-saved.tsx`), which take a `receiptLockLabel` prop from the order-detail loader.

**Factpro v3 payload mapping** (`factpro-payload.ts`):

| Field | Value |
| --- | --- |
| `serie`, `numero` | Our series and number (A1) |
| `tipo_operacion` | `"1"` |
| `fecha_de_emision` | The Lima date |
| `moneda` | `"PEN"` |
| `enviar_automaticamente_al_cliente` | `false` |
| `formato_pdf` | `"a4"` |
| `cliente` | Anonymous: `"1"`, `"00000000"`, «Clientes Varios» (A10).<br>DNI `"2"`, CE `"3"`, passport `"5"`, RUC `"4"`.<br>`cliente_direccion`: the address or `"-"`.<br>`cliente_email` and `cliente_telefono`: empty. No `codigo_pais` and no `tipo_documento` (A11). |
| `items` | `unidad` NIU (product) or ZZ (service); `codigo` sku or empty; `descripcion`; `cantidad`; `precio` (IGV included); `incluye_tax: true`; `tipo_tax: "1"`; `descuento: 0` |
| `condicion_de_pago` | `[{ tipo_de_condicion: "0", forma_de_pago: "0", monto: total }]` (cash) |

- **Paths.** `FACTPRO_API_URL` (`https://api.factpro.la/api/v3`, required in production, no default) + `/documentos`, `/consulta`, `/empresas`.
- **Identity.** A success or "found" answer is accepted only when `data.numero` equals `documentIdOf(series, number)` (A1).
- **Parsing.** Strict Zod parsing of `{ exito, mensaje: string | null, data, archivos }`; unknown extra fields are allowed only in `eventos`, which is not stored.
- **Logging.** The gateway never logs a body.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `fiscal_profile_saved` | info | `saveFiscalProfile`, after commit | `["companyId","userId","tokenReplaced","durationMs"]` |
| `fiscal_profile_save_failed` | error | Profile repository | `["companyId","errorCode","err"]` |
| `invoicing_token_key_invalid` | error | `invoicing-env.ts`, at startup | `["reason"]` (`missing`, `wrong_length`) |
| `invoicing_token_unreadable` | error | Factpro gateway (open failed) | `["companyId","receiptId","errorCode"]` |
| `electronic_receipt_issued` | info | `issueReceipt` / `checkReceipt`, after commit | `["companyId","orderId","receiptId","documentType","series","number","trigger","sunatCode","xmlStored","providerDurationMs","durationMs"]` |
| `electronic_receipt_rejected` | info | Same | `["companyId","orderId","receiptId","documentType","series","number","reason","providerStatusCode","trigger"]` |
| `electronic_receipt_unconfirmed` | warn | Same, and recovery | `["companyId","orderId","receiptId","series","number","stage","providerStatusCode","providerDurationMs"]`. `stage` is one of `deadline`, `connection_cut`, `server_error`, `rate_limited`, `unreadable_response`, `number_mismatch`, `stuck_pending`. |
| `electronic_receipt_number_mismatch` | error | Factpro gateway (A1) | `["companyId","receiptId","series","number"]` |
| `electronic_receipt_number_taken` | error | Receipt repository (series-number unique violation) | `["companyId","series","number"]` |
| `electronic_receipt_token_refused` | info | `issueReceipt` | `["companyId","orderId","documentType","numberReturned","probe"]` (`probe`: `status_code`, `empresas`) |
| `electronic_receipt_not_sent` | warn | `issueReceipt` | `["companyId","orderId","documentType","stage","numberReturned"]` |
| `electronic_receipt_number_not_returned` | info | Receipt series repository | `["companyId","documentType","series","number"]` |
| `electronic_receipt_result_not_saved` | error | `issueReceipt` / `checkReceipt` write | `["companyId","orderId","receiptId","outcome","errorCode","err"]` |
| `electronic_receipt_check_inconclusive` | info for scheduled checks until the last scheduled check, then warn; warn for manual checks | `checkReceipt` | `["companyId","receiptId","trigger","stage","providerStatusCode"]` |
| `electronic_receipt_check_deferred` | info | `checkReceipt` (`SKIP LOCKED`) | `["companyId","receiptId"]` |
| `electronic_receipt_sunat_unknown_state` | warn | `checkReceipt` | `["companyId","receiptId","sunatCode"]` |
| `electronic_receipt_xml_not_stored` | warn | `storeReceiptXml` | `["companyId","receiptId","trigger","errorCode","providerStatusCode","byteSize"]`. `errorCode`: `XML_FETCH_FAILED`, `XML_INVALID`, `PERSISTENCE_UNAVAILABLE`. `trigger`: `issue`, `issue_budget_spent`, `check`, `download`. |
| `electronic_receipt_tax_differs` | warn | `storeReceiptXml` (`tax_adjusted`) | `["companyId","receiptId","series","number","lines"]` (line count only) |
| `electronic_receipt_total_differs` | error | `storeReceiptXml` (`total_differs`) | `["companyId","receiptId","series","number"]` |
| `electronic_receipt_issuer_differs` | warn | `storeReceiptXml` (A8) | `["companyId","receiptId"]` |
| `electronic_receipt_checks_stopped` | warn | `checkReceipt`, when `nextCheckAt` becomes null while unresolved | `["companyId","orderId","receiptId","status","sunatCode","xmlStored"]` |
| `electronic_receipt_checks_run` | info, or warn when `budgetExhausted` or `durationMs > 50 000` | Job | `["pass","companies","checked","resolved","inconclusive","deferredLocked","failedCompanies","budgetExhausted","listCompaniesMs","durationMs"]` |
| `electronic_receipt_file_failed` | warn | Download | `["companyId","receiptId","file","providerStatusCode","stage"]` (`stage`: `first_byte_timeout`, `idle_timeout`, `status`, `unreachable`) |

Business refusals return a `Result` without a log: `ORDER_HAS_RECEIPT`, `RECEIPT_ALREADY_LIVE`, `ORDER_CHANGED`, `CHECK_IN_PROGRESS`, and an invalid buyer or profile.

Never logged:
- the token, clear or sealed, and the `Authorization` header;
- the payload, the XML content, Factpro's response body or message;
- the buyer's document, name or address;
- links, QR, hash and amounts.

`providerStatusCode` is only the HTTP status. The Factpro gateway never passes `request`, `response`, `body` or `document` objects to the logger.

## 14. Tests

### Core unit (Vitest)

`invoicing/domain/peru/igv.test.ts`
- `test("splits S/ 89.00 into a base of 75.42 and an IGV of 13.58")`
- `test("rounds the base half up from the third decimal")`
- `test("base plus IGV equal the line total to the cent for every amount from 0.01 to 100.00")`
- `test("builds one line per item and an Entrega line when the order charges delivery")`
- `test("leaves out items at S/ 0.00 and keeps the total")`
- `test("refuses an order whose total is S/ 0.00")`
- `test("3 × S/ 29.90 plus S/ 10.00 of delivery adds up to S/ 99.70 in bases and IGV")`
- `test("reconciling a signed document with the same amounts reports matches")`
- `test("reconciling a signed document whose IGV differs by a cent stores the document's base and IGV")`
- `test("reconciling a signed document whose payable differs from the order total keeps the stored amounts")`

`invoicing/domain/peru/sunat-state.test.ts`
- `test("01, 03 and 19 are pending, 05 accepted, 09 rejected, 11 and 13 voided")`
- `test("an unknown code leaves the receipt unchanged")`

`invoicing/domain/peru/buyer.test.ts`
- `test("an empty document and name issue a boleta to Clientes Varios")`
- `test("a boleta with only a document or only a name is incomplete")`
- `test("a boleta of S/ 700.00 without document is accepted and one of S/ 700.01 requires the buyer")`
- `test("rejects a DNI that is not 8 digits")`
- `test("rejects a passport or foreign id longer than 12 letters or digits")`
- `test("a factura requires an 11-digit RUC starting with 1 or 2 and a razón social")`
- `test("a factura accepts an empty address")`

`invoicing/domain/peru/fiscal-profile.test.ts`
- `test("accepts a complete profile with B001 next 124 and F001 next 1")`
- `test("rejects a boleta series that does not start with B and a factura series that does not start with F")`
- `test("rejects an establishment code that is not 4 digits")`
- `test("refuses a next number at or below the last number used in that series")`
- `test("accepts any next number for a series never used")`

`invoicing/domain/peru/issue-rules.test.ts`
- `test("refuses a cancelled order before any other reason")`
- `test("refuses an order not covered by confirmed payments")`
- `test("refuses a paid order whose delivery is undefined")`
- `test("refuses an order that already has a live receipt")`
- `test("allows a paid order with delivery and no live receipt")`

`invoicing/domain/receipt.test.ts`
- `test("a pending receipt becomes issued, rejected or unconfirmed with the matching order lock")`
- `test("a pending receipt is due for recovery 60 seconds after it was requested")`
- `test("an unconfirmed receipt becomes issued when the lookup finds it")`
- `test("an issued receipt becomes rejected when SUNAT rejects it and releases the order")`
- `test("an unconfirmed receipt found with tipo_estado 09 becomes rejected as sunat_rejected without issuedAt")`
- `test("a receipt voided in Factpro stays issued and stops its SUNAT checks")`
- `test("a rejected receipt accepts no transition")`
- `test("only transitions that change the order lock need the order row")`
- `test("schedules unconfirmed checks every 5 minutes for an hour, then hourly until 24 hours, then stops")`
- `test("schedules the first SUNAT check 10 minutes after the issue, then hourly for 3 days")`
- `test("schedules XML retries every 5 minutes for an hour, then hourly until 3 days")`

`invoicing/application/issue-receipt.test.ts` (fakes)
- `test("issues a boleta and stores series, number, base, IGV, total, hash, QR, file links, Factpro's answer and the XML")`
- `test("an XML that cannot be fetched after issuing keeps the receipt issued and schedules a check in 5 minutes")`
- `test("leaves the XML to the check when the send used up the request budget")`
- `test("a slow Tx1 shortens the send deadline so the answer stays within 28 seconds")`
- `test("records the attempt as pending with its number before calling Factpro")`
- `test("keeps the issuer's RUC, razón social and establishment code it was issued with")`
- `test("a receipt id that exists in another company answers RECEIPT_ID_CONFLICT")`
- `test("a Tx2 that cannot take the order lock within 2 seconds leaves the receipt pending for recovery")`
- `test("returns the stored attempt when the same receipt id is sent again")`
- `test("refuses another receipt id while the order has a live receipt")`
- `test("refuses with ORDER_CHANGED and the fresh preview when the digest differs")`
- `test("refuses when the company has no fiscal profile and calls nothing")`
- `test("a refused token deletes the attempt and gives the number back")`
- `test("a failure before reaching Factpro deletes the attempt and gives the number back")`
- `test("keeps the gap when another issue took the next number before the token was refused")`
- `test("a deadline after sending leaves the receipt unconfirmed and the order locked")`
- `test("an answer with another number leaves the receipt unconfirmed with its checks stopped")`
- `test("a rejection by Factpro stores the verbatim message and releases the order")`
- `test("a duplicated number is rejected with its own reason")`
- `test("a failed result save leaves the receipt pending for recovery")`
- `test("answers INVOICING_UNAVAILABLE for a company outside Peru")`

`invoicing/application/check-receipt.test.ts`
- `test("turns a pending receipt older than 60 seconds into unconfirmed and looks it up")`
- `test("leaves a recent pending receipt untouched")`
- `test("an unconfirmed receipt found in Factpro becomes issued")`
- `test("an unconfirmed receipt found with SUNAT rejection becomes rejected and releases the order")`
- `test("an unconfirmed receipt not found within the grace stays unconfirmed")`
- `test("an unconfirmed receipt not found after the grace becomes rejected as never registered")`
- `test("a not-found answer that cannot be identified never rejects the receipt")`
- `test("an unreachable Factpro answers CHECK_INCONCLUSIVE and keeps the state")`
- `test("Comprobar ahora on a receipt another check holds answers CHECK_IN_PROGRESS without calling Factpro")`
- `test("a scheduled check skips an order a seller holds and retries a minute later")`
- `test("records SUNAT acceptance on an issued receipt and stops checking once the XML is stored")`
- `test("a SUNAT check that keeps the order lock does not lock the order")`
- `test("an issued receipt without XML stores it on the next check")`
- `test("a receipt resolved from unconfirmed to issued gets its XML in the same check")`
- `test("a concurrent issue answer that already resolved the receipt makes the check return it unchanged")`

`invoicing/application/run-due-receipt-checks.test.ts`
- `test("stops starting checks at the run budget and reports budgetExhausted")`
- `test("stops when the job signal aborts")`
- `test("rotates the company that goes first on every run")`
- `test("gives each company at most 5 checks per round and the unused budget to the others")`
- `test("a company with no due receipt left is not claimed again in later rounds")`
- `test("a failing company does not stop the checks of the others")`

`invoicing/application/save-fiscal-profile.test.ts`
- `test("saves a complete profile and seals the token")`
- `test("keeps the saved token when the token field is empty")`
- `test("refuses an empty token when none is saved")`
- `test("refuses B001 next 100 after B001-125 was used")`
- `test("saving the same profile twice leaves one profile")`

`invoicing/domain/signed-xml.test.ts`
- `test("accepts the signed XML whose document id is the receipt's series and number")`
- `test("rejects an empty body, an HTML error page and an XML of another series and number")`
- `test("rejects an XML larger than the limit")`

`invoicing/infrastructure/signed-xml-reader.test.ts`
- `test("reads document-level taxable, IGV and payable amounts and ignores line totals")`
- `test("reads the issuer RUC")`

`invoicing/application/download-receipt-file.test.ts`
- `test("serves the stored XML without calling Factpro")`
- `test("fetches, stores and serves the XML when no copy exists")`
- `test("answers FILE_UNAVAILABLE when the XML is missing and Factpro fails")`
- `test("answers FILE_UNAVAILABLE when the PDF link sends no byte within 10 seconds")`

`invoicing/infrastructure/token-seal.test.ts`
- `test("a sealed token opens to the same value and never contains it in clear")`
- `test("two seals of the same token differ")`
- `test("a tampered sealed token does not open")`
- `test("refuses a key that is not 32 bytes")`

`invoicing/infrastructure/factpro/factpro-payload.test.ts`
- `test("maps a boleta to Clientes Varios with client document type 1")`
- `test("sends neither tipo_documento nor codigo_pais")`
- `test("maps a DNI to 2, a foreign id to 3, a passport to 5 and a RUC to 4")`
- `test("sends each line's price with IGV included, incluye_tax true and tipo_tax 1, and no totals")`
- `test("the cash payment condition carries the order total")`
- `test("dates the document in Lima time")`

`invoicing/infrastructure/factpro/factpro-response.test.ts`
- `test("reads exito, data and archivos of a v3 success into the provider record")`
- `test("accepts a success whose data.numero is B001-124 for series B001 and number 124")`
- `test("classifies a success whose data.numero is B001-125 for a sent B001-124 as unknown with stage number_mismatch")`
- `test("reads a rejection whose mensaje is null")`
- `test("classifies 401 and 403 as a refused token")`
- `test("classifies exito false as a refused token when the empresas probe fails authentication")`
- `test("classifies exito false as a rejection when the empresas probe succeeds or is unreachable")`
- `test("classifies a 5xx, a 429 and a non-JSON body as unknown")`
- `test("classifies a connection refused before writing as not reached")`
- `test("reads a consulta answer for F001-2 as found with its tipo_estado")`
- `test("classifies a consulta answer for another document id as number_mismatch")`

Orders unit tests, in `domain/order-edit.test.ts`, `domain/order-state-machine.test.ts`, `domain/message-order.test.ts`, `application/checkout.test.ts`, `application/apply-items-edit.test.ts` and `application/set-delivery.test.ts`:
- `test("refuses an items edit of an order with a live receipt with ORDER_HAS_RECEIPT")`
- `test("refuses a delivery replacement of an order with a live receipt")`
- `test("accepts a recipient and address amendment of an order with a live receipt")`
- `test("deliveryAmendmentOf returns the recipient change when method, rate, district and agency are kept")`
- `test("deliveryAmendmentOf returns null when the district, rate or agency changes")`
- `test("deliveryAmendmentOf and the web form's amendmentOf agree on the same cases")`
- `test("accepts a recipient change from mobile on an order with a live receipt and keeps its delivery charge")`
- `test("keeps the frozen charge even when the rate's current price changed")`
- `test("refuses a district change from mobile on an order with a live receipt")`
- `test("an order without a receipt still re-quotes on every delivery save")`
- `test("a cancelled order answers ORDER_CANCELLED before the receipt lock")`
- `test("an order with a live receipt is closed to chat messages even after its payments are voided")`
- `test("the buyer cannot replace the delivery of an order with a live receipt")`
- `test("the public checkout reports the delivery as locked while the order has a live receipt")`
- `test("cancelling an order with a live receipt is allowed and keeps the lock")`

Presentation and security:
- `test("the fiscal profile response schema has no token field")` (`invoicing/presentation/schemas.test.ts`)
- `test("the receipt card projection carries no links, hash, QR, stored payload or amounts check")`

### Core integration (PostgreSQL, fake Factpro server)

`invoicing/infrastructure/receipt-repository.integration.test.ts`
- `test("two simultaneous issues of the same series get consecutive numbers")`
- `test("two simultaneous issues of the same order create one live receipt")`
- `test("a rejected receipt does not block a new live one for the same order")`
- `test("the same series and number cannot be stored twice and maps to PERSISTENCE_UNAVAILABLE")`
- `test("gives a number back only when it is still the last one taken")`
- `test("a profile save waiting on an issue refuses a next number at or below the number just taken")`
- `test("the card read of a live receipt loads neither the document nor the order")`

`invoicing/infrastructure/fiscal-profile-repository.integration.test.ts`
- `test("stores the token sealed and never returns it on read")`

`invoicing/infrastructure/receipt-xml-repository.integration.test.ts`
- `test("stores the XML once with xmlStoredAt and keeps the first copy on a repeat")`
- `test("storing an XML with another IGV split updates the stored base and IGV and marks it tax_adjusted")`

`invoicing/infrastructure/receipt-checks-repository.integration.test.ts`
- `test("the due-checks function returns only company ids with due, unclaimed receipts")`
- `test("a claimed receipt is not claimed again until its lease ends")`
- `test("two concurrent claims of the same company get different receipts")`
- `test("an unconfirmed receipt found with SUNAT rejection is stored as rejected without issuedAt")` (runs against the real CHECK)
- `test("locking the order for a scheduled check skips a row another transaction holds")`

`invoicing/infrastructure/factpro/factpro-gateway.integration.test.ts` (against the fake server)
- `test("sends the bearer token and the v3 payload to /documentos and reads a success answer")`
- `test("aborts at the deadline and reports unknown")`
- `test("looks a document up through /consulta by series and number")`
- `test("probes /empresas after exito false to tell a refused token apart")`
- `test("fetches the PDF from the stored link")`
- `test("fetches the XML from the stored link and reports a timeout as XML_FETCH_FAILED")`

`app/routes/order-receipt.integration.test.ts`
- `test("issues a boleta for a paid order of S/ 89.00, stores its XML and the order is locked")`
- `test("Descargar XML serves the stored copy after Factpro's XML link stops answering")`
- `test("refuses to issue for an order with S/ 50.00 of S/ 89.00 confirmed")`
- `test("refuses to issue for a paid order with undefined delivery")`
- `test("refuses to issue without a complete fiscal profile and creates nothing")`
- `test("a refused token keeps no attempt and the next issue uses B001-124")`
- `test("a lost Factpro answer leaves the receipt unconfirmed and Comprobar ahora finds it issued")`
- `test("Comprobar ahora that cannot reach Factpro keeps the receipt unconfirmed")`
- `test("SUNAT rejecting an issued factura releases the order and allows issuing F001-2")`
- `test("a user of company A gets not found for company B's order, receipt, check and download")`

`app/routes/invoicing-settings.integration.test.ts`
- `test("saves the profile and reloads it with Token guardado")`
- `test("answers not found for a company outside Peru")`
- `test("a user of company A never reads company B's profile")`

`invoicing/token-secrecy.integration.test.ts` (CI guard)
- `test("no response or log line of the invoicing routes contains the Factpro token")`. It saves a sentinel token and captures the Pino destination. It exercises the profile read and save, the preview, the issue (success, rejection, refused token with the `/empresas` probe, unknown), the check, the download and the error paths. It asserts that the sentinel and its base64 form appear nowhere.
- `test("the Factpro gateway never passes the payload or the response body to the logger")`

`invoicing/run-due-receipt-checks.integration.test.ts`
- `test("the scheduled check turns a stuck pending receipt unconfirmed and resolves it")`
- `test("the scheduled check stores the XML of an issued receipt whose first fetch failed")`
- `test("a run stops at its budget and the next run continues")`
- `test("two overlapping runs look up each receipt once")`
- `test("a scheduled check skips an order a seller holds")`
- `test("a company whose receipts are checked last in one run goes first in a later run")`

Orders integration tests, in `orders/application/edit-order.integration.test.ts`, `orders/presentation/order-items-routes.integration.test.ts`, `orders/presentation/api-routes.integration.test.ts` and `orders/application/apply-chat-message.integration.test.ts`:
- `test("PATCH items of an order with a live receipt answers 409 ORDER_HAS_RECEIPT and changes nothing")`
- `test("PUT delivery with a new district on an order with a live receipt answers 409 ORDER_HAS_RECEIPT")`
- `test("PUT delivery with the same rate and a new recipient on an order with a live receipt saves it and keeps the charge")`
- `test("the aggregate carries receiptLock while the receipt is live and null after a rejection")`
- `test("a chat message does not change the items of an order with a live receipt whose payment was voided")`

### Web components (core, Vitest)

- `test("Deshacer on a message row of an order with a live receipt shows the lock reason instead of acting")` (criterion 32)
- `test("the checkout hides the delivery choice and shows the current delivery when deliveryLocked")` (criterion 22, checkout)
- `test("a refused delivery replacement in the checkout shows the store text and refreshes")`
- `test("a refused token keeps the dialog open with Configurar facturación")` (criterion 15)
- `test("an unconfirmed receipt shows Sin confirmar without issue button and Emitida after Comprobar ahora")` (criterion 16)
- `test("the card stops refreshing while the tab is hidden and refreshes once when shown")`
- `test("a profile save without answer shows Verificando and then Datos guardados when the reload matches")` (criterion 25)

### Mobile (Jest + RNTL)

- `test("hides Editar productos and shows the receipt note when the order has a live receipt")` (`order-detail-screen.test.tsx`)
- `test("the cancel confirmation says the receipt is not voided, with the in-doubt variant")`
- `test("disables method, district, rate and agency and keeps recipient editable when the order has a live receipt")` (`order-delivery-screen.test.tsx`)
- `test("saving a new recipient on an order with a live receipt sends the stored method, rate, district and agency")`
- `test("a frozen order shows the stored delivery charge without quoting again")`
- `test("saves a new recipient on a frozen order whose rate was disabled after the issue")`
- `test("a save refused with ORDER_HAS_RECEIPT shows the lock text and reloads the order")`
- `test("maps receiptLock from the aggregate")` (`order-api.test.ts`)

### Web E2E (happy path only, fake Factpro)

`apps/core/tests/e2e/electronic-invoicing.spec.ts`
- `test("a seller configures invoicing, issues a boleta for a paid order and downloads its PDF")` (the fake server answers `data.numero` as `"B001-124"`, as v3 does)

### Final manual check list (real Factpro account or sandbox)

- One real boleta and one real factura:
  - the v3 payload without `tipo_documento` and `codigo_pais` is accepted (A11), and the explicit `numero` is honored, answered as `"B001-…"` (A1);
  - `amountsCheck` is `matches` for an order with quantity 3 × S/ 29.90 (A9);
  - the issuer RUC matches the profile (A8);
  - the PDF downloads, and the XML is stored and downloadable (A7);
  - «Clientes Varios» is accepted (A10).
- Factpro's answers in these cases:
  - a wrong token: status code and `exito`, and the `/empresas` answer (A4);
  - a duplicated number (A3);
  - `/consulta` for a number that does not exist (A2);
  - `tipo_estado` of a boleta after 1 hour and after 1 day (A5).
- A factura without a buyer address (A6).
- The card and dialog at phone width in a phone browser; **Descargar PDF** opens or shares.
- Mobile on a device: freeze notes, the cancel line, and a recipient change on an invoiced order.

## 15. Limits and checks during implementation

- **`messageOpenIntervals` does not read `receiptLock`**, like the other flags that revert. A chat pending could join an order interval reopened by a voided payment while a receipt was live. This is an accepted gap: it needs a live receipt, a voided payment and a pending from that chat.
- **Product scope leaves out:** credit notes, voiding, the daily summary, Factpro email, RUC lookup, remembered buyers, a receipts list, a token check on save and profile deletion.
- **A receipt voided in Factpro** (`11`/`13`) stays «Emitida» with Factpro's state description on the SUNAT line, and the order stays frozen. Voiding from Yoyos is out of scope. The card text for this line is aligned in the product when the draft is promoted.
- **The PDF is not copied into Yoyos.** If Factpro deletes a document's files, **Descargar PDF** fails with «No se pudo descargar el PDF…», while **Descargar XML** keeps working from the stored copy. An issued receipt whose XML could not be fetched within 3 days logs `electronic_receipt_checks_stopped` with `xmlStored: false`; **Descargar XML** still retries on demand.
- **Checks throughput.** One run serves about 45 sequential checks a minute in total (section 5.6). A warn `electronic_receipt_checks_run` with `budgetExhausted: true` on consecutive runs means the cadence must be lowered or checks run concurrently; no change is needed now.
- **Key rotation** for `INVOICING_TOKEN_KEY` is out. Changing the key makes saved tokens unreadable (`invoicing_token_unreadable`), and sellers must save their token again.
- **Verify** that the assistant and MCP tools project orders with their own schemas and do not forward `receiptLock` or anything from invoicing (the product says they keep omitting receipts).
- **Verify** that the order-detail web view keeps one `ORDER_HAS_RECEIPT` mapping for the save action (`revalidatedRefusals` in `order-detail.tsx`), so the view reloads with its controls locked.
- **Environment values.** Every value marked initial is an environment variable in `invoicing-env.ts`, parsed with Zod at startup:
  - 22 s send (shortened by Tx1 time) and 28 s request budget, 4 s reserved for Tx2;
  - 10 s lookup and 5 s XML fetch;
  - 3 s `/empresas` probe;
  - 10 s PDF first byte and 15 s PDF idle;
  - 60 s recovery and 600 s grace;
  - 2 min claim lease;
  - 45 s run budget, 52 s hard end, 5 per company per round;
  - the cadences and the 10 s card refresh.

## 16. Implementation plan

### Order and parallelism

```text
Wave 0:  T0 schema + contracts + orders read of receiptLock + OrderForReceipt/orderForReceiptOf
Wave 1:  T1 invoicing domain (Peru rules, receipt machine, reconciliation, Factpro v3 payload/response)
         T2 orders freeze (core enforcement, mobile amend rule, capabilities, checkout flag)
         T3 mobile freeze
         T4 fiscal profile (token seal, use cases, settings page)
Wave 2:  T5 issue flow (use cases, repositories, gateway send, XML store, fake server, receipt and file routes)   ← T1, T2, T4
Wave 3:  T6 web card, dialog, lock notes   ← T5
         T7 checks (claim, budget, Comprobar ahora, scheduled job, lookup, recovery)   ← T5
Wave 4:  T8 token-secrecy CI guard and E2E   ← T6, T7
```

Files are disjoint within each wave.

**Wave 1:**
- **T1** writes:
  - `invoicing/domain/receipt.ts`;
  - `invoicing/domain/peru/{buyer,igv,sunat-state,issue-rules,issue-date,digest}.ts`;
  - `invoicing/infrastructure/factpro/{factpro-payload,factpro-response}.ts`.
- **T4** writes:
  - `invoicing/domain/peru/fiscal-profile.ts`;
  - `invoicing/application/{get,save}-fiscal-profile.ts`;
  - `invoicing/infrastructure/{token-seal,fiscal-profile-repository,invoicing-env}.ts`;
  - `invoicing/composition.ts`;
  - `invoicing/presentation/{schemas.ts,invoicing-settings-form.tsx}`;
  - `app/routes/invoicing-settings.tsx`, `app/routes.ts` and the settings navigation.
- **T2** writes:
  - `apps/core/src/features/orders/{domain,application,infrastructure}/**` and `orders/composition.ts`;
  - the orders route files that map errors;
  - `app/routes/order-detail.tsx`, for the error mapping only.
- **T3** writes only `apps/mobile/**`.

**Wave 3:**
- **T6** writes:
  - `invoicing/presentation/{order-receipt-card,issue-receipt-dialog,receipt-lock-label}.*`;
  - the orders web cards, the message-row undo view and `app/routes/order-detail.tsx`;
  - the buyer checkout UI: `app/routes/checkout.tsx`, `app/components/checkout-sections.tsx`, `app/components/checkout-delivery-fields.tsx`.
- **T7** writes:
  - `invoicing/application/{check-receipt,run-due-receipt-checks}.ts`;
  - `invoicing/infrastructure/factpro/factpro-lookup.ts`;
  - `invoicing/infrastructure/receipt-checks-repository.ts`;
  - `invoicing/composition.ts`;
  - `app/routes/order-receipt-check.ts`, plus its registration in `app/routes.ts`;
  - `composition/scheduled-jobs.ts`.

T5 owns the download route and its registration, so T6 touches neither `routes.ts` nor any composition. The card posts to the check route path fixed in section 8, which T7 implements in the same wave; the integration branch has both before T8.

### T0. Schema, contracts and the order's receipt lock (read side)

**Scope:**
- Prisma migration `add_electronic_invoicing`, following the database-migrations skill:
  - tables `FiscalProfile`, `ReceiptSeries`, `ElectronicReceipt` (with `checkClaimedUntil`, `amountsCheck`, `sunatCode`, `@@unique([companyId, id])`) and `ElectronicReceiptXml`, with the RLS, grants, constraints and indexes of section 7;
  - `Order.receiptLock`;
  - the function `invoicing_companies_with_due_checks(now)`.
- In `orders/domain/order-state-machine.ts`: `ReceiptLock`, `OrderForReceipt`, `orderForReceiptOf`, and `receiptLock` on `OrderAggregate`, mapped and validated in `mapAggregate` in `order-repository.ts` and always `null` for builders.
- `receiptLock` in `orderAggregateSchema` and `order-json.ts`; `deliveryLocked` in `publicCheckoutSchema`, with `checkoutView` setting it from `receiptLock`.
- `ORDER_HAS_RECEIPT` in the shared API error codes.
- Fixture updates for the new nullable field (`order-1042.fixture.ts` and the mobile fixtures that parse the aggregate).

**Out of scope:** any write of `receiptLock`, any refusal, any invoicing code.

**Acceptance criteria:**
1. `prisma migrate deploy` on an empty test database creates the tables; the partial indexes and CHECKs are in the migration SQL only, and a no-change `prisma migrate dev --create-only` emits nothing. Each of these fails: inserting two live receipts for one order; inserting a receipt as company A with `app.company_id` of B; inserting `ElectronicReceiptXml` for a receipt of another company.
2. `GET /api/orders/:id/aggregate` returns `receiptLock: null`. A row with `receiptLock = {"receiptId": "<uuid>", "status": "issued"}` returns it, and a row with `{"status":"x"}` answers as invalid stored data.
3. `orderForReceiptOf` reports `paymentStatus: "paid"` exactly when `paymentSummary` does, including orders with reported, rejected and voided payments (unit test).
4. Core and mobile typecheck, and their existing tests pass.

**Tests:** `test("the aggregate carries receiptLock while the receipt is live and null after a rejection")` (the read half); the repository mapping test for an invalid `receiptLock`.

**Depends on:** nothing.

### T1. Invoicing domain and Factpro v3 payload (pure)

**Scope:**
- `invoicing/domain/receipt.ts`;
- `domain/peru/{buyer,igv,sunat-state,issue-rules,issue-date,digest}.ts`, including `reconcileAmounts`;
- `infrastructure/factpro/factpro-payload.ts` (the v3 mapping of section 12);
- `infrastructure/factpro/factpro-response.ts`: strict Zod parsers of the v3 `exito`/`data`/`archivos` answer, for both issue and consulta, and the outcome classification. The `/empresas` probe result is an input.
- All unit tests of section 14 for these files.

**Out of scope:** the fiscal profile parser (T4), I/O, composition.

**Acceptance criteria:**
1. `splitIgvIncluded(8900n)` gives base 7542 and IGV 1358, and the exhaustive test over 1..10000 cents passes.
2. An order of 3 × S/ 29.90 plus S/ 10.00 of delivery yields two lines and totals 84.49 / 15.21 / 99.70. Its payload has `precio` 29.90 and 10.00, `incluye_tax: true`, `tipo_tax: "1"` and no totals.
3. A boleta payload for «Clientes Varios» has `cliente_tipo_documento: "1"`; a factura has `"4"`. A rejection with `mensaje: null` parses, with `providerMessage` null.
4. Classification: a 401 is `token_refused`; `exito: false` with a successful probe is `rejected`; a 502 is `unknown`; `ECONNREFUSED` is `not_reached`. For a sent B001-124, a success with `data.numero` `"B001-124"` is `issued`, and one with `"B001-125"` (or `"124"`) is `unknown` with stage `number_mismatch`. A `/consulta` answer follows the same identity rule.
5. `reconcileAmounts` covers the four rows of section 6.3.
6. The `ReceiptDocument` carries the issuer snapshot, and the Factpro body built from it sends no issuer, no `tipo_documento` and no `codigo_pais`.

**Tests:** the unit titles under `igv`, `sunat-state`, `buyer`, `issue-rules`, `receipt`, `factpro-payload` and `factpro-response`.

**Depends on:** T0 (`OrderForReceipt`).

### T2. Orders freeze (core enforcement, mobile amend rule and capabilities)

**Scope:**
- `ORDER_HAS_RECEIPT` in:
  - `checkLocks` in `order-edit.ts` (items, delivery replacement);
  - `apply-items-edit.ts`;
  - the `checkout.ts` replacement.
- `deliveryAmendmentOf` in `order-edit.ts` (with the agreement test against the web form's `amendmentOf`), and the amendment-or-refusal rule in `set-delivery.ts` (section 5.12).
- `isOpenForMessageItems` and `findOpenChatOrderCandidate` require no lock.
- `findOrderForReceipt`, `lockOrderReceiptLock` and `setReceiptLock` in the repository, exported from `orders/composition.ts`.
- The HTTP mapping of `ORDER_HAS_RECEIPT` to 409 in `api-routes.ts`, `order-items-routes.ts` and the buyer checkout routes.
- The web save action maps it and revalidates (`revalidatedRefusals` in `order-detail.tsx`).

**Out of scope:** web lock texts and the card (T6), mobile (T3), invoicing.

**Acceptance criteria:**
1. With `receiptLock` set by SQL on a paid order, `PATCH /api/orders/:id/items` answers 409 `ORDER_HAS_RECEIPT` and the items are unchanged. A recipient amendment through the web save succeeds.
2. On that order, `PUT /api/orders/:id/delivery` with the stored method, rate and district and a new recipient saves the recipient and keeps `deliveryCharge` and `DeliveryPricing`, even after the rate's price was changed in settings. The same request with another district answers 409 `ORDER_HAS_RECEIPT`.
3. When the buyer's checkout replaces the delivery, the request is refused, and `publicCheckout.deliveryLocked` is true.
4. A chat message for that chat after voiding the payment does not change the items (outcome `order_closed`).
5. A cancelled locked order answers `ORDER_CANCELLED` to an items edit. Cancelling a locked order succeeds and keeps `receiptLock`.
6. `lockOrderReceiptLock(id, { skipLocked: true })` answers `"skipped"` while another transaction holds the row.

**Tests:** the orders unit and integration titles of section 14.

**Depends on:** T0.

### T3. Mobile freeze

**Scope:** section 10: model mapping, the detail and delivery screens, the cancel confirmation line, the `ORDER_HAS_RECEIPT` refusal fallback, translations.

**Out of scope:** any receipt view or download on mobile.

**Acceptance criteria:**
1. An aggregate with `receiptLock: { status: "issued" }` shows «Este pedido tiene boleta o factura; los productos ya no se pueden cambiar.» and no **Editar productos**. A shipped order shows its own note instead.
2. The delivery screen disables method, district, rate and agency, and the recipient field stays editable. It prefills the stored rate and agency, does not quote again, and shows the stored charge. Saving a new recipient sends the stored method, rate, district and agency with `expectedPrice` = the stored charge (product criterion 22, mobile part; it succeeds against T2's rule), also when the rate was disabled after the issue.
3. With `in_doubt`, the cancel confirmation reads «… revísala en Factpro y anúlala si se emitió.».
4. A save answered `409 ORDER_HAS_RECEIPT` shows the lock text, reloads and discards the edit.

**Tests:** the mobile titles of section 14.

**Depends on:** T0.

### T4. Fiscal profile and token

**Scope:**
- `domain/peru/fiscal-profile.ts`;
- `get-fiscal-profile.ts`, `save-fiscal-profile.ts`;
- `token-seal.ts`;
- `fiscal-profile-repository.ts` (profile and series rows, `findLastUsedNumber`);
- `invoicing-env.ts` (the key and every initial value of section 15);
- `invoicing/composition.ts` with `invoicingCountryOf`;
- `presentation/schemas.ts` (profile part) and `invoicing-settings-form.tsx`, including the criterion 25 behavior for a save without answer;
- the route `app/routes/invoicing-settings.tsx`, registered in `app/routes.ts` (public and localized ids, next to «Medios de cobro») and shown in the settings navigation only for `PE`;
- `INVOICING_TOKEN_KEY` and `FACTPRO_API_URL` in `.env.example`, compose and CI, with a test-only key and the fake server's URL.

**Out of scope:** issuing, the order card.

**Acceptance criteria:**
1. Saving RUC 20601234567, an address in Miraflores, B001 next 124, F001 next 1 and a token shows «Listo para emitir boletas y facturas.». Reloading shows «Token guardado». Neither the loader data nor the action data contains the token.
2. Leaving **Cambiar token** empty keeps the token: the sealed bytes are unchanged.
3. A company with country `CO` gets the not-found page at `settings/invoicing` and no navigation entry.
4. Invalid fields come back marked with the product texts, and nothing is saved.
5. Product criterion 25: a save whose answer is lost shows «No sabemos si se guardaron tus datos. Verificando…», reloads the profile, and shows «Datos guardados.» when it matches what was sent.

**Tests:** the `fiscal-profile`, `save-fiscal-profile` and `token-seal` unit titles; the `fiscal-profile-repository` and `invoicing-settings` integration titles; the criterion 25 component title. The series-race test is in T5, which owns numbering.

**Depends on:** T0.

### T5. Issue flow (core)

**Scope:**
- Use cases: `preview-receipt.ts`, `issue-receipt.ts` (with the 28 s budget), `read-order-receipt.ts` (`readOrderReceipt` taking the loader's order, and `readReceiptCard` with the cheap refresh), `download-receipt-file.ts`, `store-receipt-xml.ts` (with reconciliation), `provider-outcomes.ts`.
- `domain/signed-xml.ts` and `infrastructure/signed-xml-reader.ts` (adds `fast-xml-parser`).
- Repositories: `receipt-repository.ts` (with the unique-violation mapping), `receipt-xml-repository.ts`, `receipt-series-repository.ts` (`takeNextNumber`, `returnNumber`).
- `factpro-gateway.ts`: send to `/documentos` with the `/empresas` probe, and the file fetch for PDF and XML, opening the token per call.
- `fake-factpro-server.ts`, in the v3 shape (`data.numero` answered as `"SERIE-NÚMERO"`, `mensaje` possibly `null`), with `/consulta` scripted too, and PDF links that can be scripted to hang.
- `presentation/receipt-card-json.ts` and the issue/preview schemas.
- Resource routes `app/routes/order-receipt.ts` (loader plus the `preview` and `issue` actions) and `app/routes/order-receipt-file.ts` (downloads), both registered in `routes.ts`.
- Composition wiring.

**Out of scope:** UI components (T6); checks, the claim and the job (T7).

**Acceptance criteria:**
1. A paid order of S/ 89.00 issued as a boleta against the fake server stores B001-124 `issued` with:
   - base 75.42, IGV 13.58, total 89.00 and `amountsCheck` `matches`;
   - hash, QR and `archivos`;
   - SUNAT `01`;
   - the issuer snapshot (RUC 20601234567, razón social, establishment code) in `document`;
   - the signed XML, with `xmlStoredAt` set.

   `Order.receiptLock` is `{ status: "issued" }`, and the order's amounts are unchanged.
2. When the fake server's XML carries a base one cent different, the stored base and IGV are the XML's, `amountsCheck` is `tax_adjusted`, and the total is unchanged.
3. When the fake server answers 401, no attempt is left and `nextNumber` is back at 124.
4. When the fake server hangs past 22 s, B001-125 is left `unconfirmed` with `nextCheckAt` 5 min ahead, and the order is locked. A second issue with a new id answers 409 `RECEIPT_ALREADY_LIVE`. The whole answer arrives in under 28 s.
5. Two issues of different orders started together get B001-124 and B001-125.
6. Changing the order's total between preview and issue answers 409 `ORDER_CHANGED` with the new preview, and nothing is stored.
7. A factura rejected with «El RUC del cliente no existe» stores the message, and issuing again uses F001-2.
8. When the fake server fails the XML link after a successful issue: the receipt is `issued`, `xmlStoredAt` is null and `nextCheckAt` is 5 min later. **Descargar XML** fetches and stores the XML once the link answers.
9. The order-detail loader reads the order once (the aggregate), and a card refresh of a live receipt runs one query.
10. Tx2 locks the order with `lockOrderReceiptLock` under lock 2000 / statement 3000 / timer 4000 ms; with the order row held by another transaction past that, the answer is the pending receipt, inside 28 s.
11. A PDF link that never sends a byte answers 503 after 10 s.
12. Issuing with a `receiptId` that exists in another company answers 409 `RECEIPT_ID_CONFLICT`.

**Tests:** the `issue-receipt`, `signed-xml` and `signed-xml-reader` unit titles; the `receipt-repository`, `receipt-xml-repository`, `factpro-gateway` and `order-receipt` integration titles (except the check ones).

**Depends on:** T1, T2, T4.

### T6. Web card, dialog and lock notes

**Scope:**
- `order-receipt-card.tsx`: states, badges, texts, the 10 s refresh while unresolved (paused while the tab is hidden, one refresh on return), announcements, the SUNAT line including `voided`, and `CHECK_IN_PROGRESS` → «No pudimos comprobarlo. Inténtalo en unos minutos.».
- `issue-receipt-dialog.tsx`: tabs, buyer blocks, detail, focus rules, the «Emitiendo…» lock, and the refreshed detail on `ORDER_CHANGED`.
- `receipt-lock-label.ts`.
- The order-detail loader calls `readOrderReceipt` with its aggregate.
- Lock notes and the cancel line in the products, delivery and status cards; the review read-only text; the lock reason on **Deshacer** of a message row (criterion 32).
- **Comprobar ahora** posts to `orders/:orderId/receipt/check` (section 8).
- Buyer checkout UI (product «Checkout», criterion 22 checkout part): `app/routes/checkout.tsx`, `app/components/checkout-sections.tsx` and `checkout-delivery-fields.tsx`. With `deliveryLocked`, the delivery choice is not offered and the current delivery is shown read-only; a replacement refused with `ORDER_HAS_RECEIPT` from an older page shows «La entrega de este pedido ya no se puede cambiar. Si necesitas otra, escríbele a la tienda.» and refreshes the page.

**Out of scope:** check logic, routes registration, downloads (T5), core checkout rules (T2).

**Acceptance criteria:**
- Product acceptance criteria 1, 2 (card hidden outside Peru: `kind: "unavailable"`), 5, 6, 7, 8, 9, 10, 11, 12, 13, 14 (**Emitir de nuevo** reopens the dialog with the projection's full buyer, including the factura address; a `null` Factpro message shows no detail line), 15 (the dialog stays open with «Factpro no aceptó tu token de conexión…» and **Configurar facturación** opening in a new tab), 16 (the card shows «Sin confirmar» with no issue button, and **Comprobar ahora** then shows «Emitida»), 17 (web text), 18 (web part: products editable again, the SUNAT alert and **Emitir de nuevo**), 19, 22 (web part: seller view and buyer checkout), 23 (web), 24, 26, 29, 30, 31, 32, 33, 34 and 35 hold on web with the fake server.
- The card and dialog are usable at 360 px wide.

**Tests:** component tests for the card states and the dialog validation, next to the components; `order-detail` view tests for the lock notes; the criterion 32 component title; the checkout titles of section 14.

**Depends on:** T5.

### T7. Checks: claim, budget, Comprobar ahora, scheduled job, recovery

**Scope:**
- `check-receipt.ts` and `run-due-receipt-checks.ts` (sections 5.5 and 5.6).
- `factpro-lookup.ts` (`POST /consulta`).
- `receipt-checks-repository.ts`: `invoicing_companies_with_due_checks`, `claimNextDueReceipt`, `claimReceipt`, `saveCheckResult` and `deferCheck`, all with conditional writes.
- The XML retry, through T5's `storeReceiptXml`.
- The resource route `order-receipt-check.ts`, registered in `routes.ts`.
- The job `check-electronic-receipts` in `scheduled-jobs.ts`, with a worker-local `passSequence`.
- Composition exports.

**Out of scope:** UI beyond the route.

**Acceptance criteria:**
1. With B001-125 `unconfirmed` and the fake server's `/consulta` returning it, **Comprobar ahora** turns it `issued` with `archivos` and stores its XML. The order ends with one valid receipt (criterion 16).
2. With the lookup unreachable: 503 `CHECK_INCONCLUSIVE`, and the state is unchanged (criterion 17).
3. A receipt left `pending` 61 s ago becomes `unconfirmed` on the next job run and is looked up.
4. An issued factura whose lookup answers `tipo_estado` `09` becomes `rejected` `sunat_rejected`, and `receiptLock` is `null` (criterion 18).
5. After 24 h of inconclusive checks, `nextCheckAt` is null and `electronic_receipt_checks_stopped` is logged once.
6. An issued receipt whose XML fetch failed at issue gets `xmlStoredAt` on the next due job run, once the fake server's XML link answers.
7. With the fake server delaying `/consulta` by 9 s and 20 due receipts, a run starts no check after 45 s, ends before 55 s, and logs `budgetExhausted: true`. A second run started while the first is running looks up none of the first run's receipts. Every receipt is looked up exactly once across both runs.
8. With a seller's transaction holding the order row, a scheduled check that would change the lock defers by one minute without waiting.

**Tests:** the `check-receipt` and `run-due-receipt-checks` unit titles; the `receipt-checks-repository` and job integration titles.

**Depends on:** T5.

### T8. Token-secrecy guard and E2E

**Scope:** `invoicing/token-secrecy.integration.test.ts` across every invoicing route and outcome; the E2E happy path with the fake server started by the E2E harness.

**Out of scope:** behavior changes. Bugs found go back to the owning task.

**Acceptance criteria:** product criteria 27 and 28 hold in CI, and the E2E journey passes headless in CI with no outbound network.

**Tests:** the two token-secrecy titles and the E2E title.

**Depends on:** T6, T7.

### Final verification

The final manual check list of section 14 (a real Factpro account or sandbox, a phone browser, a mobile device). The results go in the pull request description. Any assumption found false is fixed in the Factpro adapter through its stated fallback.

## 17. Questions and decisions

### Questions decided by the review gate

**1. How does a «Sin confirmar» boleta or factura resolve?**
- **Answer:** with Factpro's documented v3 lookup, `POST /api/v3/consulta { serie, numero }`, by its own series and number (sections 5.5 and 5.6).
- **Lookup failures:**
  - when it fails, is unreachable or answers something unidentifiable, the receipt stays «Sin confirmar» and its checks continue until they stop;
  - an unidentifiable "not found" never turns it «Rechazada» (A2);
  - an answer carrying another number stops its checks with «revísala en Factpro» (A1).

  No fallback re-sends the document or allows a new number, so a lookup failure can never produce a second valid receipt.
- **Decided by:** the architecture review gate, round 1, consolidated by the coordinator.
- **Reason:** Factpro documents the lookup, so the first draft's premise (no lookup) was false.
- **Discarded:**
  - re-sending the stored payload: it is not needed, and a "number already used" answer would leave a found document unresolved;
  - a seller action «Ya la revisé en Factpro: no se emitió»: a product change, and a wrong click allows a second valid receipt.

**2. Are the Factpro facts asked to Factpro before implementation?**
- **Answer:** no. The design follows Factpro's public v3 documentation. What the docs do not settle stays an assumption (A1–A11) with its fallback and goes to the final manual check list.
- **Decided by:** the coordinator, overriding the reviewers' option 1.
- **Reason:** the founder is not asked mid-run.
- **Discarded:** asking the founder to ask Factpro before T7.

There are no open questions.

### Gate suggestions taken

All of them were taken:

| # | Gate suggestion | Where it is addressed |
| --- | --- | --- |
| 1 | Run budget, signal, claim before lookup, non-blocking order lock, rotation | Performance blocker; sections 2, 5.5, 5.6, 11 and T7 |
| 2 | Job index leading with `companyId`, and `nextCheckAt` on the pending insert | Section 7 |
| 3 | `@@unique([companyId, id])` on `ElectronicReceipt` | Section 7 |
| 4 | `readOrderReceipt` takes the loader's order; cheap card refresh | Section 5.7, T5 criterion 9 |
| 5 | Lock-only capability for checks; reuse of the claimed row | Sections 5.5 and 5.9 |
| 6 | Profile read and replay check before Tx1 | Section 5.4 step 1 |
| 7 | T6/T7 overlap on `routes.ts` | The download route moved to T5 |
| 8 | `OrderForReceipt` has no owner | Defined in T0 |
| 9 | Product criteria 25 and 32 unmapped | Criterion 25 → T4; criterion 32 → T6 |
| 10 | XML fetch past 30 s | 22 s send plus the remainder of a 28 s budget |
| 11 | Mobile gets the state, not the type | Noted for product alignment (section 2) |
| 12 | `Decimal(15, 2)` | Section 7 |
| 13 | Unique-violation mapping | Sections 2 and 11 |

### Round-2 suggestions taken

All of them were taken:

| Gate | Suggestion | Where it is addressed |
| --- | --- | --- |
| Design, blocker | `data.numero` is the full «SERIE-NÚMERO» id | `documentIdOf`; A1, sections 2, 5.5, 6.1, 12; T1 criterion 4; T5 fake server; tests |
| Design 2 | Mobile delivery screen changes to send an amendment | Section 10, T3 criterion 2, two mobile tests |
| Design 3 | `tipo_documento` and `codigo_pais` absent from the v3 example | Not sent; A11 with its fallback; section 12 |
| Design 4 | `mensaje: null` on failures | A3; card omits the detail line; parser test |
| Design 5 | Issuer snapshot per receipt | `ReceiptDocument.issuer`; section 2; T5 criterion 1 |
| Design 6 | «Emitir de nuevo» needs the factura address | The card projection carries the full `ReceiptBuyer` (section 8, T6) |
| Design 7 | Primary-key collision on `ElectronicReceipt.id` | Mapped to `RECEIPT_ID_CONFLICT` (sections 7, 11; T5 criterion 12) |
| Design 8 | Two functions named `amendmentOf` | Domain function renamed `deliveryAmendmentOf`, with an agreement test against the web one |
| Design 9 | Criteria 2 (card) and 18 (web) not in T6 | Added to T6 |
| Performance 1 | Tx2 over-fetch and missing timeouts | `lockOrderReceiptLock`, lock 2000 / statement 3000 / timer 4000 ms (sections 5.4, 11; T5 criterion 10) |
| Performance 2 | PDF stream without deadline | 10 s first byte, 15 s idle (section 5.8; env list) |
| Performance 3 | Companies without due receipts in later rounds | They leave the run (section 5.6; unit test) |
| Performance 4 | Throughput ceiling | Noted in sections 5.6 and 15, with `budgetExhausted` as the signal |

### Round-3 suggestions taken

The gate approved round 3 (design and performance) and all its suggestions were taken:

| Gate | Suggestion | Where it is addressed |
| --- | --- | --- |
| Design 1 | `issuedAt` CHECK contradicted `unconfirmed` found with `09` | CHECK relaxed for `rejected` (section 7); unit and integration tests |
| Design 2 | `OrderForReceipt` could not reuse `paymentSummary` | `paymentStatus` computed by orders in `orderForReceiptOf` (sections 2, 5.9, 6.4; T0 criterion 3) |
| Design 3 | No task owned the buyer checkout UI | T6 owns the checkout files and text; component tests |
| Design 4 | Web parts of criteria 15 and 16 | Added to T6, with component tests |
| Design 5 | Tx1 time outside the 28 s budget | Send deadline `min(22 s, started + 28 s − now − 4 s)` (sections 2, 5.4) |
| Design 6 | Code `1` wording and «A1–A10» in Q2 | Fixed |
| Performance 1 | Two lock timeouts on the manual check | One set per trigger (sections 5.5, 11) |
| Performance 2 | Explicit `companyId` in the claim and card queries | Sections 5.2, 5.6, 5.7 |
| Performance 3 | Partial indexes only in migration SQL | Section 7, T0 criterion 1 |
| Performance 4 | Card refresh in hidden tabs | Paused while hidden (section 2, T6) |

### Deferred items with real risk

For the founder to ask for their Todoist tasks if wanted (they are created only on request):
- Credit notes and voiding from Yoyos: a cancelled order keeps an issued receipt, and a receipt voided in Factpro stays «Emitida» in Yoyos.
- Sending the daily summary of boletas, if Factpro does not take them to SUNAT by itself (A5).
- Key rotation for `INVOICING_TOKEN_KEY` (a key change forces sellers to save their token again).
- Concurrent checks, if `budgetExhausted` shows the one-run sequential ceiling (about 45 checks a minute) is reached.

### Decided unless objected (accepted by the review gate)

**Structure and freeze**
- A new core feature `invoicing`. Peru rules live in `invoicing/domain/peru/`, Factpro in `invoicing/infrastructure/factpro/`, and the country is chosen only in `invoicing/composition.ts`.
- Orders owns `Order.receiptLock` (`{ receiptId, status: issued | in_doubt }`), `ReceiptLock` and `OrderForReceipt` (with `paymentStatus` from its own `paymentSummary`). Invoicing writes the column through `setReceiptLock`, and refusals answer `409 ORDER_HAS_RECEIPT`.
- `PUT /api/orders/:id/delivery` on a locked order: a selection that keeps the stored method, rate, district and agency is an amendment (`deliveryAmendmentOf`). Mobile's delivery screen, in frozen mode, prefills the stored rate and agency, skips the quote and its gates, and sends the stored charge as `expectedPrice`. It keeps the stored charge, with no quote and no `expectedPrice` check. Anything else is `ORDER_HAS_RECEIPT`. Orders without a lock are unchanged.
- Mobile reads `receiptLock: { status } | null` on the order aggregate, and checkout reads `deliveryLocked: boolean`.

**Factpro integration**
- Factpro API v3 at `https://api.factpro.la/api/v3`: `/documentos`, `/consulta`, `/empresas`, and the `archivos` links. Lorito's shape is not used.
- `exito: false` and any 401/403 are told apart by one `GET /empresas` probe with the same token.
- Factpro is called inside the web request, outside any transaction. The send has up to 22 s, shortened so Tx1 plus the send plus 4 s for Tx2 fit 28 s, and the XML fetch the remainder of that budget; Tx2 locks only the order row, with lock 2000 / statement 3000 / timer 4000 ms; a stuck «Pendiente» becomes «Sin confirmar» after 60 s. The PDF stream has a 10 s first-byte and 15 s idle deadline.
- A fake Factpro HTTP server in the v3 shape serves integration and E2E tests; CI makes no outbound call.

**Numbering and resolution**
- Yoyos numbers the documents and sends `numero` explicitly. Factpro's `data.numero` (on `/documentos` and `/consulta`) is compared with the full `documentIdOf(series, number)` (`B001-124`); a different id keeps the receipt «Sin confirmar» with its checks stopped.
- The Factpro body carries only the v3 example's fields: no `tipo_documento`, no `codigo_pais` (A11). Each receipt keeps its issuer snapshot in `document`.
- The number is taken when the attempt is recorded, before calling Factpro. A refused token, or a certain non-delivery, gives it back only if it is still the last one taken; otherwise the gap stays.
- An attempt in doubt keeps its series and number and is resolved only by `/consulta`. It never re-issues with a new number, and a lookup failure never rejects it.
- «Not registered» is definitive only for an identifiable "not found" 10 minutes after sending (A2).

**Amounts and SUNAT state**
- SUNAT state comes from `tipo_estado`: `05` is accepted; `09` is rejected and releases the order; `11`/`13` (voided in Factpro) keep the receipt issued and stop the SUNAT checks; the rest are pending.
- IGV: Yoyos sends IGV-inclusive `precio` with `incluye_tax: true` and no totals. Its per-line split (base rounded half up from cents, IGV = total − base) is the preview and the stored value until the signed XML is stored. The XML's document-level amounts then become the stored base and IGV when they differ, logged; a payable different from the order total is an error log and keeps the stored values.
- The signed XML is stored in Yoyos (`ElectronicReceiptXml`) and read with `fast-xml-parser`. If the first fetch fails, the receipt stays «Emitida», the checks retry for 3 days, and **Descargar XML** retries on demand. The PDF is not copied: it is streamed from Factpro's stored link.

**Checks and the card**
- One scheduled job, `check-electronic-receipts`, runs every minute (no retry, 58 s expiry). It has a 45 s start budget, a 52 s hard end and the job signal. It claims each receipt with a 2-minute lease before the lookup, rotates the first company, gives each company 5 checks per round, and locks the order with `SKIP LOCKED` only when the lock changes. Cadences, deadlines, budgets and grace are environment values.
- **Comprobar ahora** goes through the same claim and answers `CHECK_IN_PROGRESS` when another check holds the receipt.
- The card refresh of a live receipt reads one row, and the order-detail loader passes its own aggregate.

**Security and tests**
- The token is sealed with AES-256-GCM under `INVOICING_TOKEN_KEY`, one key per environment, with no rotation in this version.
- The browser generates the receipt id per dialog attempt. A replay returns the stored attempt, and the preview digest detects order changes.
- The web uses React Router routes and resource routes; invoicing has no new `/api` JSON endpoints.
- Company isolation is tested at route level (A cannot reach B's profile, receipts, checks or downloads). There is no per-table RLS test.

**Accepted limits and product alignment**
- `messageOpenIntervals` ignores the receipt lock (accepted gap, section 15).
- When the draft is promoted, the product text is aligned for two points: mobile learns the receipt's state, not its type; and the card's SUNAT line for a receipt voided in Factpro.
