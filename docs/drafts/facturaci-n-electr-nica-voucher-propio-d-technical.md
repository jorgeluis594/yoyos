# Nota de venta and the sale document: technical design

**Status:** design closed, pending implementation. The founder's change of 2026-12-18 (the delivery to the tax authority in its own table) is applied and was approved by the design gate in round 1 of the split, with its suggestions applied; the founder reviews this document before implementation. Based on `docs/drafts/facturaci-n-electr-nica-voucher-propio-d.md`. Base: branch `facturaci-n-electr-nica-voucher-propio-d` at `c55f774f`.

## 1. Technical goal

Every document an order gets is a **sale document**: one row of `SaleDocument` with a `kind`, `consumer` or `business` (Peru's boleta and factura, the kinds that go to the tax authority) or `sales_note` (Peru's nota de venta). `SaleDocument` holds only the document: who, which order, kind, series, number, issue time, amounts and the frozen copy. Sending a boleta or factura to the tax authority through the provider is a separate aggregate, the **tax submission**: one `TaxSubmission` row per boleta or factura (primary key `saleDocumentId`), which owns the states, the sends, the lookups, the retries, the schedule, the provider record, the tax authority's answer and the signed XML. A sales note never has one.

The code, tables, events, jobs, logs, text keys and the mobile contract stop saying «receipt»: issuing belongs to the sale document vocabulary, sending and checking to the tax submission vocabulary. Production boletas, facturas, their delivery state and their series are kept: renamed in place, and the delivery columns copied into `TaxSubmission` before they leave `SaleDocument`. Nothing is deleted. One table, `DocumentSeries`, keyed by company and kind, hands out the series and number of every document atomically. A seller issues a sales note from the saved order view on the web and prints Yoyos's own PDF at once.

```text
order view (web) ──preview / issue boleta|factura──▶ orders/:orderId/sale-documents ──▶ issueSaleDocument ──▶ SaleDocument + TaxSubmission (queued) + Order.taxSubmissionLock
                 ──preview / issue nota de venta──▶ orders/:orderId/sales-note ──────▶ issueSalesNote ────▶ SaleDocument (kind = sales_note)
                 ──download──▶ orders/:orderId/sale-documents/:documentId/:file ──▶ downloadSaleDocumentFile (PDF of any kind; XML from the submission)
                 ──card / refresh──▶ orders/:orderId/sale-documents (loader) ──▶ readOrderSaleDocuments: { taxDocument + submission, salesNote }
settings/invoicing ──save series──▶ saveSalesNoteSeries ──▶ DocumentSeries (kind = sales_note)
worker: tax_submission_queued → send-tax-submission (sendTaxSubmission); cron check-tax-submissions (runDueTaxSubmissionChecks)
        both read TaxSubmission JOIN SaleDocument in one statement; mobile reads Order.taxSubmissionLock (shared/contracts/orders.ts)
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Two aggregates | **`SaleDocument`** (every kind) is the document; **`TaxSubmission`** (boleta and factura only, 1:1) is its delivery to the tax authority. There is no «tax document» entity: `isTaxDocument(kind)` says whether a document's kind goes to the tax authority, and «tax document» stays only as the name of that kind group (`TaxDocumentKind = "consumer" \| "business"`, the error `ORDER_HAS_TAX_DOCUMENT`, the card field `taxDocument`). |
| Name of the delivery table | `TaxSubmission`. «Submission» names the act (sending the document to the tax authority through the provider) and its lifecycle. «Delivery» is not used because it already means the order's shipping in Yoyos (`Delivery`, `setDelivery`, «Entrega»); «ElectronicDelivery» would collide with it in every search and log. Named by role (rule 5.8): no provider or authority name. |
| What `SaleDocument` keeps | `id`, `companyId`, `orderId`, `kind`, `series`, `number`, `requestedAt` (when Yoyos saved it; the issue date in the snapshot comes from it), `taxableAmount`, `taxAmount`, `totalAmount`, `currency`, `document` (the frozen snapshot), `pdfSource` (which PDF prints the document: document data). |
| What `TaxSubmission` holds | `saleDocumentId` (primary key and, with `companyId`, foreign key to `SaleDocument`), `companyId`, `status` (`queued`, `unconfirmed`, `issued`, `rejected`), `issuedAt`, `unconfirmedAt`, `rejectedAt`, `provider` (hash, QR, provider id, links), `taxAuthorityStatus`, `taxAuthorityCode`, `taxAuthorityDescription`, `rejectionReason`, `providerMessage`, `amountsCheck`, `nextCheckAt`, `checkClaimedUntil`, `lastSentAt`, `overdueLoggedAt`, `xmlStoredAt`. The signed XML (`TaxSubmissionXml`) belongs to the submission: the provider returns it after accepting the send. |
| Amounts after the XML | The signed XML's base and tax become the document's stored amounts when they differ (the existing `tax_adjusted` rule). `storeTaxSubmissionXml` writes `SaleDocument.taxableAmount`/`taxAmount` and `TaxSubmission.amountsCheck`/`xmlStoredAt` in one transaction: the amounts are the document's data, the comparison is the submission's. |
| Amounts of a sales note | `taxableAmount` and `taxAmount` are `NULL` for a sales note (it has no tax split) and required for the tax kinds: one `CHECK` on the document's own data (`SaleDocument_amounts_check`). No submission column is involved. |
| Kind values | `kind` ∈ `consumer`, `business`, `sales_note` on `SaleDocument` and `DocumentSeries`. Country-agnostic (rule 5.7); the Peru module and the texts say «Boleta», «Factura», «Nota de venta». |
| One tax document per order | Kept as today. The rule («una orden, un comprobante», any state, a rejected one included) is checked under the order row lock by reading any tax-kind `SaleDocument` of the order. The database backstop becomes `SaleDocument_tax_order_key`: unique `(companyId, orderId) WHERE kind IN ('consumer', 'business') AND "pdfSource" = 'own'`, the existing own-PDF index with the kind made explicit. It is not widened to every tax-kind row because orders issued before the own PDF may hold several attempts (one rejected, one live), which the current rule keeps valid; a kind-only unique index would fail the migration on them. The status-based «one live per order» index is dropped: every document inserted since the own PDF is `own`, so the own index already allows one per order, and no provider-PDF row can be inserted any more. |
| One sales note per order | Partial unique `(companyId, orderId) WHERE kind = 'sales_note'`. |
| One series table | `ReceiptSeries` becomes `DocumentSeries`, primary key `(companyId, kind)`, kinds `consumer`, `business`, `sales_note`; its foreign key moves from `FiscalProfile` to `Company`; `providerCreated` is `NULL` exactly for `sales_note` (CHECK). Every document of every kind takes its series and number from it with one `UPDATE … RETURNING` under the row lock. Existing rows are converted by the rename, none deleted. |
| The sales note series row | Created lazily (`INSERT … ON CONFLICT DO NOTHING` with the country's default `NV01`, next number 1) on the first issue or series save. Reason: a migration would only cover existing companies and a hook on company creation would make the companies feature write an invoicing table. No row means that default on the settings page. |
| Series format | General `CHECK` (1 to 8 capitals or digits, next number ≥ 1). The Peru sales note rule (4 letters or digits, not starting with B or F) and `NV01` live in the Peru module. |
| Number uniqueness | The existing unique `(companyId, series, number)` on `SaleDocument` covers every kind. |
| Order lock | `Order.receiptLock` becomes `Order.taxSubmissionLock` (`{ saleDocumentId, status: "issued" \| "in_doubt" }`, the JSON key renamed in place). It mirrors the submission's state, so it takes the submission's name. Written only by the submission use cases and the tax issue; a sales note never touches it. |
| Mobile contract | `shared/contracts/orders.ts` renames `receiptLock` to `taxSubmissionLock` in place, with mobile in the same task (memory: contracts change in place). The mobile order schema is strict, so an APK built before the change stops loading orders: the release ships with a new APK built from `origin/main`, and the pull request's deploy notes tell every tester to install it at deploy time. |
| Vocabulary in code | Issuing, the document, its PDF and its card: `SaleDocument*` (and `SalesNote*`). Sending, lookups, retries, schedule, XML, the tax authority's answer and the order lock: `TaxSubmission*`. No identifier, file, table, column, event, job, log event, error code, i18n key or route of the invoicing feature keeps «receipt». Full map in §6.1. |
| What keeps «receipt» | Only what is not an invoicing document: the buyer's payment proof (`receiptImageId`, `receiptUrls`, `viewReceipt`) and mobile printing. |
| Route paths | `orders/:orderId/sale-documents` (card, preview and issue of boleta or factura), `…/sale-documents/check` (Comprobar ahora), `…/sale-documents/:documentId/:file`, `orders/:orderId/sales-note`. Web-only resource routes; mobile never calls them and no link to them is stored or sent. `settings/invoicing` keeps its path. |
| Events, jobs, logs | `electronic_receipt_created` → `tax_submission_queued`; queue `send-electronic-receipt` → `send-tax-submission`; cron `check-electronic-receipts` → `check-tax-submissions`. The issue's success log becomes `sale_document_issued` (every kind); the delivery logs become `tax_submission_*` (§13). The worker retires the old schedule and queues at startup; the new cron re-publishes every due `queued` submission (§9). |
| Migrations | Three, in order: M1 renames (T1), M2 splits the submission out of `SaleDocument` (T2), M3 adds the sales note kind and moves the series foreign key (T3). M2 aborts unless its role bypasses row level security, copies the delivery columns of every boleta and factura into `TaxSubmission` with `INSERT … SELECT`, checks every copied value, and only then drops them from `SaleDocument`. M2 and M3 touch disjoint objects, so they commute (§7). |
| Rolling deploy | All three run before the new instances serve. For the seconds an old instance still runs, its queries on renamed or dropped columns fail as persistence errors (order pages and invoicing answer the usual retry messages); a document published by an old web instance goes to the old queue and the new cron picks it up within a minute. No compatibility views; deploy at a quiet hour. |
| Issuer of a sales note | The fiscal profile's trade name (or legal name), tax id and fiscal address when the company has a saved profile; otherwise the company name from the session (`ReadyAccess.company.name`, passed in the issue input as `companyName`). Frozen in the snapshot. |
| Lines | The boleta's lines (`buildSaleDocumentLines`) without base and tax. |
| Idempotency | The browser generates the sale document id once per dialog attempt, for both kinds; a repeat returns the stored document. |
| Download | One route and use case, `downloadSaleDocumentFile`: the PDF of any kind from the document, the XML only through its submission. |
| PDF | The Peru module draws both (`countries/peru/sale-document-pdf/`, pdfkit, Inter), from the frozen snapshot on every download; never stored. |
| Settings | `settings/invoicing` gains the «Nota de venta» card with its own form; the action gains `intent`: `profile` or `sales_note_series`. |
| Initial values | Issue transaction: the existing 2000 ms lock and 3000 ms statement timeouts. Customer name up to 200 characters. Adjustable. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| `ElectronicReceipt` | `apps/core/prisma/schema.prisma`; `migrations/20261201055624_add_electronic_invoicing`, `20261218151835_receipt_own_pdf_and_delivery` | One row holds the document and its delivery: `status`, `issuedAt`, `unconfirmedAt`, `rejectedAt`, `amountsCheck`, `provider`, `taxAuthority*`, `rejectionReason`, `providerMessage`, `nextCheckAt`, `checkClaimedUntil`, `xmlStoredAt`, `lastSentAt`, `overdueLoggedAt` next to the document's columns. Partial indexes `live_order_key` (status), `own_order_key` (`pdfSource = 'own'`), `due_check_idx` (`nextCheckAt`). Production holds issued rows. |
| `ElectronicReceiptXml` | same migration | Keyed `(companyId, receiptId)`, foreign key to `ElectronicReceipt (companyId, id)`; insert-only fiscal record. |
| `ReceiptSeries` | same migrations | Keyed `(companyId, receiptKind)`, foreign key to `FiscalProfile`, `providerCreated NOT NULL`. |
| SQL objects naming the tables | `20261201055624_add_electronic_invoicing`: function `public.invoicing_companies_with_due_checks(timestamptz)` (`LANGUAGE sql`, `SECURITY DEFINER`, body reads `public."ElectronicReceipt"` by name, called by `receipt-checks-repository.ts`); policies `receipt_series_company_isolation`, `electronic_receipt_company_isolation`, `electronic_receipt_xml_company_isolation`; CHECKs, indexes and foreign keys named `ElectronicReceipt_*`, `ElectronicReceiptXml_*`, `ReceiptSeries_*` | No view or trigger names them, and no SQL object reads `Order.receiptLock`. A rename rewrites references inside CHECKs, indexes, keys and policies but keeps their names, and never rewrites a function body. |
| `Order.receiptLock` | `schema.prisma`; orders `ReceiptLock`, `OrderForReceipt`, `findOrderForReceipt`, `lockOrderReceiptLock`, `setReceiptLock` | Written by invoicing only; read by the web view and, through `shared/contracts/orders.ts` (strict schema), by mobile's cancel line. |
| Domain | `features/invoicing/domain/receipt.ts` | One `Receipt` union by status carries both the document fields and the delivery state; transitions, cadence, `lockFor`, `isOverdue`. |
| Delivery code | `application/send-queued-receipt.ts`, `check-receipt.ts`, `run-due-receipt-checks.ts`, `store-receipt-xml.ts`, `receipt-provider.ts`; `infrastructure/receipt-checks-repository.ts`, `receipt-settle.integration.ts`, `receipt-xml-repository.ts`; `receipt-delivery-composition.ts` | Read and write the single `ElectronicReceipt` row. |
| Issue and card | `application/issue-receipt.ts`, `preview-receipt.ts`, `read-order-receipt.ts`, `download-receipt-file.ts`; `infrastructure/receipt-repository.ts`, `receipt-rows.ts`, `receipt-series-repository.ts` | Pattern for the sales note. |
| Event and jobs | `application/events.ts`, `composition/event-handlers.ts`, `composition/scheduled-jobs.ts`, `worker.ts`; pg-boss adapter `shared/events/infrastructure/pg-boss-provider.ts` (pg-boss 12.35, `schedule`, no unschedule or delete-queue wrapper) | Renamed in T1, with the retirement of the old names. |
| Routes, texts, tests | `app/routes/order-receipt*.ts`, `app/routes.ts`, `invoicing-texts.ts` (`orderReceipt.*`, `receiptLock.*`), `orders/presentation/receipt-lock-text.ts`, `app/locales.ts`, mobile `translations.ts`; invoicing and orders suites, `tests/e2e/electronic-invoicing.spec.ts`, `tests/capture/*` | Renamed in T1. |
| Lines, digest, PDF, country rules | `domain/receipt-lines.ts`, `receipt-digest.ts`, `countries/peru/receipt-pdf/`, `domain/receipt-rules.ts`, `countries/peru/{peru-rules,series}.ts`, `composition.ts` `invoicingCountryOf` | Reused; country rules gain the sales note series. |
| Save confirmation | `orders/presentation/order-view.tsx` (asks when `order.receiptLock` and the save changes products or delivery) | Must also ask for an order with a sales note and no live submission; orders cannot import invoicing internals, invoicing passes the label. |
| Company name | `ReadyAccess.company.name` in the session (`app/private-user-context.ts`, read by `app/routes/invoicing-seller.ts`); `features/users/composition.ts` exports only `accountEmails` | The sales note route passes it in the issue input. |

## 4. Gaps this design closes

1. Invoicing code, storage, events, jobs, logs, texts and the mobile contract say «receipt» (§6.1, T1).
2. The document and its delivery share one row, so a document that is never sent cannot exist without empty delivery columns (§7.2, T2).
3. The series table needs a fiscal profile and knows only tax kinds (§7.3, T3).
4. No use case issues, previews or downloads a sales note; no settings for its series (§5).
5. The card models one document per order (§8).
6. The header, info line, menu and save confirmation know only boleta and factura (§12).
7. No sales note PDF (§12).

## 5. Use cases

All in `features/invoicing/application/`, with `SellerAccess`, returning `Result`. `countryOf` answers `null` (→ `INVOICING_UNAVAILABLE`) when invoicing is switched off or the company is outside Peru. Names are after T1.

### 5.1 Sale document use cases

| Use case | Owner of | Change |
| --- | --- | --- |
| `issueSaleDocument` (from `issueReceipt`) | Issuing a boleta or factura | T1 renames. T2: one transaction inserts the `SaleDocument` row and its `TaxSubmission` row (`queued`, due now) and sets `Order.taxSubmissionLock`; after commit it logs `sale_document_issued` and publishes `tax_submission_queued`. Same rules, numbering, replay and errors as today. |
| `previewSaleDocument` (from `previewReceipt`) | Preview of a boleta or factura | Rename only. |
| `readOrderSaleDocuments`, `readSaleDocumentCard` (from `readOrderReceipt`, `readReceiptCard`) | The order's card | T1 renames. T4: one query returns the order's latest tax-kind document with its submission and the sales note (§8). |
| `downloadSaleDocumentFile` (from `downloadReceiptFile`) | PDF and XML | T1 renames; T2 reads the XML and the stamp through the submission; T4 adds the sales note PDF. |
| `issueSalesNote`, `previewSalesNote` | Sales note | New, T4 (§5.3). |
| `getSalesNoteSeries`, `saveSalesNoteSeries` | Sales note series | New, T3 (§5.4). |
| `saveFiscalProfile` | Fiscal profile | T3: writes and locks the two tax rows of `DocumentSeries`; `connected` requires `providerCreated` on them only. |

### 5.2 Tax submission use cases

| Use case | Change |
| --- | --- |
| `sendTaxSubmission` (from `sendQueuedReceipt`, handler of `tax_submission_queued`) | T1 renames. T2: claims the `TaxSubmission` row and reads the document's series, number, kind, snapshot and amounts in the same `UPDATE … FROM "SaleDocument" … RETURNING` statement; writes the verdict to `TaxSubmission` only (and the order lock as today). |
| `checkTaxSubmission` (from `checkReceipt`, **Comprobar ahora** and the lookups) | T1 renames; T2 reads and writes through the join as above. |
| `runDueTaxSubmissionChecks` (from `runDueReceiptChecks`, cron `check-tax-submissions`) | T1 renames; T2 lists companies with `invoicing_companies_with_due_checks` over `TaxSubmission` and claims due rows on `TaxSubmission_due_check_idx`. |
| `storeTaxSubmissionXml` (from `storeReceiptXml`) | T1 renames; T2 writes `TaxSubmissionXml`, the submission's `xmlStoredAt` and `amountsCheck` and, for `tax_adjusted`, the document's amounts, in one transaction. |

Behavior, retries, cadence, leases, the 24-hour mark and the giving-up rule are unchanged.

### 5.3 `issueSalesNote` and `previewSalesNote` (new, T4)

```ts
/** `companyName` is the company's name from the session (`ReadyAccess.company.name`), the issuer when there is no fiscal profile. */
export type IssueSalesNoteInput = Readonly<{ documentId: SaleDocumentId; orderId: OrderId; customerName: unknown; companyName: string; expectedDigest: string }>;
export type IssueSalesNoteError = InvoicingUnavailable | PersistenceUnavailable | InvalidStoredData | SalesNoteRefusal | BuildLinesError
  | Readonly<{ code: "ORDER_NOT_FOUND" | "DOCUMENT_ID_CONFLICT"; message: string }>
  | Readonly<{ code: "INVALID_CUSTOMER"; message: string }>
  | Readonly<{ code: "ORDER_CHANGED"; message: string; preview: SalesNotePreview }>;
export type IssueSalesNoteDeps = Readonly<{
  countryOf: (country: string) => InvoicingCountryRules | null;
  transaction: <T>(companyId: string, work: () => Promise<Result<T, IssueSalesNoteError>>) => Promise<Result<T, IssueSalesNoteError>>;
  findOrderForSaleDocument: (orderId: OrderId) => Promise<Result<OrderForSaleDocument | null, PersistenceUnavailable | InvalidStoredData>>; // FOR UPDATE
  /** One read by id: the order and kind, and the snapshot only when it is a sales note of that order. */
  findSaleDocumentForReplay: (id: SaleDocumentId, orderId: OrderId) => Promise<Result<SaleDocumentReplay | null, PersistenceUnavailable | InvalidStoredData>>;
  findOrderDocumentKinds: (orderId: OrderId) => Promise<Result<OrderDocumentKinds, PersistenceUnavailable>>;
  takeNextNumber: (kind: SaleDocumentKind, options?: Readonly<{ createWith?: Series }>) => Promise<Result<Readonly<{ series: Series; number: DocumentNumber }>, PersistenceUnavailable>>;
  insertSalesNote: (note: SalesNote) => Promise<Result<null, PersistenceUnavailable | Readonly<{ code: "ORDER_HAS_SALES_NOTE" | "DOCUMENT_ID_CONFLICT"; message: string }>>>;
  findFiscalProfile: (companyId: string, rules: InvoicingCountryRules) => Promise<Result<FiscalProfileView | null, PersistenceUnavailable | InvalidStoredData>>;
  sha256Hex: (text: string) => string;
  log: InvoicingLog;
  clock: () => Date;
}>;
export async function issueSalesNote(input: IssueSalesNoteInput, access: SellerAccess, deps: IssueSalesNoteDeps): Promise<Result<SalesNote, IssueSalesNoteError>>
```

Flow:
1. `countryOf` or `INVOICING_UNAVAILABLE`. `parseCustomerName` (trimmed, ≤ 200, empty → `null`) or `INVALID_CUSTOMER`.
2. Replay: `findSaleDocumentForReplay`; a sales note of this order is returned as is; any other row with that id → `DOCUMENT_ID_CONFLICT`.
3. `findFiscalProfile` outside the transaction; `salesNoteIssuerOf(profile, input.companyName)`.
4. Transaction: order `FOR UPDATE` (`ORDER_NOT_FOUND`); `findOrderDocumentKinds`; the same id already stored for this order → replay (re-read after commit); `canIssueSalesNote`; preview and digest (`ORDER_CHANGED` with the fresh preview); `takeNextNumber("sales_note", { createWith: rules.salesNote.defaultSeries })`; build the `SalesNoteSnapshot`; `insertSalesNote` (a `SaleDocument` row only).
5. After commit: log `sale_document_issued` with `kind: "sales_note"`; return the note. No event, no submission, no order lock.

`previewSalesNote` (input `{ orderId }`): reads the order without a lock and its document kinds, applies `canIssueSalesNote`, reads the current `sales_note` series (default when absent) and returns `SalesNotePreview { series, issueDate, lines, total, digest }`. The number is never shown before issuing.

`downloadSaleDocumentFile` for a sales note: the PDF from `drawSalesNotePdf({ snapshot })` (filename `NV01-15.pdf`); `xml` → `SALE_DOCUMENT_NOT_FOUND`; another order or company → `SALE_DOCUMENT_NOT_FOUND`; a drawing failure logs `sale_document_pdf_failed` and answers `PDF_RENDER_FAILED`. Works on a cancelled order.

### 5.4 `saveSalesNoteSeries` and `getSalesNoteSeries` (new, T3)

```ts
export type SaveSalesNoteSeriesInput = Readonly<{ series: string; nextNumber: string }>;
export type SaveSalesNoteSeriesError = InvoicingUnavailable | PersistenceUnavailable
  | Readonly<{ code: "INVALID_SALES_NOTE_SERIES"; message: string; issues: readonly Readonly<{ field: "series" | "nextNumber"; rule: "required" | "format" | "not_above_last"; lastUsed?: number }>[] }>;
export type SaveSalesNoteSeriesDeps = Readonly<{
  countryOf: (country: string) => InvoicingCountryRules | null;
  transaction: <T>(companyId: string, work: () => Promise<Result<T, SaveSalesNoteSeriesError>>) => Promise<Result<T, SaveSalesNoteSeriesError>>;
  lockDocumentSeries: (kind: SaleDocumentKind, options?: Readonly<{ createWith?: Series }>) => Promise<Result<DocumentSeries, PersistenceUnavailable>>; // lazy insert, then FOR UPDATE
  findLastNumber: (kind: SaleDocumentKind, series: Series) => Promise<Result<DocumentNumber | null, PersistenceUnavailable>>;
  updateDocumentSeries: (change: Readonly<{ kind: SaleDocumentKind; series: Series; nextNumber: DocumentNumber }>) => Promise<Result<null, PersistenceUnavailable>>;
  log: InvoicingLog;
}>;
```

Flow: parse with `rules.salesNote.parseSeries` and `rules.maxDocumentNumber` before any transaction (issues on the fields, nothing written); transaction: `lockDocumentSeries("sales_note", { createWith: default })`, `findLastNumber("sales_note", series)`; `nextNumber ≤ last` → `not_above_last` with `lastUsed`; `updateDocumentSeries`; after commit log `sales_note_series_saved`. Saving the same values again is harmless.

`getSalesNoteSeries` returns the stored `sales_note` row or `{ series: rules.salesNote.defaultSeries, nextNumber: 1 }`. Needs no fiscal profile.

`takeNextNumber(kind, { createWith })`: the lazy insert runs only when `createWith` is given (the sales note callers); a tax issue calls `takeNextNumber(kind)` and its row exists from the profile save.

## 6. Domain and typing

### 6.1 Rename map (T1, mechanical)

T1 gives every name its final form. Until T2 splits the storage, the stateful aggregate that today carries both the document fields and the delivery state is already called `TaxSubmission` (it keeps its document fields until T2 moves them to `SaleDocument`).

| Today | After |
| --- | --- |
| `domain/receipt.ts`: `Receipt`, `QueuedReceipt`, `UnconfirmedReceipt`, `IssuedReceipt`, `RejectedReceipt`, `ReceiptTransition(Error)`, `startReceipt`, `isLive`, `lockFor`, `isOverdue`, `isSendGivenUp`, `nextCheckAt`, `Cadence`, `ProviderRecord`, `TaxAuthorityAnswer`, `RejectionReason`, `AmountsCheck`, `PdfSource` | `domain/tax-submission.ts`: `TaxSubmission`, `QueuedTaxSubmission`, `UnconfirmedTaxSubmission`, `IssuedTaxSubmission`, `RejectedTaxSubmission`, `TaxSubmissionTransition(Error)`, `startTaxSubmission`, the same helpers, `ProviderRecord`, `TaxAuthorityAnswer`, `RejectionReason`, `AmountsCheck`; `PdfSource` moves to `domain/sale-document.ts` |
| `ReceiptDocument`, `ReceiptBuyer`, `ReceiptLine`, `ReceiptTotals`, `ReceiptKind`, `receiptKinds`, `ReceiptId`, `ReceiptNumber`, `parseReceiptNumber`, `documentIdOf` | `domain/sale-document.ts`: `TaxSnapshot`, `TaxBuyer`, `SaleDocumentLine`, `TaxTotals`, `TaxDocumentKind`, `taxDocumentKinds`, `SaleDocumentId`, `DocumentNumber`, `parseDocumentNumber`, `documentIdOf` |
| `receipt-lines.ts` `buildReceiptLines`, `receipt-digest.ts`, `receipt-rules.ts` (`InvoicingCountryRules`, `maxReceiptNumber`, `parseReceiptBuyer`), `issue-rules.ts` `canIssue` | `sale-document-lines.ts` `buildSaleDocumentLines`, `sale-document-digest.ts`, `invoicing-country-rules.ts` (`InvoicingCountryRules`, `maxDocumentNumber`, `parseTaxBuyer`), `issue-rules.ts` `canIssueSaleDocument` |
| Use cases `issueReceipt`, `previewReceipt`, `readOrderReceipt`, `readReceiptCard`, `downloadReceiptFile` | `issueSaleDocument`, `previewSaleDocument`, `readOrderSaleDocuments`, `readSaleDocumentCard`, `downloadSaleDocumentFile` (files `*-sale-document*.ts`) |
| Use cases `sendQueuedReceipt`, `checkReceipt`, `runDueReceiptChecks`, `storeReceiptXml`; `send-outcome-to-handler-result.ts`; ports `ReceiptProvider` (`receipt-provider.ts`), `provider-outcomes.ts` | `sendTaxSubmission`, `checkTaxSubmission`, `runDueTaxSubmissionChecks`, `storeTaxSubmissionXml`; same file for the handler result; `TaxSubmissionProvider` (`tax-submission-provider.ts`), `provider-outcomes.ts` |
| `ReceiptStoreOps`, `ReceiptWithDocument`, `ReceiptChange` | `SaleDocumentStoreOps` (document reads and inserts), `TaxSubmissionStoreOps` (submission writes), `TaxSubmissionChange`; T1 keeps them in one repository file per area, T2 splits the storage behind them |
| `receipt-composition.ts` (export `receipts`), `receipt-delivery-composition.ts` | `sale-document-composition.ts` (export `saleDocuments`), `tax-submission-composition.ts` (export `taxSubmissions`) |
| `receipt-repository.ts`, `receipt-rows.ts`, `receipt-checks-repository.ts`, `receipt-settle.integration.ts`, `receipt-xml-repository.ts`, `receipt-series-repository.ts`, `receipt-db.integration.ts`, `receipt-checks-warning.ts`, `event-payloads.ts` parser | `sale-document-repository.ts`, `sale-document-rows.ts`, `tax-submission-checks-repository.ts`, `tax-submission-settle.integration.ts`, `tax-submission-xml-repository.ts`, `document-series-repository.ts`, `sale-document-db.integration.ts`, `tax-submission-checks-warning.ts`, `parseTaxSubmissionQueued` |
| `countries/peru/receipt-pdf/` (`draw-receipt-pdf.ts`, `receipt-pdf-content.ts`, `receipt-pdf-texts.ts`, fixtures, `tax-authority-qr.ts`, `amount-in-words.ts`) | `countries/peru/sale-document-pdf/` (`draw-sale-document-pdf.ts`, `sale-document-pdf-content.ts`, `sale-document-pdf-texts.ts`, …); `DrawReceiptPdf` → `DrawSaleDocumentPdf` |
| Presentation `order-receipt-actions.tsx`, `issue-receipt-dialog.tsx`, `receipt-card-json.ts`, `receipt-client.ts`, `receipt-lock-label.ts`; `ReceiptCardJson`, `ReceiptApi`, `receiptErrorStatus`, `receiptNumberOf` | `order-sale-document-actions.tsx`, `issue-sale-document-dialog.tsx`, `sale-document-card-json.ts`, `sale-document-client.ts`, `tax-submission-lock-label.ts`; `SaleDocumentCardJson`, `SaleDocumentApi`, `saleDocumentErrorStatus`, `documentNumberOf` |
| Orders `ReceiptLock`, `OrderForReceipt`, `orderForReceiptOf`, `findOrderForReceipt`, `lockOrderReceiptLock`, `setReceiptLock`, `receipt-lock-text.ts` (`receiptCancelParts`, `receiptSaveConfirmText`, `ReceiptLockLabel`), `changesReceipt` | `TaxSubmissionLock`, `OrderForSaleDocument`, `orderForSaleDocumentOf`, `findOrderForSaleDocument`, `lockOrderTaxSubmissionLock`, `setTaxSubmissionLock`, `sale-document-text.ts` (`taxSubmissionCancelParts`, `saleDocumentSaveConfirmText`, `SaleDocumentLabel`), `changesSaleDocument` |
| Error codes `ORDER_HAS_RECEIPT`, `RECEIPT_ID_CONFLICT`, `RECEIPT_NOT_FOUND` | `ORDER_HAS_TAX_DOCUMENT`, `DOCUMENT_ID_CONFLICT`, `SALE_DOCUMENT_NOT_FOUND` |
| Event `electronic_receipt_created` (`ElectronicReceiptCreated { companyId, receiptId }`), queue `send-electronic-receipt`, `sendElectronicReceiptPolicy`, cron `check-electronic-receipts`, `receiptChecksPolicy` | `tax_submission_queued` (`TaxSubmissionQueued { companyId, saleDocumentId }`), `send-tax-submission`, `sendTaxSubmissionPolicy`, `check-tax-submissions`, `taxSubmissionChecksPolicy` |
| Logs | §13 |
| i18n keys `orderReceipt.*`, `issueReceipt.*`, `receiptLock.*`; mobile `orderCancellation.receiptIssued` | `saleDocument.*`, `issueSaleDocument.*`, `taxSubmissionLock.*`; `orderCancellation.taxSubmissionLive`. Spanish values unchanged. |
| Prisma `ElectronicReceipt` (`receiptKind`), `ElectronicReceiptXml` (`receiptId`), `ReceiptSeries` (`receiptKind`), `Order.receiptLock` (key `receiptId`) | `SaleDocument` (`kind`), `TaxSubmissionXml` (`saleDocumentId`), `DocumentSeries` (`kind`), `Order.taxSubmissionLock` (key `saleDocumentId`) |
| Contract `shared/contracts/orders.ts` `receiptLock`; mobile `order.receiptLock` | `taxSubmissionLock` |
| Routes `routes/order-receipt*.ts`, `orders/:orderId/receipt…`, route ids `*-order-receipt*`, `receiptPath` | `routes/order-sale-documents*.ts`, `orders/:orderId/sale-documents…`, `*-order-sale-documents*`, `saleDocumentsPath` |

Not renamed: the `invoicing` folder, `settings/invoicing`, `FiscalProfile`, `InvoicingCountryRules`, `INVOICING_*` and `FACTPRO_*` variables, `invoicing_*` logs and the function `invoicing_companies_with_due_checks`, `tests/e2e/electronic-invoicing.spec.ts` (they name the feature), the payment proof's `receipt*` names and mobile printing.

### 6.2 Types after the split (T2) and the sales note (T3, T4)

`domain/sale-document.ts`:

```ts
export type TaxDocumentKind = "consumer" | "business";
/** Every document an order can get. Only `consumer` and `business` go to the tax authority. */
export type SaleDocumentKind = TaxDocumentKind | "sales_note";
export const isTaxDocument = (kind: SaleDocumentKind): kind is TaxDocumentKind => kind !== "sales_note";
type SaleDocumentBase = Readonly<{ id: SaleDocumentId; companyId: CompanyId; orderId: OrderId; series: Series; number: DocumentNumber; requestedAt: Date; pdfSource: PdfSource }>;
export type SaleDocument =
  | SaleDocumentBase & Readonly<{ kind: TaxDocumentKind; totals: TaxTotals; snapshot: TaxSnapshot }>
  | SaleDocumentBase & Readonly<{ kind: "sales_note"; total: Money; snapshot: SalesNoteSnapshot }>;
export type DocumentSeries = Readonly<{ kind: SaleDocumentKind; series: Series; nextNumber: DocumentNumber }>;
```

`domain/tax-submission.ts`: the status union and its transitions, unchanged in behavior, now without document fields:

```ts
/** What a submission needs from its document: read with it in the same statement, never written by a transition. */
export type SubmittedDocument = Readonly<{ id: SaleDocumentId; orderId: OrderId; kind: TaxDocumentKind; series: Series; number: DocumentNumber; requestedAt: Date; totals: TaxTotals; pdfSource: PdfSource }>;
type SubmissionBase = Readonly<{ saleDocumentId: SaleDocumentId; companyId: CompanyId; document: SubmittedDocument; amountsCheck: AmountsCheck | null;
  nextCheckAt: Date | null; lastSentAt: Date | null; overdueLoggedAt: Date | null }>;
export type TaxSubmission = QueuedTaxSubmission | UnconfirmedTaxSubmission | IssuedTaxSubmission | RejectedTaxSubmission; // same status variants as today
```

`recordXmlStored` returns the submission transition and the document's new `TaxTotals`; the repository writes both in the XML transaction.

`domain/sales-note.ts` (T4):

```ts
export type SalesNoteIssuer = Readonly<{ kind: "fiscal"; name: string; taxId: TaxId; address: string }> | Readonly<{ kind: "company"; name: string }>;
export type SalesNoteLine = Readonly<{ description: string; quantity: number; unitPrice: Money; total: Money }>;
/** The frozen copy: what was agreed with the buyer. Later edits of the order, the profile or the company never change it. */
export type SalesNoteSnapshot = Readonly<{ series: Series; number: DocumentNumber; issuedOn: string; issuer: SalesNoteIssuer; customerName: string | null;
  lines: readonly SalesNoteLine[]; total: Money; currency: Currency }>;
export type SalesNote = Extract<SaleDocument, { kind: "sales_note" }>;
export type SalesNoteRefusal = Readonly<{ code: "ORDER_HAS_SALES_NOTE" | "ORDER_HAS_TAX_DOCUMENT" | "ORDER_CANCELLED" | "NOTHING_TO_INVOICE"; message: string }>;
export type OrderDocumentKinds = Readonly<{ taxDocument: boolean; salesNote: SaleDocumentId | null }>;
export function canIssueSalesNote(order: OrderForSaleDocument, kinds: OrderDocumentKinds): Result<null, SalesNoteRefusal> // sales note → tax document → cancelled → nothing to invoice
export function parseCustomerName(value: unknown): Result<string | null, Readonly<{ code: "INVALID_CUSTOMER"; message: string }>>
export function salesNoteLinesOf(lines: readonly SaleDocumentLine[]): readonly SalesNoteLine[]
export function salesNoteDigest(lines: readonly SalesNoteLine[], total: Money, sha256Hex: (text: string) => string): string
export function salesNoteIssuerOf(profile: FiscalProfileView | null, companyName: string): SalesNoteIssuer
```

- No state machine for a sales note; voiding, when it arrives, adds one.
- `InvoicingCountryRules` gains `salesNote: Readonly<{ defaultSeries: Series; parseSeries: (input: string) => Result<Series, InvalidSeries> }>` (T3), implemented in `countries/peru/series.ts`.
- Row parsers (Zod, strict): `sale-document-rows.ts` parses the document by kind (tax kinds require both amounts and a `TaxSnapshot`; `sales_note` requires no tax amounts and a `SalesNoteSnapshot`); `tax-submission-rows.ts` parses the joined row. A mismatch is `INVALID_STORED_DATA`.

| Layer | Types and authority |
| --- | --- |
| Domain | `SaleDocument`, `isTaxDocument`, `DocumentSeries`; `TaxSubmission` and its transitions; `SalesNote*` |
| Application | Issue and card use cases (sale documents), send and check use cases (submissions), series use cases |
| Infrastructure | `SaleDocument`, `TaxSubmission`, `TaxSubmissionXml`, `DocumentSeries` repositories; Peru rules and PDF; pg-boss retirement |
| Presentation | Zod schemas, texts, header, dialogs, settings cards |

## 7. Persistence

Three migrations, each generated with `pnpm exec prisma migrate dev --create-only` and completed with the SQL Prisma cannot express. Each is one transaction with `SET LOCAL lock_timeout = '5s'` and `statement_timeout = '30s'`. The invoicing tables hold a few hundred rows, so the copy and the DDL share one short transaction (as `20261218151835` did); the only large table, `Order`, gets a catalog-only column rename and one `UPDATE` limited to orders that have a document (M1). No migration deletes a document, a submission, an XML or a series.

### 7.1 M1 `rename_receipts_to_sale_documents` (T1, names only)

PostgreSQL rewrites references inside CHECKs, indexes, foreign keys and policies on a rename but keeps their names, and never rewrites a function body stored as text. Sweep of the three invoicing migrations: one SQL function, three policies, and the CHECKs, indexes and keys below; no view or trigger. Statement order: invoicing tables, the function, then `Order` last.

1. **Tables and columns:** `ElectronicReceipt` → `SaleDocument`, `receiptKind` → `kind`; `ElectronicReceiptXml` → `TaxSubmissionXml`, `receiptId` → `saleDocumentId`; `ReceiptSeries` → `DocumentSeries`, `receiptKind` → `kind`.
2. **Snapshot key:** the frozen `"SaleDocument".document` keeps `receiptKind` as a top-level key and its strict reader requires `kind`: `UPDATE "SaleDocument" SET document = (document - 'receiptKind') || jsonb_build_object('kind', document -> 'receiptKind') WHERE document ? 'receiptKind'` (the buyer's nested `kind` is untouched).
3. **Indexes and keys** to Prisma's default names for the new models (the final names are whatever `prisma migrate diff` expects):

   | Today | After |
   | --- | --- |
   | `ElectronicReceipt_pkey`, `_companyId_id_key`, `_companyId_series_number_key`, `_companyId_orderId_requestedAt_idx` | `SaleDocument_pkey`, `_companyId_id_key`, `_companyId_series_number_key`, `_companyId_orderId_requestedAt_idx` |
   | `ElectronicReceipt_live_order_key`, `_own_order_key`, `_due_check_idx` (partial, SQL only) | `SaleDocument_live_order_key`, `_own_order_key`, `_due_check_idx` (M2 replaces them) |
   | `ElectronicReceipt_companyId_fkey`, `_companyId_orderId_fkey` | `SaleDocument_companyId_fkey`, `_companyId_orderId_fkey` |
   | `ElectronicReceiptXml_pkey`, `_companyId_fkey`, `_companyId_receiptId_fkey` | `TaxSubmissionXml_pkey`, `_companyId_fkey`, `_companyId_saleDocumentId_fkey` |
   | `ReceiptSeries_pkey`, `_companyId_fkey` | `DocumentSeries_pkey`, `_companyId_fkey` |

4. **CHECKs:** `ElectronicReceipt_receiptKind_check` → `SaleDocument_kind_check`; the other `ElectronicReceipt_*` CHECKs (`number`, `status`, `issuedAt`, `currency_supported`, `amounts`, `amountsCheck`, `taxAuthorityStatus`, `taxAuthorityCode`, `rejectionReason`, `providerMessage`, `xmlStoredAt`, `pdfSource`) → `SaleDocument_*`; `ElectronicReceiptXml_byteSize_check` → `TaxSubmissionXml_byteSize_check`; `ReceiptSeries_receiptKind_check` → `DocumentSeries_kind_check`, `ReceiptSeries_{series,nextNumber}_check` → `DocumentSeries_*`.
5. **Policies:** `electronic_receipt_company_isolation` → `sale_document_company_isolation`; `electronic_receipt_xml_company_isolation` → `tax_submission_xml_company_isolation`; `receipt_series_company_isolation` → `document_series_company_isolation`. Grants follow the tables by OID.
6. **Function** `public.invoicing_companies_with_due_checks(check_time timestamptz)`: `CREATE OR REPLACE` with the same name, signature, `RETURNS SETOF uuid`, `LANGUAGE sql STABLE SECURITY DEFINER`, `SET search_path = pg_catalog, pg_temp`, body over `public."SaleDocument"`; restate `REVOKE ALL … FROM PUBLIC` and `GRANT EXECUTE … TO core_app`.
7. **Order** (last): `RENAME COLUMN "receiptLock" TO "taxSubmissionLock"`; rewrite the key `receiptId` → `saleDocumentId` only for orders that have a document (implementation note under T1).

`prisma migrate diff` must be empty afterwards; because it sees neither functions nor policies, the T1 tests check them directly.

### 7.2 M2 `split_tax_submission` (T2)

Order follows the database-migrations skill: create and secure the new table, copy, verify, move dependent objects, and only then drop the old columns.

1. **Create** `TaxSubmission`: `saleDocumentId uuid PRIMARY KEY`, `companyId uuid NOT NULL DEFAULT NULLIF(current_setting('app.company_id', true), '')::uuid`, `status text NOT NULL`, `issuedAt`, `unconfirmedAt`, `rejectedAt`, `lastSentAt`, `overdueLoggedAt`, `nextCheckAt`, `checkClaimedUntil`, `xmlStoredAt` (`timestamptz(3)`), `amountsCheck text`, `provider jsonb`, `taxAuthorityStatus`, `taxAuthorityCode`, `taxAuthorityDescription`, `rejectionReason`, `providerMessage` (`text`); unique `(companyId, saleDocumentId)`; foreign keys `(companyId, saleDocumentId)` → `SaleDocument (companyId, id)` `ON DELETE RESTRICT` and `companyId` → `Company(id)`. In the same statements: `ENABLE` and `FORCE ROW LEVEL SECURITY` and policy `tax_submission_company_isolation` (the standard `USING`/`WITH CHECK` on `companyId`), before any row exists; table grants come from the default privileges of `provision-role.sql`.
2. **Fail closed without RLS bypass.** As the first statement of the migration (listed here next to the copy it protects), a `DO` block raises (rolling the migration back) unless `current_user` is a superuser or has `rolbypassrls` (`pg_roles`). `SaleDocument` is `FORCE ROW LEVEL SECURITY` and the migration runs with no `app.company_id`: a role without the bypass would see zero rows, copy nothing, and the drop in step 9 would lose every document's delivery state. Today the migration role bypasses RLS (`core` in compose, the administrator in `MIGRATION_DATABASE_URL`).
3. **Copy:** `INSERT INTO "TaxSubmission" ("saleDocumentId", "companyId", "status", "issuedAt", …) SELECT "id", "companyId", "status", "issuedAt", … FROM "SaleDocument" WHERE "kind" IN ('consumer', 'business')`, every column named on both sides. The kind filter keeps M2 correct when M3 has already added sales notes (a development database where T3 merged first).
4. **Verify values, not only counts:** a `DO` block raises unless no tax-kind document is missing its submission or differs from it: `NOT EXISTS (SELECT 1 FROM "SaleDocument" d LEFT JOIN "TaxSubmission" s ON s."saleDocumentId" = d.id WHERE d."kind" IN ('consumer', 'business') AND (s."saleDocumentId" IS NULL OR s."companyId" IS DISTINCT FROM d."companyId" OR s."status" IS DISTINCT FROM d."status" OR … for every copied column))`. This catches a mistake in the column lists, which a count cannot.
5. **CHECKs on `TaxSubmission`**, the same expressions moved from `SaleDocument`: `status` in the four states, `issuedAt` by status, `amountsCheck`, `taxAuthorityStatus`, `taxAuthorityCode` length, `rejectionReason`, `providerMessage` length, `xmlStoredAt` (only `issued` or `rejected`). They are added after the copy, so they validate the copied rows.
6. **XML:** drop `TaxSubmissionXml_companyId_saleDocumentId_fkey` (to `SaleDocument`) and add it to `TaxSubmission (companyId, saleDocumentId)`. The XML rows stay untouched.
7. **Indexes:** `CREATE INDEX "TaxSubmission_due_check_idx" ON "TaxSubmission"("companyId", "nextCheckAt") WHERE "nextCheckAt" IS NOT NULL`; drop `SaleDocument_due_check_idx` and `SaleDocument_live_order_key`; drop `SaleDocument_own_order_key` and create `SaleDocument_tax_order_key` on `(companyId, orderId) WHERE kind IN ('consumer', 'business') AND "pdfSource" = 'own'` (§2 «One tax document per order»). Small table: no `CONCURRENTLY` needed inside the transaction.
8. **Function** `invoicing_companies_with_due_checks`: `CREATE OR REPLACE`, same name, signature, security, search path and grants, body `SELECT DISTINCT s."companyId" FROM public."TaxSubmission" s WHERE s."nextCheckAt" IS NOT NULL AND s."nextCheckAt" <= check_time AND (s."checkClaimedUntil" IS NULL OR s."checkClaimedUntil" <= check_time) ORDER BY s."companyId"`. It reads one table on the new due index.
9. **Drop from `SaleDocument`:** the moved CHECKs (`status`, `issuedAt`, `amountsCheck`, `taxAuthorityStatus`, `taxAuthorityCode`, `rejectionReason`, `providerMessage`, `xmlStoredAt`), then the columns `status`, `issuedAt`, `unconfirmedAt`, `rejectedAt`, `amountsCheck`, `provider`, `taxAuthorityStatus`, `taxAuthorityCode`, `taxAuthorityDescription`, `rejectionReason`, `providerMessage`, `nextCheckAt`, `checkClaimedUntil`, `xmlStoredAt`, `lastSentAt`, `overdueLoggedAt` (catalog-only drops). `SaleDocument` keeps `id`, `companyId`, `orderId`, `kind`, `series`, `number`, `requestedAt`, `taxableAmount`, `taxAmount`, `totalAmount`, `currency`, `amounts_check`, `document`, `pdfSource`.

`Order.taxSubmissionLock` keeps its values: its `saleDocumentId` is also the submission's key.

### 7.3 M3 `sale_document_with_sales_note` (T3)

1. `SaleDocument`: kind CHECK with the three kinds; `ALTER COLUMN "taxableAmount", "taxAmount" DROP NOT NULL`; replace `SaleDocument_amounts_check` with `("kind" = 'sales_note' AND "taxableAmount" IS NULL AND "taxAmount" IS NULL) OR ("kind" <> 'sales_note' AND "taxableAmount" IS NOT NULL AND "taxAmount" IS NOT NULL AND "taxableAmount" + "taxAmount" = "totalAmount")`; `CREATE UNIQUE INDEX "SaleDocument_sales_note_order_key" ON "SaleDocument"("companyId", "orderId") WHERE "kind" = 'sales_note'`.
2. `DocumentSeries`: drop the foreign key to `FiscalProfile`, add `DocumentSeries_companyId_fkey` to `Company(id)`; kind CHECK with the three kinds; `ALTER COLUMN "providerCreated" DROP NOT NULL, DROP DEFAULT`; `DocumentSeries_provider_created_check`: `("kind" = 'sales_note') = ("providerCreated" IS NULL)`. The profile save writes `false` explicitly for a new tax row.
3. No data statement and no `sales_note` row (lazy).

**M2 and M3 commute:** M2 touches the submission columns, the XML key, the `live`, `own` and `due` indexes and the function; M3 touches `kind`, the amounts and the sales note index on `SaleDocument`, and `DocumentSeries`. Neither reads what the other changes, so T2 and T3 run in parallel and either may merge first; the second regenerates its migration folder after rebasing so the folder order matches the merge order.

Prisma after M3: `model SaleDocument` (document columns only, `taxSubmission TaxSubmission?`), `model TaxSubmission` (`saleDocument` relation, `xml TaxSubmissionXml?`), `model TaxSubmissionXml`, `model DocumentSeries` related to `Company` (`FiscalProfile.series` removed). The schema comment lists the partial indexes, CHECKs and the function that exist only in SQL.

## 8. Contracts between applications

**Mobile** (`shared/contracts/orders.ts`, T1): `receiptLock: { status } | null` → `taxSubmissionLock: { status } | null`, same values; mobile's model, API adapter, cancel line and translation key follow in the same task. A sales note never sets it. Testers install the new APK at deploy time (§2).

The rest is web-only (`features/invoicing/presentation/`).

**Card** (`sale-document-card-json.ts`; loader of `orders/:orderId/sale-documents` and the tax issue's answer), T4:

```ts
const salesNoteRowSchema = z.strictObject({ id: z.uuid(), series: z.string(), number: z.number().int() });
export const saleDocumentCardSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("unavailable") }),
  // A boleta or factura exists: nothing more can be issued. Its row carries the document (kind, series, number, buyer, totals) and its submission state.
  z.strictObject({ kind: z.literal("tax_document"), taxDocument: taxDocumentRowSchema, salesNote: salesNoteRowSchema.nullable() }),
  // No boleta or factura: one can still be issued (when the profile is complete), and a sales note when there is none.
  z.strictObject({ kind: z.literal("open"), profileComplete: z.boolean(), salesNote: salesNoteRowSchema.nullable(), blocking: blockSchema }),
]);
```
`taxDocumentRowSchema` is today's receipt row with `receiptKind` → `kind` (its status, tax authority line and rejection come from the submission). `none` and `no_profile` become `open` with `profileComplete`. The sales note row carries no customer, lines or amounts.

**Sales note** `orders/:orderId/sales-note` (action), T4:

```ts
export const salesNoteActionSchema = z.discriminatedUnion("intent", [
  z.strictObject({ intent: z.literal("preview") }),
  z.strictObject({ intent: z.literal("issue"), documentId: z.uuid(), customerName: z.string().max(1000), expectedDigest: z.string().min(1).max(200) }),
]);
export const salesNotePreviewSchema = z.strictObject({ series: z.string(), issueDate: z.string(),
  lines: z.array(z.strictObject({ description: z.string(), quantity: z.number().int(), unitPrice: z.number(), total: z.number() })), total: z.number(), digest: z.string() });
// issue answers { salesNote: salesNoteRowSchema }
```
`customerName` is bounded at the boundary only against oversized bodies; the 200-character rule is the domain's. The route adds `companyName` from the session.

**Download** `orders/:orderId/sale-documents/:documentId/:file` (loader): either kind's PDF (`Content-Disposition: attachment; filename="NV01-15.pdf"`, `no-store`); the XML only for a boleta or factura.

**Settings** `settings/invoicing`, T3: loader `{ profile, salesNoteSeries: { series, nextNumber } }`; action body by `intent`: `{ intent: "profile", issuer, series }` or `{ intent: "sales_note_series", series: string, nextNumber: string }` (answers `{ salesNoteSeries }` or the field issues).

Error codes and statuses (`saleDocumentErrorStatus`): `ORDER_HAS_TAX_DOCUMENT` 409, `DOCUMENT_ID_CONFLICT` 409, `SALE_DOCUMENT_NOT_FOUND` 404 (renamed); `ORDER_HAS_SALES_NOTE` 409, `INVALID_CUSTOMER` 400, `INVALID_SALES_NOTE_SERIES` 400 (new); the rest as today. Another company's document answers as if it did not exist. Every response is validated before sending.

## 9. Events and cross-feature integration

- **Event and jobs (T1):** `tax_submission_queued { companyId, saleDocumentId }` with a strict parser, queue `send-tax-submission` with today's policy, cron `check-tax-submissions` with today's schedule and policy. The tax issue publishes after commit; the cron re-publishes a due `queued` submission. A sales note publishes nothing.
- **Old names after the deploy (T1):** the pg-boss adapter gains `retireQueue(name)` (unschedule, then delete the queue and its jobs); the worker calls it idempotently at startup for `check-electronic-receipts` and `send-electronic-receipt` and logs `event_queue_retired`. No document is lost: a `queued` submission whose old job is deleted stays due and `check-tax-submissions` re-publishes it within a minute; a row an old job already claimed is `unconfirmed` and is looked up as today.

| Failure window | What happens | Effect for the user |
| --- | --- | --- |
| An old web instance issues a boleta after the migrations | Its insert fails on the renamed table; the issue answers the retry message | Issues again seconds later |
| A job sits in `send-electronic-receipt` when the new worker starts | The queue is retired; the cron re-publishes the due submission | «Enviando a SUNAT» up to a minute longer |
| An old worker is mid-send when the queue is retired | Its claim already made the row `unconfirmed` (before M2 dropped the column, or its write fails after); completing the deleted job fails harmlessly | «Sin confirmar» until the lookup, as today |

- **Orders:** invoicing uses `findOrderForSaleDocument` (FOR UPDATE inside a transaction), `lockOrderTaxSubmissionLock` and `setTaxSubmissionLock`; orders never imports invoicing.
- **Users:** none. The sales note issuer's fallback is the session's company name passed in the issue input.
- **Save confirmation:** invoicing builds the label (`saveConfirmLabelOf(lock, card)` in `tax-submission-lock-label.ts`), naming the live boleta or factura or, without one, the sales note; orders receives it as a `SaleDocumentLabel` prop (`type: "consumer" | "business" | "sales_note"`).

## 10. Mobile

| File | Change (T1, names only) |
| --- | --- |
| `apps/mobile/src/features/orders/` model and `infrastructure/order-api.ts` | `receiptLock` → `taxSubmissionLock` |
| `presentation/order-detail-screen.tsx`, `translations.ts` | Cancel line reads `order.taxSubmissionLock`; key `orderCancellation.taxSubmissionLive`, same Spanish text |
| Tests under `features/orders/` | Fixtures follow |

No local SQLite change and no sync rule changes.

## 11. Transactions and concurrency

**Numbering, every kind.** `takeNextNumber(kind, { createWith? })` inside the issuing transaction: for a sales note, `INSERT INTO "DocumentSeries" (…, kind, series, "nextNumber", "providerCreated") VALUES (…, 'sales_note', default, 1, NULL) ON CONFLICT DO NOTHING`; then `UPDATE "DocumentSeries" SET "nextNumber" = "nextNumber" + 1 WHERE "companyId" = $1 AND kind = $2 RETURNING series, "nextNumber" - 1`. The row lock serializes every issue of one kind in one company.

**Issue a boleta or factura (T2 onwards).** Order row `FOR UPDATE`; any tax-kind document of the order (index `(companyId, orderId, requestedAt DESC)`); rules and digest; number; `INSERT` `SaleDocument`; `INSERT` `TaxSubmission` (`queued`, `nextCheckAt` = now); `setTaxSubmissionLock`; commit; then log and publish. Both inserts or neither.

**Issue a sales note (T4).** Order row `FOR UPDATE`; the order's document kinds; rules and digest; number; `INSERT` `SaleDocument` (`kind = 'sales_note'`, no tax amounts, `pdfSource = 'own'`); commit. Two issues on one order serialize on the order row: the second sees the note and answers `ORDER_HAS_SALES_NOTE` before taking a number. A boleta issue and a sales note issue on the same order serialize on the order row; the note sees the boleta and answers `ORDER_HAS_TAX_DOCUMENT`; the boleta issue never looks at notes. Backstops: `SaleDocument_sales_note_order_key` and the primary key; a violation maps to `ORDER_HAS_SALES_NOTE` or `DOCUMENT_ID_CONFLICT` and rolls back the number.

**Send and check (T2).** The handler and the cron claim a submission with one statement that updates `TaxSubmission` and reads its document: `UPDATE "TaxSubmission" s SET … FROM "SaleDocument" d WHERE d."companyId" = s."companyId" AND d.id = s."saleDocumentId" AND s."companyId" = $1 AND s."saleDocumentId" = $2 AND s.status = … RETURNING s.*, d.kind, d.series, d.number, d."requestedAt", d."taxableAmount", d."taxAmount", d."totalAmount", d.currency, d.document, d."pdfSource"` (primary keys on both sides); the cron's claim of the next due row uses `TaxSubmission_due_check_idx`. Verdicts write `TaxSubmission` only, conditionally on the expected status and send time, as today; a change of the order lock takes the order row as today. The XML transaction writes `TaxSubmissionXml`, `TaxSubmission` and, for `tax_adjusted`, the two amounts of `SaleDocument`.

**Duplicates.** Same document id (an automatic replay) → the stored document; another id on an order that already has a document of that group → 409, and the view shows the print item.

**Save the sales note series (T3).** Transaction: lazy insert and `SELECT … FOR UPDATE` of the `sales_note` row; last number of the typed series among sales notes; `UPDATE`. An issue in flight holds the same row. The profile save locks only the two tax rows.

**Sales notes never reach the delivery.** Every send, check, lookup and XML query starts from `TaxSubmission`, and a sales note has no row there, so no kind filter is needed on them. The card and the tax issue's guard read `SaleDocument` with `kind IN ('consumer', 'business')`.

**Rolling deploy.** §2 and §9.

## 12. Code organization

| File | Change | Task |
| --- | --- | --- |
| Every file of §6.1 (some 190: `apps/core/src/features/invoicing/**`, the orders lock files, `app/routes/{order-receipt*,order-detail,invoicing-settings}.ts(x)`, `app/routes.ts`, `app/locales.ts`, `src/composition/{event-handlers,scheduled-jobs}.ts`, `src/worker.ts`, `tests/e2e/electronic-invoicing.spec.ts`, `tests/capture/*`, `shared/contracts/orders.ts`, `apps/mobile/src/features/orders/**`) | Mechanical rename, `git mv` for files | T1 |
| `apps/core/prisma/schema.prisma`, migration M1 | §7.1 | T1 |
| `src/shared/events/infrastructure/pg-boss-provider.ts` (+ integration test), `src/worker.ts` | `retireQueue` and its startup call | T1 |
| `features/invoicing/infrastructure/document-series-repository.ts` | Its failure log becomes `sale_document_store_failed` with `kind` | T1 |
| `scripts/ci.sh`, `.dependency-cruiser.*` | Only if they name renamed paths | T1 |
| `schema.prisma`, migration M2 | §7.2 | T2 |
| `domain/sale-document.ts`, `domain/tax-submission.ts` (+ tests) | `SaleDocument` without delivery fields; `TaxSubmission` with `SubmittedDocument` | T2 |
| `infrastructure/sale-document-repository.ts`, `sale-document-rows.ts`, `tax-submission-rows.ts` (new), `tax-submission-checks-repository.ts`, `tax-submission-settle.integration.ts`, `tax-submission-xml-repository.ts`, `sale-document-db.integration.ts` | Document reads and inserts on `SaleDocument`; submission claims, verdicts and XML on `TaxSubmission` joined in one statement | T2 |
| `application/{issue-sale-document,send-tax-submission,check-tax-submission,run-due-tax-submission-checks,store-tax-submission-xml,download-sale-document-file,read-order-sale-documents}.ts` and their tests | Adapt to the two aggregates; behavior unchanged | T2 |
| `tax-submission-composition.ts`, `sale-document-composition.ts` | Wiring of the split repositories | T2 |
| `tests/capture/facturaci-n-electr-nica-voucher-propio-d.capture.ts` | Its raw SQL that sets the delivery columns (`UPDATE` on the renamed table) writes `TaxSubmission` | T2 |
| `schema.prisma`, migration M3 | §7.3 | T3 |
| `domain/sale-document.ts` (`SaleDocumentKind`, `DocumentSeries`), `invoicing-country-rules.ts`, `countries/peru/{series,peru-rules}.ts` | Sales note kind and series rules | T3 |
| `infrastructure/{document-series-repository,fiscal-profile-repository,provider-setup-repository}.ts` | `takeNextNumber(kind, { createWith })`, `lockDocumentSeries`, `findLastNumber`, `updateDocumentSeries`; the profile on its two tax rows | T3 |
| `application/{get,save}-sales-note-series.ts` (+ tests), `save-fiscal-profile.ts` | §5.4 | T3 |
| `presentation/{schemas,invoicing-settings-form,invoicing-texts}.ts(x)`, `sales-note-series-form.tsx` (new), `app/routes/invoicing-settings.tsx` | The «Nota de venta» card | T3 |
| `features/invoicing/composition.ts` | Wires `getSalesNoteSeries` and `saveSalesNoteSeries` next to `saveFiscalProfile` | T3 |
| `domain/sales-note.ts` (+ test), `application/{issue-sales-note,preview-sales-note}.ts` (+ tests), `download-sale-document-file.ts`, `read-order-sale-documents.ts` | §5.3, the card | T4 |
| `infrastructure/{sales-note-repository,sale-document-rows}.ts` | Sales note insert, replay read, document kinds, card query | T4 |
| `infrastructure/sale-document-repository.ts` | `findOrderTaxDocumentId` (the tax issue's and preview's guard) filters `kind IN ('consumer', 'business')`, so a sales note never blocks a boleta; the insert's violation mapping maps `SaleDocument_tax_order_key` to `ORDER_HAS_TAX_DOCUMENT` and `SaleDocument_sales_note_order_key` to `ORDER_HAS_SALES_NOTE` (today a regex on the old index names) | T4 |
| `countries/peru/sale-document-pdf/draw-sales-note-pdf.ts` (+ test), `sale-document-pdf-texts.ts` | The sales note PDF and its texts («NOTA DE VENTA», «Este documento no es un comprobante de pago.», «Público general») | T4 |
| `sale-document-composition.ts` | Wiring of the sales note use cases and `drawSalesNotePdf` | T4 |
| `presentation/{schemas,sale-document-card-json,order-sale-document-actions,sale-document-client,tax-submission-lock-label,invoicing-texts}.ts(x)`, `issue-sales-note-dialog.tsx` (new) | Header combinations, dialog, info line, menu item, client, save label, texts | T4 |
| `orders/presentation/{order-view.tsx,sale-document-text.ts}` | Ask before saving when the label names a document; `sales_note` label | T4 |
| `app/routes/order-sales-note.ts` (new; passes `companyName` from `context.get(privateUserContext).company.name`), `order-sale-documents*.ts`, `order-detail.tsx`, `app/routes.ts` | Sales note route; card and download | T4 |

Domain and application name no country; `NV01`, the B/F rule and the PDF texts live in `countries/peru/`, selected only by `invoicingCountryOf` and `sale-document-composition.ts`.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `sale_document_issued` (was `electronic_receipt_created`; now every kind) | info | `issue-sale-document.ts`, `issue-sales-note.ts`, after commit | `["companyId", "orderId", "saleDocumentId", "kind", "series", "number", "durationMs"]` |
| `tax_submission_issued`, `_rejected`, `_unconfirmed`, `_not_sent`, `_requeued`, `_overdue`, `_send_given_up`, `_result_not_saved`, `_send_skipped`, `_not_published`, `_check_inconclusive`, `_checks_run`, `_store_failed`, `_file_failed`, `_not_connected`, `_issuer_differs`, `_tax_authority_unknown_state`; `invalid_stored_tax_submission` | unchanged levels | unchanged places | today's fields with `receiptId` → `saleDocumentId`, `receiptKind` → `kind` |
| `sale_document_pdf_failed` (was `electronic_receipt_pdf_failed`) | error | `download-sale-document-file.ts` | `["companyId", "saleDocumentId", "kind", "errorCode"]` |
| `sale_document_store_failed` | error | `document-series-repository.ts` (from T1), sale document and sales note repositories | `["companyId", "kind", "operation", "errorCode"]` |
| `invalid_stored_sale_document` | error | `sale-document-rows.ts` and the repositories that parse a document row (card, download, replay, sales note), from T2 | `["companyId", "saleDocumentId", "kind", "errorCode"]` |
| `order_sale_document_card_unavailable` (was `order_receipt_card_unavailable`) | warn | `order-detail.tsx` | unchanged |
| `event_queue_retired` | info | worker startup, once per retired name that existed | `["queue"]` |
| `sales_note_series_saved` | info | `save-sales-note-series.ts` after commit | `["companyId", "series", "nextNumber"]` |

Business refusals return a `Result` without a log. Never logged: the customer name, lines, amounts, the issuer's data. No `tax_submission_*` line is ever written for a sales note. The founder's saved log searches move from `electronic_receipt_*` to `tax_submission_*` and `sale_document_issued`; the permanent doc lists them when the draft is promoted.

## 14. Tests

### T1 (rename)

The whole existing suite, renamed, is the test: core unit, integration and E2E, mobile Jest, typecheck, lint and dependency checks pass with no assertion changed except names. New:
- `test("the rename migration keeps every boleta, factura, series and XML row with its values and the order's submission lock")`
- `test("after the rename migration the due-checks company listing reads the renamed table and no invoicing table, policy, index, constraint or function names the old tables")`
- `test("retiring the old send and check queues removes their schedule and pending jobs and is harmless when they do not exist")`
- `test("a queued submission whose old job was retired is re-published by the check run")`
- `test("a numbering failure logs sale_document_store_failed with the kind")`
- `test("no invoicing identifier, file, table, event, job, log event or i18n key keeps the receipt name")` (CI grep over `features/invoicing`, the orders lock files, routes, `schema.prisma` and `shared/contracts/orders.ts`, excluding the payment proof names and the applied migration folders and the tests that target them by name, such as `receipt-own-pdf-migration.integration.test.ts` with `…_receipt_own_pdf_and_delivery`: applied migrations are never renamed). The M1 and M2 migration tests follow that file's pattern: apply every migration before the target, seed as administrator, then apply the target.

### T2 (split)

The existing invoicing suites, adapted to the two aggregates, pass with the same assertions on behavior. New:
- `test("the split migration copies every document's delivery state, provider record, tax authority answer and schedule into its submission")`
- `test("the split migration aborts when the migration role does not bypass row level security")`
- `test("the split migration copies only boletas and facturas when sales notes already exist")`
- `test("after the split migration the XML rows belong to their submissions and every boleta and factura prints, downloads its XML and is checked as before")`
- `test("issuing a boleta stores the document and its queued submission in one transaction and neither when the insert of either fails")`
- `test("the database refuses a second own-PDF boleta or factura for the same order and accepts an order with a legacy rejected attempt and its live document")`
- `test("the send handler claims the submission and reads its document in one statement")`
- `test("storing a signed XML with a different tax split updates the document's amounts and the submission's check together")`
- `test("the due-checks listing and claim read only the submission table")`

### Unit (core, T3 and T4)

- `test("accepts a four-character sales note series not starting with B or F and refuses B002 and F001")` (T3)
- `test("refuses a next number at or below the last sales note issued with that series")` (T3)
- `test("reads the default series NV01 with next number 1 when the company never saved one")` (T3)
- `test("refuses a sales note when the order already has one, before checking the cancellation")`
- `test("refuses a sales note when the order already has a boleta or factura")`
- `test("refuses a sales note on a cancelled order and on an order with a zero total")`
- `test("allows a sales note on an unpaid order without delivery")`
- `test("keeps an empty customer name as public and refuses one over 200 characters")`
- `test("builds the sales note lines from the boleta lines without base or tax")`
- `test("changes the sales note digest when a line or the total changes")`
- `test("issues a sales note with the next number and the frozen issuer from the fiscal profile")`
- `test("issues a sales note with the session's company name as issuer when there is no fiscal profile")`
- `test("returns the stored sales note when the same id is issued again")`
- `test("answers a conflict when the document id belongs to another order or to a boleta")`
- `test("answers ORDER_CHANGED with the fresh preview when the order changed since the preview")`
- `test("draws a sales note PDF with the number, the customer, the total in words and the footer, and no tax breakdown or QR")`
- `test("draws Público general when the sales note has no customer")`
- `test("reads a card with a boleta and a sales note as the tax document with its sales note")`
- `test("reads a card with only a sales note as open with the sales note")`

### Integration (core, real database)

T3:
- `test("the database refuses a sales note with tax amounts and a boleta without them")`
- `test("the database refuses a second sales note for the same order")`
- `test("the database refuses a sales note series with providerCreated and a tax series without it")`
- `test("a company without a fiscal profile saves its sales note series")`
- `test("saving the series to NV02 with next number 50 makes the next number NV02-50")`
- `test("two simultaneous numbers of the same kind are consecutive and different kinds do not wait on each other")`
- `test("the sales note series of another company is neither read nor written")`
- `test("the fiscal profile is connected with its two tax series created and ignores the sales note series")`

T4:
- `test("two simultaneous sales notes on one order give one note and ORDER_HAS_SALES_NOTE without taking a number")`
- `test("a boleta can be issued on an order that has a sales note")`
- `test("a sales note has no submission, never sets the order's submission lock and never appears in the due checks")`
- `test("issuing a sales note answers the note and its PDF downloads with the same bytes after the order and the company name change")`
- `test("the download route answers not found for a sales note of another company or another order, and for its XML")`
- `test("the card route answers open with the sales note when the order has no boleta or factura")`
- `test("the sales note route answers not found with invoicing switched off")`

### Web (component)

- `test("shows the series error next to the field and keeps the typed values")` (T3)
- `test("offers Boleta, Factura and Nota de venta on an order without documents")`
- `test("disables Boleta, Factura and Nota de venta on a cancelled order without documents and says it is cancelled")`
- `test("shows Imprimir nota de venta as the button on a cancelled order with only a sales note")`
- `test("offers Nota de venta and the billing setup line when the fiscal profile is missing")`
- `test("offers Boleta, Factura and Imprimir nota de venta when the order has only a sales note")`
- `test("shows Imprimir comprobante and adds Imprimir nota de venta to Más acciones when the order has a boleta and a sales note")`
- `test("shows the tax document first and the sales note after it in the info line")`
- `test("asks ¿Emitir de todos modos? before a sales note on an unpaid order, saying it is issued for the total")`
- `test("issues a sales note, closes the dialog, downloads the PDF and announces it")`
- `test("keeps the dialog open with the customer and a refreshed detail when the order changed")`
- `test("reads the order again when the issue answer is lost and shows Imprimir nota de venta")`
- `test("asks before saving product changes on an order with a sales note and names it")`

### E2E (web, happy path, T4)

- `test("a seller issues a sales note, then a boleta for the same order, and prints both")`

### Pending manual checks

- The three migrations on a copy of production data: counts of documents, submissions, XML and series; boletas and facturas printing, downloading XML and being checked; orders with a live boleta or factura showing their cancel line on web and on the new APK.
- After the deploy: the old pg-boss schedule and queues are gone and `check-tax-submissions` lists companies every minute.
- The sales note PDF on paper; the header and the dialog at phone width.

## 15. Limits and checks during implementation

- Out: voiding, editing, mobile issuing, conversion into a boleta, a documents list, several series, ticket format, sending the PDF from Yoyos (product draft).
- APKs built before T1 cannot parse orders: the release ships with a new APK, and the deploy notes tell every tester to install it at deploy time.
- T1's reviewer reads its diff with rename detection (`git diff -M`, word diff); its pull request says so.
- The startup retirement of the old queue names stays until a later change removes it.
- Verify that pg-boss 12.35's `deleteQueue` removes the queue's jobs and that `unschedule` of a missing schedule is not an error.
- Verify the Prisma default names of every renamed or new index and constraint with `prisma migrate diff`; functions and policies are checked by the tests.
- M2: run the copy and the value check against a production copy before the deploy (pending manual check).
- `docs/electronic-invoicing.md`, `docs/orders.md`, `docs/order-view.md` and `docs/event-bus.md` name the old identifiers; they are updated when this draft is promoted on merge.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1: T1 (rename, names only)
Wave 2: T2 (split the submission) ∥ T3 (sales note storage, one series table, settings)
Wave 3: T4 (after T2 and T3)
```

4 tasks, and why not fewer: T1 is a mechanical rename of some 190 files that must reach review with no behavior in it; T2 (the submission split: migration with a production data copy and every delivery query, some 1,200 lines) and T3 (the sales note schema, the series table and its settings card, some 1,000 lines) are different areas and together exceed one task, and they run in parallel because their migrations touch disjoint objects (§7.3) and their code touches different repositories; T4 (issue flow, PDF and header, some 1,500 lines) needs both. T1 is not split further: core, contract, mobile, database and jobs must change together to compile. T4 does not join T3: together they exceed one task.

Merge rule for wave 2: T2 and T3 both edit `schema.prisma` and `domain/sale-document.ts` (T2 removes the delivery fields, T3 adds `SaleDocumentKind`, `isTaxDocument` and `DocumentSeries`), and M3 makes `taxableAmount` and `taxAmount` nullable in the generated client, which T2's parsers (`sale-document-rows.ts`, `tax-submission-rows.ts`) must then accept. Whichever task merges second rebases, reconciles the model, `domain/sale-document.ts` and those parsers, and regenerates its migration folder so the folder order matches the merge order.

### T1. Rename receipts to sale documents and tax submissions everywhere

**Scope:** the rename map of §6.1 and nothing else: identifiers, files (`git mv`), Prisma models and M1 (§7.1, including the function, policies, constraints and indexes), the order's lock column and JSON key, the mobile contract and mobile code, the event, queue, cron and log names, error codes, i18n keys (values unchanged), route files, paths and ids; `retireQueue` and its startup call; the series repository's `sale_document_store_failed`; the CI grep test.
**Out of scope:** any behavior or storage-shape change (the split, the `sales_note` kind, nullable amounts, the series foreign key, new texts); the payment proof's `receipt*` names and mobile printing.
**Acceptance criteria:**
1. After M1 on a database with B001-124 «Emitida» with XML, F001-37 «Rechazada», both tax series and an order whose lock is `{ receiptId, status: "in_doubt" }`: the documents print, the XML downloads, the order reads `taxSubmissionLock: { saleDocumentId, status: "in_doubt" }`, and the series keep their next numbers.
1b. With B001-124 «Sin confirmar» and due, the `check-tax-submissions` run lists its company through `invoicing_companies_with_due_checks` and looks it up; no name of the invoicing objects (the three tables, their policies, indexes and constraints, the function and its body) mentions `ElectronicReceipt`, `ReceiptSeries` or `receipt`. The check is scoped to those objects so a future payment-proof object does not break it.
2. Issuing a boleta logs `sale_document_issued`, publishes `tax_submission_queued`, and `send-tax-submission` sends it (`tax_submission_issued`).
3. With a job left in `send-electronic-receipt` and the schedule `check-electronic-receipts` present, a worker start removes both and the queued document is sent through `send-tax-submission` after the next `check-tax-submissions` run.
4. The mobile cancel line of an order with a live boleta reads the same Spanish text from `taxSubmissionLock`.
5. Every existing test passes with only names changed; the CI grep finds no invoicing «receipt» name.
**Tests:** the T1 tests of §14 and the whole existing suite.
**Files:** the T1 rows of §12; pattern: the existing files; `migrations/20261218151835_receipt_own_pdf_and_delivery/migration.sql` for the migration style.
**Review:** own — a migration renaming tables, a function and a column holding production fiscal documents and order locks, the web–mobile contract, and the delivery's event and job names.
**Depends on:** nothing.
**Implementation notes:**
- The `Order` rename holds an `ACCESS EXCLUSIVE` lock on `Order` until commit, so the JSON key `UPDATE` must not scan the whole table: drive it from the documents, `UPDATE "Order" o SET … FROM (SELECT DISTINCT "companyId", "orderId" FROM "SaleDocument") d WHERE o."companyId" = d."companyId" AND o.id = d."orderId" AND o."taxSubmissionLock" IS NOT NULL`, which uses the `(companyId, id)` unique index of `Order`. Put the `Order` statements last.

### T2. Split the tax submission out of the sale document

**Scope:** M2 (§7.2: create `TaxSubmission` with RLS, RLS-bypass guard, tax-kind copy, value check, moved CHECKs, XML key, due index, tax order index, function over `TaxSubmission`, drop the delivery columns); the Prisma models; `SaleDocument` and `TaxSubmission` domain types with `SubmittedDocument`; the split repositories and row parsers; the tax issue inserting both rows; send, check, cron and XML reading and writing through the single joined statements of §11; wiring.
**Out of scope:** the sales note kind, nullable amounts, `DocumentSeries` changes, settings, any visible change. Behavior, retries, cadence and texts stay as after T1.
**Acceptance criteria:**
1. After M2 on a database with B001-124 «Emitida» (provider record, SUNAT accepted, XML), F001-37 «Rechazada» (reason, provider message), B001-125 «Sin confirmar» due and a legacy order with a rejected provider-PDF attempt and a live one: every submission row holds the copied values, `SaleDocument` has no delivery column, every document prints and downloads its XML, B001-125 is listed and looked up by the next check run, and the legacy order keeps both rows.
2. Run by a role without `BYPASSRLS`, M2 aborts and leaves the tables as after M1; with a sales note already present (M3 applied first), M2 copies only the boletas and facturas and its value check passes.
3. Issuing a boleta stores the document and a `queued` submission and sets the order lock; a failure inserting either leaves neither and takes no number.
4. A send claims the submission and reads its document in one statement; a verdict writes only `TaxSubmission` and the order lock.
5. A signed XML with base 75.41 and tax 13.59 for S/ 89.00 stores the XML, marks `tax_adjusted` on the submission and writes 75.41 and 13.59 on the document, in one transaction.
**Tests:** the T2 tests of §14 and the existing invoicing suites, adapted.
**Files:** the T2 rows of §12; pattern: `migrations/20261201055624_add_electronic_invoicing/migration.sql` for a new tenant table with RLS, `20261218151835_receipt_own_pdf_and_delivery/migration.sql` for data statements in the migration transaction, `infrastructure/tax-submission-checks-repository.ts` for the claims.
**Review:** own — a migration that copies production delivery state into a new table before dropping it, a new tenant table with RLS, and the claims and verdict writes of the delivery (concurrency).
**Depends on:** T1.
**Implementation notes:**
- Every claim, verdict and lookup statement starts from `TaxSubmission` by primary key or by `TaxSubmission_due_check_idx` and joins `SaleDocument` by its primary key in the same statement; no second query per row, no read of `document` when the step does not send (lookups and verdicts select only series, number, kind and amounts).
- The copy selects the columns by name (no `SELECT *`), so a column order difference cannot shift values.
- M2 takes its table locks up front, right after the `SET LOCAL` timeouts: `LOCK TABLE "SaleDocument", "TaxSubmissionXml" IN ACCESS EXCLUSIVE MODE`. Otherwise the copy takes a weak lock on `SaleDocument` and the later `DROP COLUMN` upgrades it, while the foreign key swap locks `TaxSubmissionXml` in between. An old worker's XML transaction, which writes both tables, can then deadlock with the migration. With the locks taken up front there is a single bounded wait, and on a few hundred rows the hold lasts milliseconds.
- In the cron's claim, the `FOR UPDATE SKIP LOCKED` subquery reads `TaxSubmission` alone: `SELECT "saleDocumentId" FROM "TaxSubmission" WHERE "companyId" = … AND "nextCheckAt" … ORDER BY "nextCheckAt", "saleDocumentId" LIMIT 1 FOR UPDATE SKIP LOCKED`, on `TaxSubmission_due_check_idx`. The join to `SaleDocument` goes only in the outer `UPDATE … FROM`, which never locks the document row. If the subquery joined `SaleDocument` under a bare `FOR UPDATE`, it would also lock document rows, and the cron would contend with the XML transaction's amounts write.

### T3. Store sales notes and number every document from one series table

**Scope:** M3 (§7.3); `SaleDocumentKind` with `sales_note`, `DocumentSeries`, `isTaxDocument`; `takeNextNumber(kind, { createWith })` with the lazy sales note row; the fiscal profile on the two tax rows; the Peru sales note series rules and default; `getSalesNoteSeries`, `saveSalesNoteSeries`; the `settings/invoicing` loader and intents; the «Nota de venta» card with its own **Guardar**, field errors, saved, failed and in-doubt states and the discard guard.
**Out of scope:** the submission split (T2); issuing, previewing or printing a sales note; the order view; the card contract.
**Acceptance criteria:**
1. After M3, existing boletas, facturas and both tax series behave exactly as before it.
2. A sales note with tax amounts, a boleta without them, a second sales note for an order, a `sales_note` series with `providerCreated`, or a tax series without it, is refused by the database.
3. A company that never saved a series sees «NV01» and 1; saving «NV02» and 50 stores the row; «B002» answers a `format` issue; with NV02-50 used, 10 answers `not_above_last` with `lastUsed` 50.
4. A company without a fiscal profile saves its sales note series; the profile stays absent.
5. Another company's series is never read or written.
6. The profile's `connected` ignores the sales note series.
**Tests:** the T3 tests of §14; the existing invoicing suites stay green.
**Files:** the T3 rows of §12; pattern: `application/save-fiscal-profile.ts`, `infrastructure/document-series-repository.ts`, the M1 migration.
**Review:** own — schema change on tables holding production fiscal documents and series, the numbering lock for every kind, and company isolation of the series.
**Depends on:** T1.
**Implementation notes:**
- `findLastNumber(kind, series)` and the profile's last-number query read one row with `WHERE "companyId" = … AND series = … AND kind … ORDER BY number DESC LIMIT 1`, served by the unique `(companyId, series, number)` index (kind is a residual filter); never `max()` over a kind-only filter or a `findMany`.
- The profile save locks its two tax rows with one `SELECT … WHERE "companyId" = … AND kind IN ('consumer', 'business') ORDER BY kind FOR UPDATE` (primary key `(companyId, kind)`, fixed order against deadlocks), and the profile read gets the two tax rows in that same single query now that the `FiscalProfile.series` relation is gone.
- The sales note series lock in `saveSalesNoteSeries` is held only for the lazy insert, the last-number read and the update; parse and validate the form before opening the transaction, as §5.4 says.

### T4. Issue, print and show the nota de venta from the order

**Scope:** `domain/sales-note.ts`; `issueSalesNote`, `previewSalesNote`, the sales note branch of `downloadSaleDocumentFile`; the sales note repository; the issuer (`salesNoteIssuerOf` from the fiscal profile or the session's company name); `draw-sales-note-pdf.ts`; the new card contract and `readOrderSaleDocuments`/`readSaleDocumentCard`; the sales note route; the header combinations, **Más acciones** item, info line, «¿Emitir de todos modos?» line, the «Emitir nota de venta» dialog with its failure table, the in-doubt re-read, the PDF download, and the save confirmation naming the sales note; texts; the E2E.
**Out of scope:** the series settings (T3); any change to the submission, checks or mobile.
**Acceptance criteria:** the product draft's criteria 1–7, 9, 10 and 12, in particular:
1. «Pedido #1042» (S/ 89.00), company without fiscal profile: **Nota de venta** is enabled; issuing with «Carla Ríos» downloads «NV01-1» with the business name, the lines, «Total S/ 89.00», «Son: ochenta y nueve con 00/100 soles» and the footer, without IGV, QR or hash.
2. The same order then gets B001-124; the info line reads «Boleta B001-124 · enviando a SUNAT · Nota de venta NV01-1»; **Imprimir comprobante** prints the boleta and **Más acciones** → **Imprimir nota de venta** prints the note unchanged.
3. An order with F001-37 never offers **Nota de venta**; an order with only NV01-2 offers **Boleta**, **Factura** and **Imprimir nota de venta**.
4. Two simultaneous issues on «Pedido #1045»: one gets NV01-3, the other closes with «Este pedido ya tiene una nota de venta.», and the next order gets NV01-4.
5. A repeat with the same dialog attempt after a lost answer returns NV01-7, never NV01-8.
6. After changing the order's products (the save asks «Este pedido ya tiene la nota de venta NV01-6») and renaming the business, NV01-6 prints the same bytes.
7. A sales note has no `TaxSubmission` row, and no `tax_submission_*` log is written for it.
**Tests:** the T4 tests of §14 and the E2E.
**Files:** the T4 rows of §12; pattern: `application/issue-sale-document.ts`, `application/download-sale-document-file.ts`, `countries/peru/sale-document-pdf/draw-sale-document-pdf.ts`, `presentation/issue-sale-document-dialog.tsx`, `app/routes/order-sale-documents.ts`.
**Review:** own — numbering under the order and series locks, idempotent replay of the issue, and the order view's document rules.
**Depends on:** T2, T3.
**Implementation notes:**
- The card reads the order's latest boleta or factura with its submission (`LEFT JOIN "TaxSubmission"` by primary key) and its sales note in one query on the `(companyId, orderId, requestedAt DESC)` index, selecting the card columns and `document->'buyer'` for the tax row only; the sales note row selects `id`, `series`, `number` and never `document`.
- `findOrderDocumentKinds` selects only `id` and `kind` on the same index; it runs under the order lock, so it reads no JSON.
- The issue's replay check reads the row once by id (`id`, `orderId`, `kind`, and the snapshot only when it is a sales note of that order).
- `downloadSaleDocumentFile` reads the document by id once and branches on its kind; only the sales note branch and the own-PDF branch select `document`, and only the XML and stamp branch joins the submission.
- The issue transaction does only the order lock, the kinds read, the digest, the number and the insert; the fiscal profile read and the customer name parse stay outside it, and nothing is logged or drawn before commit.

### Final verification

The manual checks of §14 (production copy of the three migrations, pg-boss after the deploy, `check-tax-submissions` listing companies, paper PDF, phone width, new APK) with their results in the pull request description. The deploy notes say: deploy at a quiet hour, and every tester installs the new APK at deploy time.

## 17. Questions decided by the review gate

The founder confirms these in the final pull request.

1. **The `receiptLock` rename of the mobile contract forces a new APK: is that acceptable, or should the old wire name be kept?** Answer: acceptable, keep the rename (§2 «Mobile contract», §8); the field is now `taxSubmissionLock`. Decided by the design review gate (reviewer), round 1, 2026-12-18, on the coordinator's question. Reason: the founder already decided the full rename, contract included, and contracts change in place; the APK goes only to testers, built from `origin/main`; the release step is in the draft, with the condition that the pull request's deploy notes tell every tester to install the new APK at deploy time, because the strict mobile order schema stops every order from loading on an old APK. Discarded: keeping `receiptLock` as the wire name with an internal mapping, which avoids the forced update but leaves a «receipt» name in the invoicing vocabulary against a closed decision, for no user benefit.

Founder decisions already applied in this draft (not reopened): one `SaleDocument` table with kinds `consumer`, `business` and `sales_note`; the full rename of the invoicing vocabulary; one `DocumentSeries` table for every kind with its foreign key to `Company`; the delivery to the tax authority in its own 1:1 table (`TaxSubmission`), with production rows copied before the columns leave `SaleDocument` (2026-12-18, after the gate's approval).

Deferred with real risk (a Todoist task only if the founder asks):
- **Removing the startup retirement of the old queue names** (§9, §15): harmless while it stays; forgetting it leaves two idempotent calls per worker start.
- **Voiding a nota de venta** (product draft, «Out of this version»): until it exists a mistaken nota de venta stays on the order with its number.
