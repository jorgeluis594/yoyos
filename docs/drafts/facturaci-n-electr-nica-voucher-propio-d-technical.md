# Nota de venta and the sale document: technical design

**Status:** design closed, pending implementation (design gate approved in round 2, 2026-12-18; the founder reviews this document before implementation). Based on `docs/drafts/facturaci-n-electr-nica-voucher-propio-d.md`. Base: branch `facturaci-n-electr-nica-voucher-propio-d` at `1fdd67d2`.

## 1. Technical goal

Every document an order gets is a **sale document**: one row of `SaleDocument` with a `kind`, `consumer` or `business` (Peru's boleta and factura, the **tax documents**) or `sales_note` (Peru's nota de venta). The code, the tables, the events, the jobs, the logs, the texts' keys and the mobile contract stop naming invoicing documents «receipt»: everything moves to the sale document vocabulary, and to «tax document» where only boletas and facturas are meant. Production boletas, facturas and series are converted in place by renames; nothing is deleted. One table, `DocumentSeries`, keyed by company and kind, hands out the series and number of every document atomically. A seller issues a sales note from the saved order view on the web: one transaction under the order row lock checks the rules, takes the next number from `DocumentSeries`, stores the frozen copy and answers at once; the browser downloads Yoyos's own PDF, drawn from that copy on every download. A sales note has no state, no provider delivery, no checks and no order lock.

```text
order view (web) ──preview / issue──▶ orders/:orderId/sales-note ──▶ issueSalesNote ──▶ SaleDocument (kind = sales_note)
                 ──download───────▶ orders/:orderId/sale-documents/:documentId/pdf ──▶ downloadSaleDocumentFile ──▶ drawSalesNotePdf | drawTaxDocumentPdf
                 ──card / refresh──▶ orders/:orderId/sale-documents (loader) ──▶ readOrderSaleDocuments: { taxDocument, salesNote }
settings/invoicing ──save series──▶ saveSalesNoteSeries ──▶ DocumentSeries (kind = sales_note)
tax documents: issueTaxDocument → SaleDocument (consumer|business) → tax_document_created → send-tax-document job; check-tax-documents cron
                                 → Order.taxDocumentLock (orders) → mobile cancel line (shared/contracts/orders.ts taxDocumentLock)
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Vocabulary in code | **Sale document** (`SaleDocument*`) is every document; **tax document** (`TaxDocument*`) the boleta or factura part; **sales note** (`SalesNote*`) the nota de venta. No identifier, file, table, column, event, job, log event, error code, i18n key or route of the invoicing feature keeps «receipt». The full map is §6.1. |
| What keeps «receipt» | Only what is not an invoicing document: the buyer's payment proof (`receiptImageId`, `receiptUrls`, `viewReceipt` in payments, orders and mobile) and the printing receipts of mobile. They are a different concept and are not touched. |
| Storage of the common concept | One table, `SaleDocument`, renamed in place from `ElectronicReceipt`. The tax part (status, delivery, provider record, tax authority answer, checks, PDF source) is the set of columns that are `NULL` exactly when `kind = 'sales_note'`, enforced by one `CHECK`. No second table: the tax part has no identity of its own and the delivery and checks keep reading one row. |
| Kind values | `kind` ∈ `consumer`, `business`, `sales_note` on `SaleDocument` and `DocumentSeries`. Country-agnostic (rule 5.7); the Peru module and the texts say «Boleta», «Factura», «Nota de venta». |
| One series table | `ReceiptSeries` becomes `DocumentSeries`, primary key `(companyId, kind)`, kind `consumer`, `business` or `sales_note`. Its foreign key moves from `FiscalProfile` to `Company`, so a sales note series exists without a fiscal profile. `providerCreated` is `NULL` exactly for `sales_note` (CHECK): the provider step concerns tax series only. Every document of every kind takes its series and number from this table with one `UPDATE … RETURNING` under its row lock. Existing rows are converted by the rename; none is deleted. |
| The sales note series row | Created lazily: the issue and the series save run `INSERT … ON CONFLICT DO NOTHING` with the country's default (`NV01`, next number 1) before taking the row lock. No row means that default when the settings page reads it. Reason: a migration would only cover existing companies and a hook on company creation would make the companies feature write an invoicing table; the lazy insert covers both in the one place that numbers. |
| Series format | General `CHECK` (1 to 8 capitals or digits, next number ≥ 1). The Peru rule for the sales note (4 letters or digits, not starting with B or F) and the default `NV01` live in the Peru module. |
| Number uniqueness | The existing unique `(companyId, series, number)` covers every kind; the Peru series rules keep sales note series apart from boleta and factura series. |
| One per order | Partial unique index `(companyId, orderId) WHERE kind = 'sales_note'` backs the rule checked under the order lock. The tax backstops are unchanged in meaning: the live index filters on `status` (`NULL` for notes) and the own-PDF index on `pdfSource = 'own'` (`NULL` for notes). |
| Order lock | `Order.receiptLock` becomes `Order.taxDocumentLock` (column and JSON shape unchanged: `{ saleDocumentId, status }`, the key `receiptId` renamed in place by the migration). A sales note never reads or writes it. |
| Mobile contract | `shared/contracts/orders.ts` renames `receiptLock` to `taxDocumentLock`, in place and with mobile in the same task (repository memory: contracts change in place, no versioned contracts). An APK built before the change fails to parse orders (the mobile order schema is strict: the whole order list and detail stop loading, not only the cancel line), so the release of this change ships with a new APK built from `origin/main`, and the pull request's deploy notes say that every tester must install it right when the deploy happens. |
| Route paths | Renamed too: `orders/:orderId/sale-documents` (card, tax preview and issue), `…/sale-documents/check`, `…/sale-documents/:documentId/:file`, and `orders/:orderId/sales-note` (sales note preview and issue). They are web-only resource routes called by the order view; mobile never calls them and no link to them is stored or sent (the seller sends the PDF file, not a link), so renaming breaks nothing. `settings/invoicing` keeps its path: it names the feature, not the document. |
| Events, jobs, logs | `electronic_receipt_created` → `tax_document_created`; queue `send-electronic-receipt` → `send-tax-document`; cron `check-electronic-receipts` → `check-tax-documents`; every `electronic_receipt_*` log event → `tax_document_*`. Old-named jobs are not consumed after the deploy: the `check-tax-documents` cron re-publishes every due `queued` row, and the worker retires the old schedule and queues at startup (§9). |
| Rolling deploy | The rename migration runs before the new instances serve. For the seconds an old instance still runs, its queries on renamed tables and on `Order.receiptLock` fail as persistence errors (order pages and invoicing answer the usual retry messages) and a document published by an old web instance goes to the old queue, where the new cron picks it up within a minute. No compatibility views or dual names: the deploy is done at a quiet hour. |
| Issuer of a sales note | The fiscal profile's trade name (or legal name), tax id and fiscal address when the company has a saved profile; otherwise the company's name in Yoyos. Frozen in the document. The company name comes from the session the route already holds (`ReadyAccess.company.name`), passed in the issue input as `companyName`; no cross-feature lookup and no extra query. |
| Lines | The tax document's lines (`buildSaleDocumentLines`) without base and tax: the same detail on both papers of an order. |
| Idempotency | The browser generates the sale document id once per dialog attempt, for both kinds; a repeat returns the stored document. |
| Download | One route and one use case, `downloadSaleDocumentFile`, serve the PDF of either kind (the XML only for tax documents), because the id is a `SaleDocument` id and the order view prints either. |
| PDF | The Peru module draws the sales note (`sale-document-pdf/draw-sales-note-pdf.ts`, pdfkit, Inter) from the frozen copy on every download; never stored. |
| Settings | `settings/invoicing` gains a card «Nota de venta» with its own form; the action gains `intent`: `profile` (the existing body) or `sales_note_series`. |
| Initial values | Issue transaction: the existing lock timeout (2000 ms) and statement timeout (3000 ms). Customer name up to 200 characters. Adjustable. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| `ElectronicReceipt`, `ElectronicReceiptXml`, `ReceiptSeries`, `FiscalProfile` | `apps/core/prisma/schema.prisma`; partial indexes and CHECKs in `migrations/*add_electronic_invoicing`, `20261218151835_receipt_own_pdf_and_delivery` | `status`, `taxableAmount`, `taxAmount`, `pdfSource` `NOT NULL`; `receiptKind` `consumer` or `business`; `ReceiptSeries` keyed `(companyId, receiptKind)` with a foreign key to `FiscalProfile` and `providerCreated NOT NULL`. Production holds issued rows. |
| `Order.receiptLock` | `schema.prisma` `Order.receiptLock Json?`; orders domain `ReceiptLock`, `OrderForReceipt`, capabilities `findOrderForReceipt`, `lockOrderReceiptLock`, `setReceiptLock` | Written by invoicing only; read by the orders web view and, through `shared/contracts/orders.ts`, by mobile's cancel line (`order-detail-screen.tsx`). |
| Invoicing feature | `apps/core/src/features/invoicing/` (some 160 files using «receipt» names: `domain/receipt.ts`, `issue-receipt.ts`, `check-receipt.ts`, `send-queued-receipt.ts`, `receipt-composition.ts`, `receipt-delivery-composition.ts`, `receipt-repository.ts`, `countries/peru/receipt-pdf/`, `presentation/order-receipt-actions.tsx`, …) | Renamed by T1. |
| Event and jobs | `application/events.ts` (`electronic_receipt_created`, queue id `send-electronic-receipt`), `composition/event-handlers.ts`, `composition/scheduled-jobs.ts` (`check-electronic-receipts`), `worker.ts`; pg-boss adapter `shared/events/infrastructure/pg-boss-provider.ts` (`boss.schedule`) | Renamed by T1, with the retirement of the old names. The adapter has no unschedule or delete-queue operation today. |
| Routes | `app/routes/order-receipt.ts`, `order-receipt-check.ts`, `order-receipt-file.ts`, public and localized entries in `app/routes.ts` | Renamed by T1. |
| Texts | `features/invoicing/presentation/invoicing-texts.ts` (`orderReceipt.*`, `receiptLock.*`), `features/orders/presentation/receipt-lock-text.ts`, `app/locales.ts`; mobile `orders/presentation/translations.ts` (`orderCancellation.receiptIssued`) | Keys renamed by T1; Spanish copy unchanged. |
| Tests | Invoicing unit and integration suites, `orders/presentation/{api-routes,order-items-routes}.integration.test.ts`, `tests/e2e/electronic-invoicing.spec.ts`, `tests/capture/*` | Follow the renames. |
| Tax issue | `application/issue-receipt.ts` | Pattern for `issueSalesNote`. |
| Lines and digest | `domain/receipt-lines.ts` `buildReceiptLines`, `domain/receipt-digest.ts` | Reused for the sales note. |
| Card read | `application/read-order-receipt.ts`, `receipt-repository.ts` `findLatestReceiptCard` | Reads the latest row of any kind; changes to the tax document plus the sales note. |
| Tax guards | `findOrderReceiptId`, `findReceipt`, the fiscal profile's last-number query, the checks, the settle writes, the XML repository, `provider-setup-repository.ts` and the profile's `connected` count (`series: { every: { providerCreated: true } }`) | Filter by company and order or id only; must filter tax kinds once sales notes exist. |
| Numbering | `infrastructure/receipt-series-repository.ts` `takeNextNumber` (`UPDATE … RETURNING`) | Becomes the single numbering for every kind. |
| PDF | `infrastructure/countries/peru/receipt-pdf/` | Renamed; reused for the sales note. |
| Country rules | `domain/receipt-rules.ts` `InvoicingCountryRules`; `countries/peru/peru-rules.ts`, `series.ts`; selected in `composition.ts` `invoicingCountryOf` | Gains the sales note series rules. |
| Save confirmation | `orders/presentation/order-view.tsx` asks when `order.receiptLock` and the save changes products or delivery; dependency-cruiser forbids orders importing invoicing internals | Must also ask for an order with a sales note and no live tax document; invoicing passes the label. |
| Company name | `ReadyAccess.company.name` in the session (`app/private-user-context.ts`, read by `app/routes/invoicing-seller.ts`); `features/users/composition.ts` exports only `accountEmails`, with no public company lookup | The sales note route reads the name from the session and passes it in the issue input. |
| SQL objects naming the old tables | `20261201055624_add_electronic_invoicing/migration.sql`: function `public.invoicing_companies_with_due_checks(timestamptz)` (`LANGUAGE sql`, `SECURITY DEFINER`, body reads `public."ElectronicReceipt"`, called by `receipt-checks-repository.ts`); policies `receipt_series_company_isolation`, `electronic_receipt_company_isolation`, `electronic_receipt_xml_company_isolation`; CHECKs, indexes and foreign keys named `ElectronicReceipt_*`, `ElectronicReceiptXml_*`, `ReceiptSeries_*` (also in `20261218151835_receipt_own_pdf_and_delivery`) | No view or trigger names them. A table rename does not rewrite a function body stored as text; the other objects follow the rename but keep their old names. All listed in §7.1. |

## 4. Gaps this design closes

1. Invoicing code, storage, events, jobs, logs, texts and the mobile contract name documents «receipt» (§6.1, T1).
2. No table holds a document that is not a tax document (§7).
3. Every tax query reads any row of the order or id, so a sales note would be read as a broken tax document (§11).
4. The series table needs a fiscal profile and knows only tax kinds (§7).
5. No use case issues, previews or downloads a sales note (§5).
6. The card contract models one document per order (§8).
7. The header, info line, menu and save confirmation know only boleta and factura (§12).
8. No sales note PDF (§12).
9. The settings page cannot read or save a sales note series (§5).

## 5. Use cases

All live in `features/invoicing/application/`, receive `SellerAccess` and return `Result`. `countryOf` answers `null` (→ `INVOICING_UNAVAILABLE`) when invoicing is switched off or the company is outside Peru. Names are after T1's rename.

### 5.1 `issueSalesNote` (new, `issue-sales-note.ts`)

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
  findSaleDocumentRef: (id: SaleDocumentId) => Promise<Result<Readonly<{ orderId: OrderId; kind: SaleDocumentKind }> | null, PersistenceUnavailable>>;
  findOrderDocumentKinds: (orderId: OrderId) => Promise<Result<OrderDocumentKinds, PersistenceUnavailable>>;
  findSalesNote: (id: SaleDocumentId) => Promise<Result<SalesNote | null, PersistenceUnavailable | InvalidStoredData>>;
  takeNextNumber: (kind: SaleDocumentKind, defaultSeries: Series) => Promise<Result<Readonly<{ series: Series; number: DocumentNumber }>, PersistenceUnavailable>>;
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
2. Replay: `findSaleDocumentRef(documentId)`; a sales note of the same order → `findSalesNote` and return it; any other row with that id → `DOCUMENT_ID_CONFLICT`.
3. `findFiscalProfile` outside the transaction; `salesNoteIssuerOf(profile, input.companyName)` builds the issuer (the profile's trade or legal name, tax id and address, else the company name). Nothing the lock protects depends on it.
4. Transaction: `findOrderForSaleDocument` FOR UPDATE (`ORDER_NOT_FOUND`); `findOrderDocumentKinds`; the same id already stored for this order → replay (re-read after commit, as `issueTaxDocument`); `canIssueSalesNote(order, kinds)`; preview and digest comparison (`ORDER_CHANGED` with the fresh preview); `takeNextNumber("sales_note", rules.salesNote.defaultSeries)`; build the frozen `SalesNoteSnapshot`; `insertSalesNote`.
5. After commit: log `sales_note_created`; return the note. No event.

### 5.2 `previewSalesNote` (new, `preview-sales-note.ts`)

Input `{ orderId }`. Reads the order without a lock and its document kinds, applies `canIssueSalesNote`, reads the current sales note series (`findDocumentSeries("sales_note")`, the default when absent) and returns `SalesNotePreview { series, issueDate, lines, total, digest }`. The number is never shown before issuing.

### 5.3 `downloadSaleDocumentFile` (renamed from `downloadReceiptFile`, extended)

Input `{ orderId, documentId, file: "pdf" | "xml" }`. Reads the document's kind: a tax document follows the current flow unchanged; a sales note answers its PDF from `drawSalesNotePdf({ snapshot })` (filename `NV01-15.pdf`), and `xml` for a sales note is `SALE_DOCUMENT_NOT_FOUND`. A document of another order or company is `SALE_DOCUMENT_NOT_FOUND`. A drawing failure logs `sales_note_pdf_failed` and answers `PDF_RENDER_FAILED`. Works on a cancelled order.

### 5.4 `saveSalesNoteSeries` (new, `save-sales-note-series.ts`)

```ts
export type SaveSalesNoteSeriesInput = Readonly<{ series: string; nextNumber: string }>;
export type SaveSalesNoteSeriesError = InvoicingUnavailable | PersistenceUnavailable
  | Readonly<{ code: "INVALID_SALES_NOTE_SERIES"; message: string; issues: readonly Readonly<{ field: "series" | "nextNumber"; rule: "required" | "format" | "not_above_last"; lastUsed?: number }>[] }>;
export type SaveSalesNoteSeriesDeps = Readonly<{
  countryOf: (country: string) => InvoicingCountryRules | null;
  transaction: <T>(companyId: string, work: () => Promise<Result<T, SaveSalesNoteSeriesError>>) => Promise<Result<T, SaveSalesNoteSeriesError>>;
  lockDocumentSeries: (kind: SaleDocumentKind, defaultSeries: Series) => Promise<Result<DocumentSeries, PersistenceUnavailable>>; // lazy insert, then FOR UPDATE
  findLastNumber: (kind: SaleDocumentKind, series: Series) => Promise<Result<DocumentNumber | null, PersistenceUnavailable>>;
  updateDocumentSeries: (change: Readonly<{ kind: SaleDocumentKind; series: Series; nextNumber: DocumentNumber }>) => Promise<Result<null, PersistenceUnavailable>>;
  log: InvoicingLog;
}>;
```

Flow: parse with `rules.salesNote.parseSeries` and `rules.maxDocumentNumber` (issues on the fields, nothing written); transaction: `lockDocumentSeries("sales_note", default)`, `findLastNumber("sales_note", series)`; `nextNumber ≤ last` → `not_above_last` with `lastUsed`; `updateDocumentSeries`; after commit log `sales_note_series_saved`. Saving the same values again is harmless, so a save in doubt can be repeated.

### 5.5 `getSalesNoteSeries` (new, `get-sales-note-series.ts`)

Returns the stored `sales_note` row or `{ series: rules.salesNote.defaultSeries, nextNumber: 1 }`. Needs no fiscal profile.

### 5.6 Existing use cases that change

| Use case (after T1) | Change |
| --- | --- |
| Every invoicing use case | T1 renames it and its types (§6.1) without changing behavior. |
| `readOrderSaleDocuments`, `readSaleDocumentCard` (from `readOrderReceipt`, `readReceiptCard`) | Read the order's tax document and sales note in one query and return the new card (§8). With a tax document nothing else is read; without one, the profile and (for the refresh) the order are read as today for `profileComplete` and `blocking`. |
| `issueTaxDocument`, `previewTaxDocument` | No logic change; `findOrderTaxDocumentId` answers only tax kinds, so a sales note does not block a boleta or factura; `takeNextNumber` takes `kind` and a default it never uses for tax kinds (their rows exist from the profile save). |
| `saveFiscalProfile` | Writes the tax kinds of `DocumentSeries`; its row lock and last-number query read tax kinds only; `connected` requires `providerCreated` on the two tax rows only. |
| `runDueTaxDocumentChecks`, `checkTaxDocument`, `sendQueuedTaxDocument`, `storeTaxDocumentXml` | No logic change; their repositories filter tax kinds (§11). |

## 6. Domain and typing

### 6.1 Rename map (T1, mechanical)

| Today | After |
| --- | --- |
| `domain/receipt.ts`: `Receipt`, `QueuedReceipt`, `UnconfirmedReceipt`, `IssuedReceipt`, `RejectedReceipt`, `ReceiptTransition(Error)`, `startReceipt`, `ReceiptDocument`, `ReceiptBuyer`, `ReceiptLine`, `ReceiptTotals`, `ReceiptKind`, `receiptKinds`, `ReceiptId`, `ReceiptNumber`, `parseReceiptNumber` | `domain/tax-document.ts`: `TaxDocument`, `QueuedTaxDocument`, `UnconfirmedTaxDocument`, `IssuedTaxDocument`, `RejectedTaxDocument`, `TaxDocumentTransition(Error)`, `startTaxDocument`, `TaxDocumentSnapshot`, `TaxDocumentBuyer`, `SaleDocumentLine`, `TaxDocumentTotals`, `TaxDocumentKind`, `taxDocumentKinds`; `domain/sale-document.ts`: `SaleDocumentId`, `DocumentNumber`, `parseDocumentNumber` |
| `receipt-lines.ts` `buildReceiptLines`, `receipt-digest.ts`, `receipt-rules.ts` (`maxReceiptNumber`, `parseReceiptBuyer`) | `sale-document-lines.ts` `buildSaleDocumentLines`, `tax-document-digest.ts`, `invoicing-country-rules.ts` (`maxDocumentNumber`, `parseTaxDocumentBuyer`) |
| Use cases `issueReceipt`, `previewReceipt`, `checkReceipt`, `downloadReceiptFile`, `readOrderReceipt`, `readReceiptCard`, `sendQueuedReceipt`, `storeReceiptXml`, `runDueReceiptChecks`; ports `ReceiptProvider`, `ReceiptStoreOps`; files `*-receipt*.ts` | `issueTaxDocument`, `previewTaxDocument`, `checkTaxDocument`, `downloadSaleDocumentFile`, `readOrderSaleDocuments`, `readSaleDocumentCard`, `sendQueuedTaxDocument`, `storeTaxDocumentXml`, `runDueTaxDocumentChecks`; `TaxDocumentProvider`, `SaleDocumentStoreOps`; files `*-tax-document*.ts` / `*-sale-document*.ts` |
| `receipt-composition.ts`, `receipt-delivery-composition.ts`, export `receipts` | `sale-document-composition.ts`, `tax-document-delivery-composition.ts`, export `saleDocuments` |
| Repositories `receipt-repository.ts`, `receipt-rows.ts`, `receipt-checks-repository.ts`, `receipt-xml-repository.ts`, `receipt-series-repository.ts`, `receipt-settle.integration.ts`, `receipt-db.integration.ts`, `receipt-own-pdf-migration.integration.test.ts` | `sale-document-repository.ts`, `tax-document-rows.ts`, `tax-document-checks-repository.ts`, `tax-document-xml-repository.ts`, `document-series-repository.ts`, `tax-document-settle.integration.ts`, `sale-document-db.integration.ts`; the old migration test keeps testing its migration under the new names |
| `countries/peru/receipt-pdf/` (`draw-receipt-pdf.ts`, `receipt-pdf-content.ts`, `receipt-pdf-texts.ts`, …) | `countries/peru/sale-document-pdf/` (`draw-tax-document-pdf.ts`, `tax-document-pdf-content.ts`, `sale-document-pdf-texts.ts`, …) |
| Presentation `order-receipt-actions.tsx`, `issue-receipt-dialog.tsx`, `receipt-card-json.ts`, `receipt-client.ts`, `receipt-lock-label.ts`; `ReceiptCardJson`, `ReceiptApi`, `receiptErrorStatus` | `order-sale-document-actions.tsx`, `issue-tax-document-dialog.tsx`, `sale-document-card-json.ts`, `sale-document-client.ts`, `tax-document-lock-label.ts`; `SaleDocumentCardJson`, `SaleDocumentApi`, `saleDocumentErrorStatus` |
| Orders: `ReceiptLock`, `OrderForReceipt`, `orderForReceiptOf`, `findOrderForReceipt`, `lockOrderReceiptLock`, `setReceiptLock`, `receipt-lock-text.ts` (`receiptCancelParts`, `receiptSaveConfirmText`, `ReceiptLockLabel`), `changesReceipt` | `TaxDocumentLock`, `OrderForSaleDocument`, `orderForSaleDocumentOf`, `findOrderForSaleDocument`, `lockOrderTaxDocumentLock`, `setTaxDocumentLock`, `sale-document-text.ts` (`taxDocumentCancelParts`, `saleDocumentSaveConfirmText`, `SaleDocumentLabel`), `changesSaleDocument` |
| Error codes `ORDER_HAS_RECEIPT`, `RECEIPT_ID_CONFLICT`, `RECEIPT_NOT_FOUND` | `ORDER_HAS_TAX_DOCUMENT`, `DOCUMENT_ID_CONFLICT`, `SALE_DOCUMENT_NOT_FOUND` |
| Event `electronic_receipt_created` (`ElectronicReceiptCreated { companyId, receiptId }`), queue `send-electronic-receipt`, cron `check-electronic-receipts`, `sendElectronicReceiptPolicy` | `tax_document_created` (`TaxDocumentCreated { companyId, saleDocumentId }`), `send-tax-document`, `check-tax-documents`, `sendTaxDocumentPolicy` |
| Logs `electronic_receipt_*` (`_created`, `_issued`, `_rejected`, `_unconfirmed`, `_not_sent`, `_requeued`, `_overdue`, `_send_given_up`, `_result_not_saved`, `_send_skipped`, `_delivery_not_published`, `_pdf_failed`, `_check_inconclusive`, `_checks_run`, `_store_failed`, `_file_failed`, `_not_connected`, `_issuer_differs`, `_tax_authority_unknown_state`), `invalid_stored_electronic_receipt`, `order_receipt_card_unavailable`; fields `receiptId`, `receiptKind` | `tax_document_*` with the same suffixes, `invalid_stored_tax_document`, `order_sale_document_card_unavailable`; fields `saleDocumentId`, `kind`. Exception: the numbering repository (`document-series-repository.ts`), which serves every kind, logs `sale_document_store_failed` with `kind`, never a `tax_document_*` line |
| i18n keys `orderReceipt.*`, `receiptLock.*`, `issueReceipt.*` (invoicing, orders); mobile `orderCancellation.receiptIssued` | `saleDocument.*`, `taxDocumentLock.*`, `issueTaxDocument.*`; mobile `orderCancellation.taxDocumentIssued`. The Spanish values do not change. |
| Prisma `ElectronicReceipt`, `ElectronicReceiptXml` (`receiptId`), `ReceiptSeries`, column `receiptKind`, `Order.receiptLock` (JSON key `receiptId`) | `SaleDocument`, `TaxDocumentXml` (`saleDocumentId`), `DocumentSeries`, column `kind`, `Order.taxDocumentLock` (JSON key `saleDocumentId`) |
| Contract `shared/contracts/orders.ts` `receiptLock`; mobile `order.receiptLock` | `taxDocumentLock` |
| Routes `routes/order-receipt*.ts`, paths `orders/:orderId/receipt…`, route ids `*-order-receipt*`, loader field `receiptPath` | `routes/order-sale-documents*.ts`, `orders/:orderId/sale-documents…`, `*-order-sale-documents*`, `saleDocumentsPath` |
| E2E `tests/e2e/electronic-invoicing.spec.ts` | Unchanged name (it names the feature); its selectors and texts follow the renames. |

Not renamed: the `invoicing` feature folder, `settings/invoicing`, `FiscalProfile`, `InvoicingCountryRules`, `INVOICING_*` and `FACTPRO_*` variables, `invoicing_*` log events, the payment proof's `receipt*` names, mobile printing.

### 6.2 New types

`domain/sale-document.ts`:

```ts
/** Every document an order can get. `consumer` and `business` are tax documents; `sales_note` is internal and never goes to the tax authority. */
export type SaleDocumentKind = TaxDocumentKind | "sales_note";
export const saleDocumentKinds: readonly SaleDocumentKind[] = ["consumer", "business", "sales_note"];
export const isTaxDocumentKind = (kind: SaleDocumentKind): kind is TaxDocumentKind => kind !== "sales_note";
export type DocumentSeries = Readonly<{ kind: SaleDocumentKind; series: Series; nextNumber: DocumentNumber }>;
```
Reason: storage, numbering and the card need the common set; `TaxDocumentKind` keeps meaning a tax kind. `SaleDocumentId` is one brand for every kind because it is one primary key.

`domain/sales-note.ts`:

```ts
export type SalesNoteIssuer =
  | Readonly<{ kind: "fiscal"; name: string; taxId: TaxId; address: string }>   // name = trade name, else legal name
  | Readonly<{ kind: "company"; name: string }>;
export type SalesNoteLine = Readonly<{ description: string; quantity: number; unitPrice: Money; total: Money }>;
/** The frozen copy: what was agreed with the buyer. Later edits of the order, the profile or the company never change it. */
export type SalesNoteSnapshot = Readonly<{
  series: Series; number: DocumentNumber; issuedOn: string; issuer: SalesNoteIssuer; customerName: string | null;
  lines: readonly SalesNoteLine[]; total: Money; currency: Currency;
}>;
export type SalesNote = Readonly<{ id: SaleDocumentId; companyId: CompanyId; orderId: OrderId; series: Series; number: DocumentNumber; requestedAt: Date; snapshot: SalesNoteSnapshot }>;
export type SalesNoteRefusal = Readonly<{ code: "ORDER_HAS_SALES_NOTE" | "ORDER_HAS_TAX_DOCUMENT" | "ORDER_CANCELLED" | "NOTHING_TO_INVOICE"; message: string }>;
export type OrderDocumentKinds = Readonly<{ taxDocument: boolean; salesNote: SaleDocumentId | null }>;

/** Existing document (sales note, then tax document) → cancelled → nothing to invoice. */
export function canIssueSalesNote(order: OrderForSaleDocument, kinds: OrderDocumentKinds): Result<null, SalesNoteRefusal>
export function parseCustomerName(value: unknown): Result<string | null, Readonly<{ code: "INVALID_CUSTOMER"; message: string }>>
export function salesNoteLinesOf(lines: readonly SaleDocumentLine[]): readonly SalesNoteLine[]   // drops base, tax, unit and code
export function salesNoteDigest(lines: readonly SalesNoteLine[], total: Money, sha256Hex: (text: string) => string): string
/** The fiscal profile's trade (else legal) name, tax id and address; without a profile, the company name. */
export function salesNoteIssuerOf(profile: FiscalProfileView | null, companyName: string): SalesNoteIssuer
```

- No state machine: a sales note has no transition. Voiding, when it arrives, adds one.
- `SalesNoteIssuer` is a union instead of a nullable tax id and address (rule 3.5).
- `SalesNotePreview` (application): `{ series, issueDate, lines, total, digest }`.
- `InvoicingCountryRules` gains `salesNote: Readonly<{ defaultSeries: Series; parseSeries: (input: string) => Result<Series, InvalidSeries> }>`; Peru implements it in `countries/peru/series.ts` (4 letters or digits, not starting with B or F; default `NV01`), wired in `peru-rules.ts`.
- Row parsers validate with Zod: `tax-document-rows.ts` requires a tax kind, `sales-note-rows.ts` requires `sales_note` and parses the snapshot with `salesNoteSnapshotSchema`; a mismatch is `INVALID_STORED_DATA`.

| Layer | Types and authority |
| --- | --- |
| Domain | `SaleDocumentKind`, `DocumentSeries`, `SalesNote*`, `canIssueSalesNote`, `parseCustomerName`, digests; the tax document types renamed, unchanged in shape |
| Application | Use cases of §5, `SalesNotePreview`, the card |
| Infrastructure | `SaleDocument` rows filtered by kind; `DocumentSeries`; Peru series rules and PDF; pg-boss retirement of old names |
| Presentation | Zod schemas; texts; header, dialogs, settings cards |

## 7. Persistence

Two migrations, both generated with the Prisma CLI per `.agents/skills/database-migrations/SKILL.md` and completed with the SQL Prisma cannot express. Each is one transaction with `SET LOCAL lock_timeout = '5s'` and `statement_timeout = '30s'`: the invoicing tables hold a few hundred rows, and the only large table, `Order`, gets a column rename (catalog-only) and one `UPDATE` of the rows whose lock is not null.

### 7.1 `rename_receipts_to_sale_documents` (T1, names only)

PostgreSQL rewrites table and column references inside CHECKs, indexes, foreign keys and policies on a rename (they are stored as parse trees), but keeps their names, and it never rewrites a function body stored as text. The migration therefore renames the tables and columns, renames every object named after them, and recreates the one function whose body names a table. Sweep of the existing migrations (`20261201055624_add_electronic_invoicing`, `20261204102228_fiscal_profile_provider_setup`, `20261218151835_receipt_own_pdf_and_delivery`): one SQL function, three policies, the CHECKs, indexes and foreign keys below; no view and no trigger names the old tables or columns. Order of statements: invoicing tables first, the function, then the `Order` statements last (implementation note under T1).

1. **Tables and columns.** `ALTER TABLE "ElectronicReceipt" RENAME TO "SaleDocument"`, `RENAME COLUMN "receiptKind" TO "kind"`; `ALTER TABLE "ElectronicReceiptXml" RENAME TO "TaxDocumentXml"`, `RENAME COLUMN "receiptId" TO "saleDocumentId"`; `ALTER TABLE "ReceiptSeries" RENAME TO "DocumentSeries"`, `RENAME COLUMN "receiptKind" TO "kind"`.
2. **Indexes and key constraints** (`ALTER INDEX … RENAME` / `ALTER TABLE … RENAME CONSTRAINT`), to Prisma's default names for the new models; the final names are whatever `prisma migrate diff` expects, the list below is the intent:

   | Today | After |
   | --- | --- |
   | `ElectronicReceipt_pkey` | `SaleDocument_pkey` |
   | `ElectronicReceipt_companyId_id_key` | `SaleDocument_companyId_id_key` |
   | `ElectronicReceipt_companyId_series_number_key` | `SaleDocument_companyId_series_number_key` |
   | `ElectronicReceipt_companyId_orderId_requestedAt_idx` | `SaleDocument_companyId_orderId_requestedAt_idx` |
   | `ElectronicReceipt_live_order_key`, `ElectronicReceipt_own_order_key`, `ElectronicReceipt_due_check_idx` (partial, SQL only) | `SaleDocument_live_order_key`, `SaleDocument_own_order_key`, `SaleDocument_due_check_idx` |
   | `ElectronicReceipt_companyId_fkey`, `ElectronicReceipt_companyId_orderId_fkey` | `SaleDocument_companyId_fkey`, `SaleDocument_companyId_orderId_fkey` |
   | `ElectronicReceiptXml_pkey`, `ElectronicReceiptXml_companyId_fkey`, `ElectronicReceiptXml_companyId_receiptId_fkey` | `TaxDocumentXml_pkey`, `TaxDocumentXml_companyId_fkey`, `TaxDocumentXml_companyId_saleDocumentId_fkey` |
   | `ReceiptSeries_pkey`, `ReceiptSeries_companyId_fkey` | `DocumentSeries_pkey`, `DocumentSeries_companyId_fkey` |

3. **CHECKs** (`RENAME CONSTRAINT`; their expressions already follow the column renames): `ElectronicReceipt_receiptKind_check` → `SaleDocument_kind_check`; `ElectronicReceipt_{number,status,issuedAt,amounts,amountsCheck,taxAuthorityStatus,taxAuthorityCode,rejectionReason,providerMessage,xmlStoredAt,pdfSource}_check` and `ElectronicReceipt_currency_supported` → the same suffixes on `SaleDocument_`; `ElectronicReceiptXml_byteSize_check` → `TaxDocumentXml_byteSize_check`; `ReceiptSeries_receiptKind_check` → `DocumentSeries_kind_check`, `ReceiptSeries_{series,nextNumber}_check` → `DocumentSeries_{series,nextNumber}_check`.
4. **RLS policies** (`ALTER POLICY … ON … RENAME TO`; their expressions use only `companyId` and stay as they are, and RLS stays enabled and forced): `electronic_receipt_company_isolation` → `sale_document_company_isolation`; `electronic_receipt_xml_company_isolation` → `tax_document_xml_company_isolation`; `receipt_series_company_isolation` → `document_series_company_isolation`. Grants on the tables follow them by OID; nothing is re-granted.
5. **Function** `public.invoicing_companies_with_due_checks(check_time timestamptz)`: `CREATE OR REPLACE FUNCTION` with the same name, signature, `RETURNS SETOF uuid`, `LANGUAGE sql STABLE SECURITY DEFINER`, `SET search_path = pg_catalog, pg_temp`, and the same body reading `public."SaleDocument"` instead of `public."ElectronicReceipt"`; then the same `REVOKE ALL … FROM PUBLIC` and `GRANT EXECUTE … TO core_app` (`CREATE OR REPLACE` keeps owner and privileges; restating them keeps the migration self-describing). Its name says `invoicing`, not «receipt», so it keeps it. In T1 the body does not filter by kind (there are no sales notes yet); T2 adds nothing to it either, because a sales note's `nextCheckAt` is always `NULL` (tax-part CHECK).
6. **Order** (last): `ALTER TABLE "Order" RENAME COLUMN "receiptLock" TO "taxDocumentLock"`; rewrite the JSON key `receiptId` → `saleDocumentId` only for the orders that have a document, driven from `SaleDocument` through the `Order (companyId, id)` unique index (implementation note under T1). No function, view or trigger reads `Order.receiptLock`.

Nothing else changes: same constraint expressions, same values, no row deleted. `prisma migrate diff` must be empty after it, and since that diff sees neither functions nor policies, the integration test «the rename migration keeps…» also asserts that `pg_proc` has no function whose body mentions `ElectronicReceipt`, that `pg_policies` has the three new names, and that the check run's company listing returns a company with a due tax document.

### 7.2 `sale_document_with_sales_note` (T2)

1. `SaleDocument`: replace the kind CHECK with `"kind" IN ('consumer', 'business', 'sales_note')`; `ALTER COLUMN "status", "taxableAmount", "taxAmount", "pdfSource" DROP NOT NULL`; add `SaleDocument_tax_part_check`: `("kind" = 'sales_note') = ("status" IS NULL)`, same for `"pdfSource"`, `"taxableAmount"`, `"taxAmount"`, and when `"kind" = 'sales_note'` every other tax column is `NULL` (`issuedAt`, `unconfirmedAt`, `rejectedAt`, `amountsCheck`, `provider`, `taxAuthorityStatus`, `taxAuthorityCode`, `taxAuthorityDescription`, `rejectionReason`, `providerMessage`, `nextCheckAt`, `checkClaimedUntil`, `xmlStoredAt`, `lastSentAt`, `overdueLoggedAt`). The status and issuedAt CHECKs pass on `NULL` and stay.
2. `CREATE UNIQUE INDEX "SaleDocument_sales_note_order_key" ON "SaleDocument"("companyId", "orderId") WHERE "kind" = 'sales_note'`.
3. `DocumentSeries`: drop the foreign key to `FiscalProfile`; add `DocumentSeries_companyId_fkey` to `Company(id)`; replace the kind CHECK with the three kinds; `ALTER COLUMN "providerCreated" DROP NOT NULL, DROP DEFAULT`; add `DocumentSeries_provider_created_check`: `("kind" = 'sales_note') = ("providerCreated" IS NULL)`. Existing rows (tax kinds, `providerCreated` true or false) satisfy it; the profile save writes `false` explicitly for a new tax row.
4. No data statement, no `sales_note` row inserted (lazy, §2), nothing deleted.

Prisma: `model SaleDocument` with `kind` and nullable tax fields; `model DocumentSeries` related to `Company` (the `FiscalProfile.series` relation is removed; the profile reads its two tax rows by `companyId` and kind); `model TaxDocumentXml`. The schema comment lists the partial indexes and CHECKs that exist only in SQL.

## 8. Contracts between applications

**Mobile** (`shared/contracts/orders.ts`, T1): `receiptLock: { status } | null` → `taxDocumentLock: { status } | null`, same values; mobile's order model, API adapter, cancel line and translation key follow in the same task. A sales note never sets it. Old APKs fail to parse orders after the deploy, so the release ships with a new APK (see «Android release APK» in the repository memory).

The rest is web-only (`features/invoicing/presentation/`).

**Card** (`sale-document-card-json.ts`, loader of `orders/:orderId/sale-documents`, and the tax issue's answer), T3:

```ts
const salesNoteRowSchema = z.strictObject({ id: z.uuid(), series: z.string(), number: z.number().int() });
export const saleDocumentCardSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("unavailable") }),
  // A tax document exists: nothing more can be issued.
  z.strictObject({ kind: z.literal("tax_document"), taxDocument: taxDocumentRowSchema, salesNote: salesNoteRowSchema.nullable() }),
  // No tax document: a boleta or factura can still be issued (when the profile is complete), and a sales note when there is none.
  z.strictObject({ kind: z.literal("open"), profileComplete: z.boolean(), salesNote: salesNoteRowSchema.nullable(), blocking: blockSchema }),
]);
```
`taxDocumentRowSchema` is today's receipt row with `receiptKind` → `kind`. `none` and `no_profile` become `open` with `profileComplete`. The sales note row carries no customer, lines or amounts.

**Sales note** `orders/:orderId/sales-note` (action), T3:

```ts
export const salesNoteActionSchema = z.discriminatedUnion("intent", [
  z.strictObject({ intent: z.literal("preview") }),
  z.strictObject({ intent: z.literal("issue"), documentId: z.uuid(), customerName: z.string().max(1000), expectedDigest: z.string().min(1).max(200) }),
]);
export const salesNotePreviewSchema = z.strictObject({ series: z.string(), issueDate: z.string(),
  lines: z.array(z.strictObject({ description: z.string(), quantity: z.number().int(), unitPrice: z.number(), total: z.number() })), total: z.number(), digest: z.string() });
// issue answers { salesNote: salesNoteRowSchema }
```
`customerName` is bounded at the boundary (1,000 characters) only to refuse oversized bodies; the 200-character rule is the domain's (`parseCustomerName` → `INVALID_CUSTOMER`). The route adds `companyName` from the session; the browser never sends it.

**Download** `orders/:orderId/sale-documents/:documentId/:file` (loader): either kind's PDF, `Content-Disposition: attachment; filename="NV01-15.pdf"`, `no-store`.

**Settings** `settings/invoicing`, T2: the loader answers `{ profile, salesNoteSeries: { series, nextNumber } }`; the action body is a union by `intent`: `{ intent: "profile", issuer, series }` or `{ intent: "sales_note_series", series: string, nextNumber: string }`, which answers `{ salesNoteSeries }` or the field issues.

Error codes and statuses (`saleDocumentErrorStatus`): the renamed `ORDER_HAS_TAX_DOCUMENT` 409, `DOCUMENT_ID_CONFLICT` 409, `SALE_DOCUMENT_NOT_FOUND` 404; new `ORDER_HAS_SALES_NOTE` 409, `INVALID_CUSTOMER` 400, `INVALID_SALES_NOTE_SERIES` 400; the rest as today. A document of another company answers as if it did not exist. Every response is validated with its schema before sending.

## 9. Events and cross-feature integration

- **Renamed event and jobs (T1).** `tax_document_created { companyId, saleDocumentId }` with its strict parser, queue `send-tax-document` with the same policy; cron `check-tax-documents`, same schedule and policy.
- **Old names after the deploy.** No worker consumes `send-electronic-receipt` any more and pg-boss would keep creating `check-electronic-receipts` jobs from its stored schedule. The pg-boss adapter gains `retireQueue(name)` (unschedule, then delete the queue and its jobs), and the worker calls it at startup for `check-electronic-receipts` and `send-electronic-receipt`, idempotently. No document is lost: a `queued` row whose old job is deleted is still due, and `check-tax-documents` re-publishes every due `queued` row as `tax_document_created` within a minute (the existing recovery path); a row an old job had already claimed is `unconfirmed` and is looked up as today.

| Failure window | What happens | Effect for the user |
| --- | --- | --- |
| An old web instance issues a boleta after the migration | Its insert fails on the renamed table; the issue answers the retry message | Issues again a few seconds later |
| A job sits in `send-electronic-receipt` when the new worker starts | The queue is retired; the cron re-publishes the due row | The document stays «Enviando a SUNAT» up to a minute longer |
| An old worker is mid-send when the queue is retired | Its claim already made the row `unconfirmed`; completing the deleted job fails harmlessly | «Sin confirmar» until the lookup, as today |

- A sales note publishes nothing; the worker never reads it.
- Orders: invoicing uses `findOrderForSaleDocument` (FOR UPDATE in a transaction) and `setTaxDocumentLock`; orders never imports invoicing.
- Users: none. The sales note issuer's fallback is the company name the route reads from the session (`ReadyAccess.company.name`) and passes in the issue input; invoicing imports nothing from users.
- Save confirmation: invoicing builds the label (`saveConfirmLabelOf(lock, card)` in `tax-document-lock-label.ts`), naming the live tax document or, without one, the sales note; orders receives it as a `SaleDocumentLabel` prop (`type: "consumer" | "business" | "sales_note"`).

## 10. Mobile

| File | Change (T1, names only) |
| --- | --- |
| `apps/mobile/src/features/orders/` domain model and `infrastructure/order-api.ts` | `receiptLock` → `taxDocumentLock` |
| `presentation/order-detail-screen.tsx`, `translations.ts` | Cancel line reads `order.taxDocumentLock`; key `orderCancellation.taxDocumentIssued`, same Spanish text |
| Tests under `features/orders/` | Fixtures follow |

No local SQLite change and no sync rule changes.

## 11. Transactions and concurrency

**Numbering, every kind.** `takeNextNumber(kind, defaultSeries)` inside the issuing transaction: `INSERT INTO "DocumentSeries" ("companyId", kind, series, "nextNumber", "providerCreated") VALUES (…, default, 1, NULL) ON CONFLICT DO NOTHING` only for `sales_note` (tax rows exist from the profile save), then `UPDATE "DocumentSeries" SET "nextNumber" = "nextNumber" + 1 WHERE "companyId" = $1 AND kind = $2 RETURNING series, "nextNumber" - 1`. The row lock serializes every issue of one kind in one company; two issues get consecutive numbers.

**Issue a sales note** (company-scoped transaction, the existing issue limits):
1. Order row `FOR UPDATE`.
2. The order's document kinds (index `(companyId, orderId)`).
3. Rules and digest.
4. `takeNextNumber("sales_note", default)`.
5. `INSERT` the `SaleDocument` row (`kind = 'sales_note'`, tax columns `NULL`, `totalAmount`, `currency`, `document`, `requestedAt`).
6. Commit.

Two issues on one order serialize on the order row: the second sees the note and answers `ORDER_HAS_SALES_NOTE` before taking a number. A tax issue and a sales note on the same order serialize on the order row; the note sees the tax document and answers `ORDER_HAS_TAX_DOCUMENT`; the tax issue never looks at notes. Backstops: `SaleDocument_sales_note_order_key` and the primary key; a violation maps to `ORDER_HAS_SALES_NOTE` or `DOCUMENT_ID_CONFLICT` and rolls back the number.

**Duplicates.** Same id (an automatic replay after a lost answer, also racing its own first request) → the stored note. Another id on an order with a note → 409 `ORDER_HAS_SALES_NOTE`, and the view shows **Imprimir nota de venta**.

**Save the sales note series.** Transaction: lazy insert and `SELECT … FOR UPDATE` of the `sales_note` row; last number of the typed series among sales notes; validate; `UPDATE`. An issue in flight holds the same row, so the check and the next issue cannot interleave. The fiscal profile save locks the two tax rows only (`kind IN ('consumer', 'business')`), so it never waits on sales notes.

**Tax queries filtered by kind (T2).** Every tax repository query adds `"kind" IN ('consumer', 'business')`: the find by id, the order's tax document id, the card query, the last-number query of the profile, the checks' due and claim queries, the settle writes, the XML repository, the provider setup read and the `connected` count. Status filters already exclude notes; the explicit filter keeps a note id from ever parsing as a tax document.

**Rolling deploy.** See §2 and §9: seconds of persistence errors on old instances, documents recovered by the cron; deploy at a quiet hour.

## 12. Code organization

| File | Change | Task |
| --- | --- | --- |
| Every file of §6.1 (some 190: `apps/core/src/features/invoicing/**`, `features/orders/{domain,application,infrastructure,presentation}` lock files, `app/routes/{order-receipt*,order-detail,invoicing-settings}.ts(x)`, `app/routes.ts`, `app/locales.ts`, `src/composition/{event-handlers,scheduled-jobs}.ts`, `src/worker.ts`, `tests/e2e/electronic-invoicing.spec.ts`, `tests/capture/*`, `shared/contracts/orders.ts`, `apps/mobile/src/features/orders/**`) | Mechanical rename, `git mv` for files | T1 |
| `apps/core/prisma/schema.prisma`, migration `rename_receipts_to_sale_documents` (tables, columns, indexes, constraints, policies, the recreated `invoicing_companies_with_due_checks` function, `Order`) | §7.1 | T1 |
| `features/invoicing/infrastructure/document-series-repository.ts` (from `receipt-series-repository.ts`) | Its failure log becomes `sale_document_store_failed` with `kind` | T1 |
| `src/shared/events/infrastructure/pg-boss-provider.ts` (+ integration test), `src/worker.ts` | `retireQueue` and its startup call for the two old names | T1 |
| `scripts/ci.sh`, `.dependency-cruiser.*` | Only if they name renamed paths | T1 |
| Migration `sale_document_with_sales_note`, `schema.prisma` | §7.2 | T2 |
| `domain/sale-document.ts`, `invoicing-country-rules.ts`, `countries/peru/{series,peru-rules}.ts` | `SaleDocumentKind`, `DocumentSeries`, sales note series rules | T2 |
| `infrastructure/{sale-document-repository,tax-document-rows,tax-document-checks-repository,tax-document-xml-repository,document-series-repository,fiscal-profile-repository,provider-setup-repository,tax-document-settle.integration,sale-document-db.integration}.ts` | Tax-kind filters; `takeNextNumber(kind, default)`, `lockDocumentSeries`, `findLastNumber`, `updateDocumentSeries` | T2 |
| `application/{get,save}-sales-note-series.ts` (+ tests), `save-fiscal-profile.ts` | §5.4, §5.5, tax rows only | T2 |
| `presentation/{schemas,invoicing-settings-form,invoicing-texts}.ts(x)`, `sales-note-series-form.tsx` (new), `app/routes/invoicing-settings.tsx` | The «Nota de venta» card | T2 |
| `domain/sales-note.ts` (+ test), `application/{issue-sales-note,preview-sales-note}.ts` (+ tests), `download-sale-document-file.ts`, `read-order-sale-documents.ts` | §5.1–5.3, the card | T3 |
| `infrastructure/{sales-note-repository,sales-note-rows}.ts` (new) | Insert, find, document kinds, card rows | T3 |
| `countries/peru/sale-document-pdf/draw-sales-note-pdf.ts` (+ test), `sale-document-pdf-texts.ts` | The sales note PDF and its texts («NOTA DE VENTA», «Este documento no es un comprobante de pago.», «Público general») | T3 |
| `sale-document-composition.ts`, `composition.ts` | Wiring of the sales note use cases and `drawSalesNotePdf` | T3 |
| `presentation/{schemas,sale-document-card-json,order-sale-document-actions,sale-document-client,tax-document-lock-label,invoicing-texts}.ts(x)`, `issue-sales-note-dialog.tsx` (new) | Header combinations, dialog, info line, menu item, client, save label, texts | T3 |
| `orders/presentation/{order-view.tsx,sale-document-text.ts}` | Ask before saving when the label names a document; `sales_note` label | T3 |
| `app/routes/order-sales-note.ts` (new), `order-sale-documents*.ts`, `order-detail.tsx`, `app/routes.ts` | Sales note route (passes `companyName` from `context.get(privateUserContext).company.name`, as `app/routes/invoicing-seller.ts` reads the session); card and download | T3 |

Domain and application name no country; `NV01`, the B/F rule and the PDF texts live in `countries/peru/`, selected only by `invoicingCountryOf` and `sale-document-composition.ts`.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `tax_document_*` (every former `electronic_receipt_*`) | unchanged levels | unchanged places | unchanged fields with `receiptId` → `saleDocumentId`, `receiptKind` → `kind` |
| `event_queue_retired` | info | worker startup, once per retired name that existed | `["queue"]` |
| `sales_note_created` | info | `issue-sales-note.ts` after commit | `["companyId", "orderId", "saleDocumentId", "series", "number", "durationMs"]` |
| `sale_document_store_failed` | error | `document-series-repository.ts` (every kind, from T1) and the sales note repository, persistence failure | `["companyId", "kind", "operation", "errorCode"]` |
| `sales_note_pdf_failed` | error | `download-sale-document-file.ts` | `["companyId", "saleDocumentId", "errorCode"]` |
| `sales_note_series_saved` | info | `save-sales-note-series.ts` after commit | `["companyId", "series", "nextNumber"]` |

Business refusals return a `Result` without a log. Never logged: the customer name, lines, amounts, the issuer's data. No `tax_document_*` line is ever written for a sales note. The founder's saved log searches on `electronic_receipt_*` move to `tax_document_*`; the permanent doc lists the new names when the draft is promoted.

## 14. Tests

### T1 (rename)

The whole existing suite, renamed, is the test: core unit, integration and E2E, mobile Jest, typecheck, lint and dependency checks pass with no assertion changed except names. New:
- `test("the rename migration keeps every boleta, factura, series and XML row with its values and the order's tax document lock")`
- `test("after the rename migration the due-checks company listing reads the renamed table and no invoicing table, policy, index, constraint or function names the old tables")`
- `test("a numbering failure logs sale_document_store_failed with the kind")`
- `test("retiring the old send and check queues removes their schedule and pending jobs and is harmless when they do not exist")`
- `test("a queued tax document whose old job was retired is re-published by the check run")`
- `test("no invoicing identifier, file, table, event, job, log event or i18n key keeps the receipt name")` (a CI grep over `features/invoicing`, the orders lock files, routes, `schema.prisma` and `shared/contracts/orders.ts`, excluding the payment proof names)

### Unit (core, T2 and T3)

- `test("accepts a four-character sales note series not starting with B or F and refuses B002 and F001")` (T2)
- `test("refuses a next number at or below the last sales note issued with that series")` (T2)
- `test("reads the default series NV01 with next number 1 when the company never saved one")` (T2)
- `test("refuses a sales note when the order already has one, before checking the cancellation")`
- `test("refuses a sales note when the order already has a boleta or factura")`
- `test("refuses a sales note on a cancelled order and on an order with a zero total")`
- `test("allows a sales note on an unpaid order without delivery")`
- `test("keeps an empty customer name as public and refuses one over 200 characters")`
- `test("builds the sales note lines from the boleta lines without base or tax")`
- `test("changes the sales note digest when a line or the total changes")`
- `test("issues a sales note with the next number and the frozen issuer from the fiscal profile")`
- `test("issues a sales note with the company name as issuer when there is no fiscal profile")`
- `test("returns the stored sales note when the same id is issued again")`
- `test("answers a conflict when the document id belongs to another order or to a boleta")`
- `test("answers ORDER_CHANGED with the fresh preview when the order changed since the preview")`
- `test("draws a sales note PDF with the number, the customer, the total in words and the footer, and no tax breakdown or QR")`
- `test("draws Público general when the sales note has no customer")`
- `test("reads a card with a boleta and a sales note as the tax document with its sales note")`
- `test("reads a card with only a sales note as open with the sales note")`

### Integration (core, real database)

T2:
- `test("the database refuses a sales note row with a status or a tax amount")`
- `test("the database refuses a second sales note for the same order")`
- `test("the database refuses a sales note series with providerCreated and a tax series without it")`
- `test("a company without a fiscal profile saves its sales note series")`
- `test("saving the series to NV02 with next number 50 makes the next number NV02-50")`
- `test("two simultaneous numbers of the same kind are consecutive and different kinds do not wait on each other")`
- `test("the sales note series of another company is neither read nor written")`
- `test("a sales note row never appears in the due checks, the order's tax document lookup or the find by id")`
- `test("the fiscal profile is connected with its two tax series created and ignores the sales note series")`

T3:
- `test("two simultaneous sales notes on one order give one note and ORDER_HAS_SALES_NOTE without taking a number")`
- `test("a boleta can be issued on an order that has a sales note")`
- `test("a sales note never sets the order's tax document lock")`
- `test("issuing a sales note answers the note and its PDF downloads with the same bytes after the order and the company name change")`
- `test("the download route answers not found for a sales note of another company or another order, and for its XML")`
- `test("the card route answers open with the sales note when the order has no boleta or factura")`
- `test("the sales note route answers not found with invoicing switched off")`

### Web (component)

- `test("shows the series error next to the field and keeps the typed values")` (T2)
- `test("offers Boleta, Factura and Nota de venta on an order without documents")`
- `test("offers Nota de venta and the billing setup line when the fiscal profile is missing")`
- `test("offers Boleta, Factura and Imprimir nota de venta when the order has only a sales note")`
- `test("shows Imprimir comprobante and adds Imprimir nota de venta to Más acciones when the order has a boleta and a sales note")`
- `test("shows the tax document first and the sales note after it in the info line")`
- `test("issues a sales note, closes the dialog, downloads the PDF and announces it")`
- `test("keeps the dialog open with the customer and a refreshed detail when the order changed")`
- `test("reads the order again when the issue answer is lost and shows Imprimir nota de venta")`
- `test("asks before saving product changes on an order with a sales note and names it")`

### E2E (web, happy path, T3)

- `test("a seller issues a sales note, then a boleta for the same order, and prints both")`

### Pending manual checks

- The rename migration on a copy of production data: row counts, boletas and facturas printing and downloading XML, orders with a live tax document showing their cancel line on web and on a new APK.
- After the deploy: the pg-boss `check-electronic-receipts` schedule and the two old queues are gone, and `check-tax-documents` runs every minute.
- The sales note PDF on paper: header with and without a profile, «Público general», the footer, multi-page lines.
- The header and the dialog at phone width.

## 15. Limits and checks during implementation

- Out: voiding, editing, mobile issuing, conversion into a boleta, a documents list, several series, ticket format, sending the PDF from Yoyos (product draft, «Out of this version»).
- APKs built before T1 cannot parse orders (strict mobile schema): the release that carries T1 ships with a new APK built from `origin/main`, and the pull request's deploy notes tell every tester to install it right when the deploy happens; until they do, orders on their phones do not load.
- T1's reviewer reads the diff with rename detection (`git diff -M`, word diff); its pull request says so.
- The startup retirement of the old queue names stays until a later change removes it; it is idempotent and costs two calls per start.
- Verify that pg-boss's delete-queue in the installed version removes the queue's jobs and that unschedule of a missing schedule is not an error.
- Verify the Prisma default names of every renamed index and constraint with `prisma migrate diff`.
- `docs/electronic-invoicing.md`, `docs/orders.md`, `docs/order-view.md` and `docs/event-bus.md` name the old identifiers; they are updated when this draft is promoted on merge, not by the tasks.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1: T1 (rename, names only)
Wave 2: T2 (after T1)
Wave 3: T3 (after T2)
```

3 tasks, and why not fewer: T1 is a mechanical rename across some 190 files that must reach review alone, without any behavior in it, so the review checks only that names changed; T2 (schema for sales notes, one series table, tax-kind filters, settings card, some 1,000 lines) and T3 (issue flow, PDF, header, some 1,500 lines) together exceed one task. They cannot run in parallel: T2 and T3 edit the files T1 renames, and T3 writes the rows and series T2 makes possible. T1 is not split further: its parts (core, contract, mobile, database, jobs) must change together for the branch to compile and pass, and splitting the same files would only create conflicts.

### T1. Rename receipts to sale documents everywhere

**Scope:** the rename map of §6.1, nothing else: identifiers, files (`git mv`), Prisma models and the migration of §7.1, the order's lock column and JSON key, the mobile contract and mobile code, the event, queue, cron and log event names, error codes, i18n keys (values unchanged), route files, paths and ids; `retireQueue` in the pg-boss adapter and its startup call; the CI grep test.
**Out of scope:** any behavior change, the `sales_note` kind, nullable tax columns, the series foreign key, new texts. The payment proof's `receipt*` names and mobile printing.
**Acceptance criteria:**
1. After the migration on a database with B001-124 «Emitida» with XML, F001-37 «Rechazada», both tax series and an order whose lock is `{ receiptId, status: "in_doubt" }`: the documents print, the XML downloads, the order reads `taxDocumentLock: { saleDocumentId, status: "in_doubt" }`, and the series keep their next numbers.
1b. After the migration, with B001-124 «Sin confirmar» and due, the `check-tax-documents` run lists its company through `invoicing_companies_with_due_checks` and looks it up; no name of the invoicing objects (the tables `SaleDocument`, `TaxDocumentXml` and `DocumentSeries`, their policies, indexes and constraints, and the function `invoicing_companies_with_due_checks` and its body) mentions `ElectronicReceipt`, `ReceiptSeries` or `receipt`. The check is scoped to those objects so that a future payment-proof object named after receipts does not break it.
2. Issuing a boleta publishes `tax_document_created` and the `send-tax-document` job sends it; logs read `tax_document_created` and `tax_document_issued`.
3. With a job left in `send-electronic-receipt` and the schedule `check-electronic-receipts` present, a worker start removes both and the queued document is sent through `send-tax-document` after the next `check-tax-documents` run.
4. The mobile cancel line of an order with a live boleta reads the same Spanish text from `taxDocumentLock`.
5. Every existing test passes with only names changed; the CI grep finds no invoicing «receipt» name.
**Tests:** the T1 tests of §14 and the whole existing suite.
**Files:** the T1 rows of §12; pattern: the existing files themselves; `migrations/20261218151835_receipt_own_pdf_and_delivery/migration.sql` for the migration style.
**Review:** own — a migration that renames tables and a column holding production fiscal documents and order locks, the web–mobile contract, and the event and job names of the delivery.
**Depends on:** nothing.
**Implementation notes:**
- The `Order` rename holds an `ACCESS EXCLUSIVE` lock on `Order` until commit, so the JSON key `UPDATE` must not scan the whole table: drive it from the documents, `UPDATE "Order" o SET … FROM (SELECT DISTINCT "companyId", "orderId" FROM "SaleDocument") d WHERE o."companyId" = d."companyId" AND o.id = d."orderId" AND o."taxDocumentLock" IS NOT NULL`, which uses the `(companyId, id)` unique index of `Order`. Put the `Order` statements last in the migration so the lock on `Order` is held for the shortest time.

### T2. Store sales notes and number every document from one series table

**Scope:** the migration of §7.2 and the Prisma model; `SaleDocumentKind`, `DocumentSeries`, `isTaxDocumentKind`; the tax-kind filter in every tax query (§11); `takeNextNumber(kind, default)` with the lazy sales note row; the fiscal profile on the tax rows only; the Peru sales note series rules and default; `getSalesNoteSeries`, `saveSalesNoteSeries`; the `settings/invoicing` loader and intents; the «Nota de venta» card with its own **Guardar**, field errors, saved, failed and in-doubt states and the discard guard.
**Out of scope:** issuing, previewing or printing a sales note; the order view; the card contract.
**Acceptance criteria:**
1. After the migration, existing boletas, facturas and both tax series behave exactly as after T1.
2. A `sales_note` row with a status, a second one for an order, a `sales_note` series with `providerCreated`, or a tax series without it, is refused by the database.
3. A company that never saved a series sees «NV01» and 1; saving «NV02» and 50 stores the row; «B002» answers a `format` issue; with NV02-50 used, 10 answers `not_above_last` with `lastUsed` 50.
4. A company without a fiscal profile saves its sales note series; the profile stays absent.
5. Another company's series is never read or written.
6. A sales note row inserted by the test is ignored by the due checks, the order's tax document lookup and the find by id; the profile's `connected` ignores the sales note series.
**Tests:** the T2 tests of §14; the existing invoicing suites stay green.
**Files:** the T2 rows of §12; pattern: `application/save-fiscal-profile.ts`, `infrastructure/document-series-repository.ts`, the T1 migration.
**Review:** own — schema change on tables holding production fiscal documents and series, the numbering lock for every kind, and company isolation of the series.
**Depends on:** T1.
**Implementation notes:**
- `findLastNumber(kind, series)` and the profile's last-number query read one row with `WHERE "companyId" = … AND series = … AND kind … ORDER BY number DESC LIMIT 1`, served by the unique `(companyId, series, number)` index (kind is a residual filter); never `max()` over a kind-only filter or a `findMany`.
- The profile save locks its two tax rows with one `SELECT … WHERE "companyId" = … AND kind IN ('consumer', 'business') ORDER BY kind FOR UPDATE` (primary key `(companyId, kind)`, fixed order against deadlocks), and the profile read gets the two tax rows in that same single query instead of one query per kind now that the `FiscalProfile.series` relation is gone.
- The sales note series lock in `saveSalesNoteSeries` is held only for the lazy insert, the last-number read and the update; parse and validate the form before opening the transaction, as §5.4 says, so an issue never waits on validation work.

### T3. Issue, print and show the nota de venta from the order

**Scope:** `domain/sales-note.ts`; `issueSalesNote`, `previewSalesNote`, the sales note branch of `downloadSaleDocumentFile`; the sales note repository; the issuer (`salesNoteIssuerOf` from the fiscal profile or the session's company name); `draw-sales-note-pdf.ts`; the new card contract and `readOrderSaleDocuments`/`readSaleDocumentCard`; the sales note route; the header combinations, **Más acciones** item, info line, «¿Emitir de todos modos?» line, the «Emitir nota de venta» dialog with its failure table, the in-doubt re-read, the PDF download, and the save confirmation naming the sales note; texts; the E2E.
**Out of scope:** the series settings (T2); any change to the tax delivery, checks or mobile.
**Acceptance criteria:** the product draft's criteria 1–7, 9, 10 and 12, in particular:
1. «Pedido #1042» (S/ 89.00), company without fiscal profile: **Nota de venta** is enabled; issuing with «Carla Ríos» downloads «NV01-1» with the business name, the lines, «Total S/ 89.00», «Son: ochenta y nueve con 00/100 soles» and the footer, without IGV, QR or hash.
2. The same order then gets B001-124; the info line reads «Boleta B001-124 · enviando a SUNAT · Nota de venta NV01-1»; **Imprimir comprobante** prints the boleta and **Más acciones** → **Imprimir nota de venta** prints the note unchanged.
3. An order with F001-37 never offers **Nota de venta**; an order with only NV01-2 offers **Boleta**, **Factura** and **Imprimir nota de venta**.
4. Two simultaneous issues on «Pedido #1045»: one gets NV01-3, the other closes with «Este pedido ya tiene una nota de venta.», and the next order gets NV01-4.
5. A repeat with the same dialog attempt after a lost answer returns NV01-7, never NV01-8.
6. After changing the order's products (the save asks «Este pedido ya tiene la nota de venta NV01-6») and renaming the business, NV01-6 prints the same bytes.
**Tests:** the T3 tests of §14 and the E2E.
**Files:** the T3 rows of §12; pattern: `application/issue-tax-document.ts`, `application/download-sale-document-file.ts`, `countries/peru/sale-document-pdf/draw-tax-document-pdf.ts`, `presentation/issue-tax-document-dialog.tsx`, `app/routes/order-sale-documents.ts`.
**Review:** own — numbering under the order and series locks, idempotent replay of the issue, and the order view's document rules.
**Depends on:** T2.
**Implementation notes:**
- The card reads the order's latest tax document and its sales note in one query on the `(companyId, orderId, requestedAt DESC)` index (for example `DISTINCT ON ("kind" = 'sales_note') … ORDER BY "kind" = 'sales_note', "requestedAt" DESC`), selecting the card columns and `document->'buyer'` for the tax row only; the sales note row selects `id`, `series`, `number` and never `document`.
- `findOrderDocumentKinds` selects only `id` and `kind` on the same index; it runs under the order lock, so it reads no JSON.
- The issue's replay check reads the row once by id (`id`, `orderId`, `kind`, and the snapshot only when it is a sales note of that order) instead of `findSaleDocumentRef` followed by `findSalesNote`.
- `downloadSaleDocumentFile` reads the document by id once and branches on its kind; it does not look the kind up first and then read the row again, and only the sales note branch selects `document`.
- The issue transaction does only the order lock, the kinds read, the digest, the number and the insert; the fiscal profile read and the customer name parse stay outside it (§5.1), and nothing is logged or drawn before commit.

### Final verification

The manual checks of §14 (production copy, pg-boss after the deploy, the `check-tax-documents` run listing companies after the rename, paper PDF, phone width, new APK) with their results in the pull request description. The deploy notes of the pull request say: deploy at a quiet hour, and every tester installs the new APK at deploy time.

## 17. Questions decided by the review gate

The founder confirms these in the final pull request.

1. **The `receiptLock` → `taxDocumentLock` rename of the mobile contract forces a new APK: is that acceptable, or should the old wire name be kept?** Answer: acceptable, keep the rename (§2 «Mobile contract», §8). Decided by the design review gate (reviewer), round 1, 2026-12-18, on the coordinator's question. Reason: the founder already decided the full rename, contract included, and contracts change in place; the APK goes only to testers, built from `origin/main`; the release step is in the draft, with the condition that the pull request's deploy notes tell every tester to install the new APK at deploy time, because the strict mobile order schema stops every order from loading on an old APK. Discarded: keeping `receiptLock` as the wire name with an internal mapping, which avoids the forced update but leaves the one «receipt» name in the invoicing vocabulary against a closed decision, for no user benefit.

Founder decisions already applied in this draft (not reopened): one `SaleDocument` table with kinds `consumer`, `business` and `sales_note`; the full rename of the invoicing vocabulary to sale document, tax document and sales note; one `DocumentSeries` table for every kind with its foreign key to `Company`.

Deferred with real risk (a Todoist task only if the founder asks):
- **Removing the startup retirement of the old queue names** (§9, §15): harmless while it stays; forgetting it leaves two idempotent calls per worker start.
- **Voiding a nota de venta** (product draft, «Out of this version»): until it exists a mistaken nota de venta stays on the order with its number.

