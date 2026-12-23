# In-store sale with cash register: technical design

**Status:** design closed, pending implementation; the review gate approved it in round 1 and answered its question (section 17), which the founder confirms in the pull request. Based on [venta-en-tienda-pos-con-caja-abrir-caja.md](venta-en-tienda-pos-con-caja-abrir-caja.md). Base: `3c5293e3`. The last wave also needs the branch `funcionalidades-activables-por-negocio-y` merged to `main`; its contracts are taken from its technical draft at `a606640c` and are called "the roles design" here.

Paths without a prefix are relative to `apps/core/`.

## 1. Technical goal

A person signed in on the web charges a sale at the counter. One transaction records a normal order, its payments, its stock movements and its place in the open shift of the register, or records nothing. The voucher is issued after that commit with the current invoicing use cases, and an 80 mm PDF is printed. Closing the shift compares the counted cash with the expected cash and freezes the summary.

```text
Company 1─* CashRegister 1─* RegisterShift 1─* RegisterExpense
                                  1
                                  │ registerShiftId (nullable)
                                  *
                                Order ─* Payment ── CompanyPaymentMethod (kind adds card)
                                  │
                                  *
                             SaleDocument (unchanged)

in-store-sales ──> cash-register ──> orders
       └────────> orders, invoicing, companies, users, products
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Entity | An in-store sale is an `Order` with `registerShiftId` and `cashierId`. There is no sale table |
| Origin | Derived, like the current ones: `orderSource` answers `in_store` when the order has a shift. No origin column |
| Who sold, who charged | `Order.sellerId` keeps who sold; the new `Order.cashierId` keeps who charged |
| Creation | `createCompleteOrder` with `deliverImmediately`, extended with an optional `inStore` block. It is not copied |
| New features | `cash-register` (register, shift, expenses, summary) and `in-store-sales` (charge, search, scan, ticket). `orders` imports neither |
| Register | One `CashRegister` row per company, created on the first opening. Branches add rows; the shift already points at a register |
| Open shift's summary | Computed on each read from the shift's orders, payments and expenses. No counter is stored, so payment and void code does not change |
| Closed shift's summary | One JSON snapshot in the shift row, names included. Nothing recomputes it |
| Sale against closing | A row lock on the shift: sales share it, closing takes it alone |
| Voucher | Checked before the charge transaction and issued after it by the browser, through the routes the order view uses today, with a `documentId` created with the sale (section 17) |
| Lost answer | The order id is created in the browser before the first attempt. Verification reads the sale by that id. No idempotency table |
| Card | `card` is a fourth payment kind with the same shape as cash: a name only, never visible to buyers |
| Installed mobile apps | Nothing changes in `apps/mobile`. Core sends `manual` for the new origin and `digital_wallet` for cards, and leaves cards out of the method list unless the web asks for them |
| Ticket | Drawn per request with `pdfkit`, never stored. It reuses the content object of the A4 with an 80 mm drawer |
| Printing | A hidden iframe and `print()`, as dispatch labels do. On touch devices the PDF opens from the **Imprimir ticket** tap |
| Scan detection | By key speed and Enter; no reader configuration. Initial values, adjustable |
| Search | A new variant query for this screen. The search of «Nueva venta» and of the app does not change |
| Contracts | The routes of both features are used only by the web, so their schemas live in each feature's `presentation/`, not in `shared/contracts` |
| Feature and permissions | Those of the roles design. No permission is added: selling and the register use `orders.sell`; voiding an expense and earlier shifts use `payments.void` |
| Reachability | Until the last wave the route modules exist but are not in `app/routes.ts`, so no URL answers |
| Limits | 20 search results, 20 shifts per page, expense motive of 100 characters |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| `createOrder`, `createCompleteOrder` | `src/features/orders/application/` | Create, pay, deduct and deliver in one transaction. The seller is `context.userId`. Compares no total. Modified |
| `createConfiguredOrder` | `src/features/orders/composition.ts` | Wires the above in `producerTransaction` (lock 2000 ms, statement 3000 ms), which joins an active transaction. Reused |
| `stockRefusalOf` | `orders/application/describe-order-stock-due.ts` | Names only the first short variant. Reused |
| `orderSource`, `sourcePredicates` | `orders/domain/order-state-machine.ts`, `orders/infrastructure/order-repository.ts` | Three derived origins. Modified |
| `recordPayment`, `voidPayment` | `orders/application/` | Lock the order row. Unchanged |
| `findForPayments` | `companies/infrastructure/payment-method-repository.ts` | Returns deleted methods too, for sales saved offline. A deleted method must be refused apart here |
| `PaymentKind`, `PaymentMethodSnapshot` | `orders/domain/{payment,payment-method-snapshot}.ts`, `orders/infrastructure/payment-row.ts` | Closed to three kinds. Modified |
| `CompanyPaymentMethod` checks | migration `20261213154031_add_company_payment_methods` | `kind` limited to three values. Modified |
| `Payment.method` | migrations `20261001004253`, `20261005064010` | No check limits its value today. No migration needed |
| `toOrderAggregateJson`, `legacyPaymentKind` | `orders/presentation/order-json.ts` | Used by web and mobile; cash already goes out as `digital_wallet`. Extended |
| `GET /api/company/payment-methods` | `companies/presentation/payment-method-routes.ts` | Shared by web and installed apps, which parse it strictly. Extended by query parameter |
| `searchSaleCatalog`, `findSellableVariants` | `products/infrastructure/order-stock.ts` | Search by product name only. Both cap availability at 99. `findSellableVariantStock`, in the same file, reads the real figure and is reused |
| SKU | expression index on `lower(btrim(sku))` per company | At most one variant per code |
| `previewSaleDocument`, `issueSaleDocument`, `previewSalesNote`, `issueSalesNote` | `invoicing/application/` | Idempotent by document id. Reused unchanged |
| `webSaleDocumentApi`, `webSalesNoteApi` | `invoicing/presentation/sale-document-client.ts` | Browser clients of those routes. Reused |
| `SaleDocumentPdfContent`, `drawPdfContent` | `invoicing/infrastructure/countries/peru/sale-document-pdf/` | Content apart from the A4 drawing. The type moves to application |
| Label print dialog | `dispatch-labels/presentation/dispatch-label-print-dialog.tsx` | iframe on desktop, new tab on touch. Pattern |
| Stock movement origin | `products/application/list-stock-movements.ts`, `products/presentation/stock-api-routes.ts` | Open string in the contract; the installed app shows a plain «Venta» for a value it does not know. Modified |
| `findUserNames` | `src/features/users/composition.ts` | Names by id. Reused |
| Register tables, 80 mm drawing | — | Do not exist |

## 4. Gaps this design closes

1. No register, shift or expense, nor a place for a sale in one (5.1 to 5.6, 7).
2. An order cannot say that someone other than its creator sold it (5.7).
3. Creating an order never compares the total the customer heard (5.7).
4. A short sale names one variant, without its availability (5.7).
5. `card` does not exist, and an installed app would reject the whole list if it received one (6, 8).
6. Nothing finds a variant by its code (5.8).
7. Buyer data and the provider connection are checked only once an order exists (5.9).
8. There is no narrow document, nor any document for a sale without voucher (5.10).

## 5. Use cases

`access` is `{ companyId, userId }` unless noted. Every dependency returns a `Result`. All of them can also fail with `PERSISTENCE_UNAVAILABLE` and `INVALID_STORED_DATA`, which are not repeated.

### 5.1 `openRegister` (`cash-register`)

- **Input:** `{ shiftId, openingAmount }`. **Output:** the open shift.
- **Errors:** `INVALID_AMOUNT`; `SHIFT_ALREADY_OPEN` with `{ openedByName, openedAt, openingAmount }`.
- **Flow:** (1) parse the amount, 0 or more; (2) insert the main register if missing; (3) insert the shift; on conflict with the open-shift index, read the open one; (4) same `shiftId`: return it as the result; another id: `SHIFT_ALREADY_OPEN`.

### 5.2 `readRegister` (`cash-register`)

- **Output:** `{ status: "closed" } | { status: "open", shift, summary }`.
- **Flow:** in one read snapshot, read the open shift, its sales (5.6) and its expenses, and build the summary with the domain function `summarizeShift`.

### 5.3 `recordExpense` and `voidExpense` (`cash-register`)

- **Input:** `{ expenseId, shiftId, amount, motive }` and `{ expenseId }`.
- **Errors:** `INVALID_EXPENSE`, `SHIFT_CLOSED`, `EXPENSE_NOT_FOUND`, `EXPENSE_ID_CONFLICT`.
- **Flow of recording:** lock the shift for share and require it open; insert with `ON CONFLICT (id) DO NOTHING`; the same id with the same data returns the stored expense.
- **Flow of voiding:** lock the expense's shift for share and require it open; update only while not voided. An expense already voided is a success that returns it as it is.
- A retry that finds its expense stored succeeds even if the shift closed meanwhile.

### 5.4 `closeRegister` (`cash-register`)

- **Input:** `{ shiftId, countedAmount, expectedCash }`, where `expectedCash` is the figure on screen and may be negative. **Output:** the closed shift with its summary.
- **Errors:** `INVALID_AMOUNT`, `SHIFT_NOT_FOUND`, `EXPECTED_CASH_CHANGED` with `{ expectedCash }`, `SHIFT_ALREADY_CLOSED` with `{ closedByName }`.
- **Flow:** (1) lock the shift alone; (2) if it is closed: the same person with the same counted amount gets the stored result, anyone else `SHIFT_ALREADY_CLOSED`; (3) read sales and expenses and build the summary; (4) if its expected cash differs from the input, refuse; (5) read the names, store the snapshot, counted amount, expected cash, difference, closer and time.

### 5.5 `listShifts` and `readShift` (`cash-register`)

- `listShifts({ page })`: closed shifts, newest first, 20 per page, with the total.
- `readShift({ shiftId })`, with `access` plus `mayReviewShifts`: without it, only a shift that person closed and after which no other was opened. Anything else is `SHIFT_NOT_FOUND`. It serves the final summary after a closing whose answer was lost.

### 5.6 `readShiftSales` (`orders`, public capability)

- **Input:** `{ shiftId }`. **Output:** one row per order, method and seller with the confirmed amount: `{ orderId, sellerId, method: { id, name, kind }, amount }`.
- One SQL statement, so `closeRegister` sees a single snapshot. `cash-register` composes it; `orders` does not know what a shift contains.

### 5.7 `chargeInStoreSale` (`in-store-sales`)

```ts
export type ChargeInStoreSaleInput = Readonly<{
  orderId: OrderId;
  shiftId: RegisterShiftId;
  sellerId: UserId;
  customer?: OrderCustomerInput;
  items: CreateOrderInput["items"];
  expectedTotal: Money;
  payments: readonly [InStorePayment, ...InStorePayment[]];
  voucher: VoucherChoice;
}>;
type InStorePayment = Readonly<{ paymentId: PaymentId; paymentMethodId: PaymentMethodId; amount: Money }>;
export type VoucherChoice =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "sales_note" }>
  | Readonly<{ kind: "consumer" | "business"; buyer: unknown }>; // parsed by the country rules

export type ChargeInStoreSaleError =
  | Readonly<{ code: "INVALID_SALE" | "PAYMENTS_DO_NOT_MATCH" | "REGISTER_CLOSED" | "SELLER_NOT_ACTIVE" | "ORDER_ALREADY_EXISTS"; message: string }>
  | Readonly<{ code: "TOTAL_CHANGED"; message: string; total: Money; lines: readonly PricedLine[] }>
  | Readonly<{ code: "INSUFFICIENT_STOCK"; message: string; lines: readonly Readonly<{ variantId: VariantId; available: number }>[] }>
  | Readonly<{ code: "VARIANT_NOT_FOUND"; message: string; variantId: VariantId }>
  | Readonly<{ code: "PAYMENT_METHOD_NOT_FOUND"; message: string; paymentMethodId: PaymentMethodId }>
  | VoucherRefusal; // 5.9
```

- **Output:** `{ orderId, number, total }`.
- **Dependencies:** `transaction`, `lockOpenShift` (cash-register), `findActivePerson` (users), `listCurrentPaymentMethods` (companies), `checkVoucher` (invoicing), `createOrder` (`createConfiguredOrder`), `findSellableVariantStock` (products).
- **Flow:**
  1. The amounts of the payments add up to `expectedTotal`.
  2. Every method is in the company's current list. This refuses deleted ones, which `findForPayments` accepts.
  3. `checkVoucher` with `expectedTotal`.
  4. Open the transaction. Lock the shift for share and require it open.
  5. The seller is an active person of the company.
  6. `createOrder` with `deliverImmediately: true` and `inStore: { shiftId, sellerId, expectedTotal }`.
  7. Commit, or roll everything back with the first error.
  8. After an `INSUFFICIENT_STOCK`, read the real stock of the sale's variants and answer every line that asks for more than there is.
- **Changes in `orders`:** `CreateOrderInput` gains `inStore`. With it, `sellerId` comes from the block and `cashierId` from `context.userId`; without it nothing changes. `createCompleteOrder` compares the created order's total with `inStore.expectedTotal` before recording payments and answers `TOTAL_CHANGED` with the resolved prices. The check runs inside the transaction, so the prices compared are the ones recorded.

`readInStoreSale({ orderId })` answers `{ orderId, number, total }` or `null`, only for orders with a shift. Verification uses it, and so does the browser after `ORDER_ALREADY_EXISTS`. The number and total the screen keeps are always the ones read, never those of the attempt.

### 5.8 `searchSaleVariants` and `findVariantByCode` (`products`)

- `searchSaleVariants({ text })`: active variants whose product name or SKU contains the text, hidden products included; 21 rows are read to know whether there are more than 20.
- `findVariantByCode({ code })`: `{ status: "sellable", variant } | { status: "deactivated", name } | null`. It compares `lower(btrim(sku))` with the same expression of the code. It never matches partially.
- Both return the shape of `SaleVariant` with its SKU, volume prices and stock of the Principal warehouse. The screen calculates its total with `shared/volume-prices.ts`.

### 5.9 `voucherOptions` and `checkVoucher` (`invoicing`, public capabilities)

- `voucherOptions(access)`: `"unavailable" | "sales_note_only" | "all"`, from the country switch and the fiscal profile. It does not look at the provider connection, because the product offers the four choices without it.
- `checkVoucher({ choice, total }, access)`: `VoucherRefusal` is `INVOICING_UNAVAILABLE`, `PROFILE_INCOMPLETE`, `TOKEN_REFUSED` or `INVALID_BUYER` with its field issues. `none` always passes; `sales_note` needs only the country; the tax kinds run `rules.parseTaxBuyer(kind, total, buyer)` and require `profile.connected`. They are the same checks `issueSaleDocument` makes before numbering, moved to one shared function so they cannot drift apart.

### 5.10 `drawOrderTicket` (`in-store-sales`)

- **Input:** `{ orderId }`. **Output:** PDF bytes and file name. **Errors:** `ORDER_NOT_FOUND` (also when it is not an in-store sale), `INVOICING_UNAVAILABLE`, `TICKET_FAILED`.
- **Flow:** (1) read the order, its confirmed payments and the seller's name; (2) ask invoicing for `readPrintableDocument(orderId)`: the boleta or factura unless it was rejected, otherwise the nota de venta, otherwise `null`; (3) without a document, build the plain content; (4) draw.
- If the order has a document and invoicing is switched off, it answers `INVOICING_UNAVAILABLE`. It never prints the plain ticket for an order that has a voucher.

## 6. Domain and typing

| Type | Definition | Why an existing one does not serve |
| --- | --- | --- |
| `RegisterShiftId`, `ExpenseId`, `CashRegisterId` | Branded UUIDs with parser | An order id must not pass for a shift id |
| `RegisterShift` | Union of `open` and `closed`; only `closed` has counted amount, expected cash, difference, closer and summary | Two states with different data |
| `ShiftSummary` | See below | Built the same way for an open shift and for the snapshot |
| `Expense` | `{ id, amount, motive, recordedBy, recordedAt, voided: { by, at } \| null }` | No expense exists |
| `SignedMoney` | Amount that may be negative, with currency | `Money` parsers of the feature refuse negatives; expected cash and the difference may be below zero |
| `InStoreOrigin` | `{ shiftId, cashierId }`, in `OrderAggregate.inStore`, `null` for the rest | Both exist or neither does |
| `PaymentKind` | Adds `"card"` | — |
| `PaymentMethodSnapshot` | Adds `{ kind: "card" }`, with no more data, like cash | — |

```ts
export type ShiftSummary = Readonly<{
  salesCount: number;
  soldAmount: Money;
  byMethod: readonly Readonly<{ paymentMethodId: PaymentMethodId | null; name: string | null; kind: PaymentKind; amount: Money }>[];
  cash: Readonly<{ opening: Money; received: Money; expenses: Money; expected: SignedMoney }>;
  expenses: readonly ExpenseWithNames[];
  bySeller: readonly Readonly<{ userId: UserId; name: string; salesCount: number; amount: Money }>[];
}>;
```

- `summarizeShift(opening, sales, expenses, names)` is pure and is the only place that adds. A sale without confirmed payments is not counted. Voided expenses are listed and not added.
- Methods are grouped by id and take the newest copied name. A payment without a listed method, which an installed app can record when its list is empty, has `null` id and name and is labelled by its kind.
- `kindAgreesWithMethod` treats `card` like `cash`: it always requires a listed method.
- `orderSource` checks `inStore` first. Every `switch` over the origin or the kind stays exhaustive, so the compiler lists what is missing in them. It does not flag the comparisons of the next table.
- `isBuyerFacingKind(kind)`, in `shared/payment-methods.ts`, is true for wallets and transfers and replaces the comparisons with `"cash"` that mean "buyers never see it". It exists because a third kind would otherwise be added by hand in each of them.
- Money is added with `shared/money.ts`; amounts and currency come from the company. No type names a country or a provider.

**Readers of the kind that the compiler does not flag** (`…` is `src/features`):

| Place | With `card` | Task |
| --- | --- | --- |
| `…/companies/infrastructure/payment-method-repository.ts`, `setVisibility` SQL (`kind <> 'cash'`) | Becomes `kind IN ('digital_wallet', 'bank_transfer')`. Otherwise making a card visible fails on the database check as an unexpected error | T1 |
| Same file, stored `visibleToBuyers` | False | T1 |
| `…/companies/application/manage-payment-methods.ts`, refusal after `setVisibility` | `INVALID_PAYMENT_METHOD`, not "not found" | T1 |
| `…/companies/domain/payment-method.ts`: `storedRow` enum, cash shape check, methods offered to buyers | Accepted, same shape as cash, never offered | T1 |
| `…/companies/composition.ts`, log of the creation | `visibleToBuyers: false` | T1 |
| `…/orders/domain/payment.ts`: `paymentKind` enum and the rule that requires a listed method | Accepted; requires it | T1 |
| `…/orders/infrastructure/payment-row.ts`, stored kind | Accepted | T1 |
| `…/orders/infrastructure/order-repository.ts` (`paymentMethodNameRowSchema`) and `sales-summary-repository.ts` (`methodRow`), Zod enums | Accepted. Otherwise the order or the summary fails to read | T1 |
| `…/orders/presentation/order-json.ts`: `legacyPaymentKind` and the wallet provider next to it | `digital_wallet` without provider | T1 |
| `src/composition/sales-summary-labels.ts`, last `return` | «Tarjeta», not an unspecified wallet | T1 |
| `shared/payment-methods.ts`, `presetPaymentMethod` for an approval | Never preset | T1 |
| `…/companies/presentation/payment-method-form.ts`: initial name and notice of no visible method | «Tarjeta»; does not count as visible | T5 |
| `…/companies/presentation/payment-method-dialog.tsx`: list of kinds and buyer fields | Offered with the feature on; no buyer fields | T5 |
| `…/companies/presentation/payment-method-row.tsx`: «Oculto» and the switch | «Solo para registrar pagos» | T5 |
| `…/companies/presentation/payment-methods-screen.tsx`: visibility change and text of the deletion | No switch; the text of cash | T5 |

Before closing T1 and T5, a search for `"cash"` and `'cash'` in `src`, `app` and `shared` confirms that none is left out.

### Web state

The charge is a reducer without React, tested as a unit:

```ts
type ChargeState =
  | { step: "selling" }
  | { step: "charging"; attempt: Attempt }
  | { step: "verifying"; attempt: Attempt }
  | { step: "unverified"; attempt: Attempt }                       // Verificar de nuevo
  | { step: "issuing"; sale: ChargedSale; attempt: Attempt }
  | { step: "charged"; sale: ChargedSale; voucher: "none" | "issued" | "failed" | "unknown"; change: Money | null };
```

`Attempt` holds `orderId`, `paymentIds` and `documentId`. It is created when **Cobrar** opens for the first time and is renewed only after a recorded sale or a discarded one. The amount received and the change live only in this state.

**Scan detection** (`in-store-sales/presentation/scan-detector.ts`, a pure state machine over `{ key, time }`):

- A burst is 3 or more characters less than 50 ms apart, ended by Enter less than 100 ms after the last one. Initial values, adjustable.
- The listener is on `document`, in the capture phase. At the first key it keeps the focused field's value and selection; when the burst is confirmed it cancels the Enter and restores them through the native setter, so React sees the previous value.
- With any dialog open, a burst restores the field the same way and shows the notice of the product document.
- Enter typed by hand in the search field, without a highlighted result, also looks the text up as a code. It covers slow readers and codes shorter than 3 characters.
- In **Cobrar**, Enter never submits.
- Confirmed codes enter a queue that is resolved one at a time, in order. **Cobrar** opens when it is empty.

## 7. Persistence

Generated with the Prisma CLI following [the migrations skill](../../.agents/skills/database-migrations/SKILL.md). No existing row changes and nothing is deleted.

**Migration `add_cash_register_and_in_store_sales`**

| Table | Columns | Constraints |
| --- | --- | --- |
| `CashRegister` | `id`, `companyId`, `isMain`, `createdAt` | Unique `(companyId, id)`; unique `(companyId) WHERE "isMain"` |
| `RegisterShift` | `id`, `companyId`, `registerId`, `currency`, `openingAmount`, `openedAt`, `openedByUserId`, `closedAt`, `closedByUserId`, `countedAmount`, `expectedCash`, `difference`, `summary JSONB` | Unique `(companyId, id)`; unique `(companyId, registerId) WHERE "closedAt" IS NULL`; index `(companyId, closedAt DESC, id)`; `CHECK` opening and counted ≥ 0; `CHECK` the six closing columns are all null or all set; `CHECK difference = countedAmount - expectedCash` |
| `RegisterExpense` | `id`, `companyId`, `shiftId`, `amount`, `motive VARCHAR(200)`, `recordedAt`, `recordedByUserId`, `voidedAt`, `voidedByUserId` | Index `(companyId, shiftId, recordedAt)`; `CHECK amount > 0`; `CHECK` both void columns or neither |
| `Order` | Adds `registerShiftId UUID` and `cashierId TEXT`, both nullable | `CHECK` both or neither; `CHECK` with a shift, `sellerId` is set, `fromCatalog` is false and `chatId` is null |
| `CompanyPaymentMethod` | — | `kind_valid` and `cash_shape_valid` replaced by versions that accept `card` with the shape of cash |

- Amounts are `DECIMAL(15, 2)` and times `TIMESTAMPTZ(3)`, like the current ones.
- The three new tables have `companyId` with the tenant default and RLS enabled and forced. Every reference between tenant rows, and to `user`, is a composite foreign key with `companyId`, `ON DELETE RESTRICT`.
- The constraints added to `Order` are created `NOT VALID` and validated in a second statement, with `lock_timeout`.

**Migration `add_order_register_shift_index`**: `CREATE INDEX CONCURRENTLY "Order_companyId_registerShiftId_idx" ON "Order" ("companyId", "registerShiftId") WHERE "registerShiftId" IS NOT NULL`, alone in its file.

`summary` is parsed on read with a strict Zod schema that has `version: 1`. A row that does not match is `INVALID_STORED_DATA`.

## 8. Contracts between applications

`shared/contracts/orders.ts`, `payment-methods.ts` and `stock.ts` keep every schema the installed apps parse. What core sends them:

| Answer | An in-store sale or a card goes out as |
| --- | --- |
| Order aggregate and list, `source` | `manual` |
| Aggregate, payment kind | `digital_wallet` without provider, as cash |
| `GET /api/orders/:id/payment-methods` | `kind: "digital_wallet"` with the real `{ id, name }`, so the app shows «Tarjeta» |
| `GET /api/company/payment-methods` | Cards left out. With `?include=card`, sent only by the web, they are included; the same technique as `?include=favorite` of customers |
| `GET /api/stock/movements`, `saleOrigin` | `in_store`, unchanged. The contract is an open string and the app shows «Venta» |

- The web reads the list with `webPaymentMethodsResponseSchema`, a new schema that adds the `card` member. `paymentMethodsResponseSchema` does not change.
- The write routes of payment methods are called only by the web; the installed app imports nothing but the list schema. They always answer with the web schemas, without a parameter:

  | Route | With cards |
  | --- | --- |
  | `POST /` | Accepts `{ id, kind: "card", name }` from T5, with the feature on; `403 FEATURE_OFF` without it. Until T5 it is `400 INVALID_INPUT`. `201` and the method of `409 PAYMENT_METHOD_ALREADY_EXISTS` can be a card |
  | `PUT /:id` | Accepts `{ version, kind: "card", name }` and answers the card. It does not ask for the feature: a card that exists can be renamed |
  | `PUT /:id/visibility` | `400 INVALID_INPUT` for a card, as for cash |
  | `PUT /order` | Receives the ids of the whole list, cards included, and answers the whole list. A list without them is `409 PAYMENT_METHODS_CHANGED`, as any incomplete one today |
  | `DELETE /:id` | No change |

  T1 changes the answers and the visibility; T5, the accepted requests and the browser client, which reads the list with `?include=card`. Cards count towards the limit of methods.
- The origin filter exists only on the web list. There «Venta manual» excludes in-store sales and `in_store` is its own option, added to `orderListSourceOptions` in the last wave.
- The aggregate's new key `inStore` is removed before its strict parse, like `chatId`. The web receives what it needs from its own loaders, as it does with `paymentNames`: `{ source, inStore: { sellerName, cashierName } | null }`.

**Web routes**, all with JSON validated by Zod and `Cache-Control: no-store`:

| Route | Module | Answers |
| --- | --- | --- |
| `/in-store-sale` | `app/routes/in-store-sale.tsx` | Page: register state, active people, voucher options |
| `/cash-register`, `/cash-register/shifts`, `/cash-register/shifts/:shiftId` | `app/routes/cash-register{,-shifts,-shift}.tsx` | Pages |
| `GET` and `POST /cash-register/data` | `app/routes/cash-register-data.ts` | `GET` the register or one shift; `POST` with `intent` `open`, `expense`, `void_expense` or `close` |
| `GET /in-store-sale/variants?text=` or `?code=` | `app/routes/in-store-sale-variants.ts` | Search and exact code |
| `POST /in-store-sale/charge` | `app/routes/in-store-sale-charge.ts` | `201` the sale |
| `GET /in-store-sale/sales/:orderId` | `app/routes/in-store-sale-status.ts` | `200` the sale, `404` not recorded |
| `GET /orders/:orderId/ticket` | `app/routes/order-ticket.ts` | PDF, `inline` |

`register.tsx` is already the sign-up page, hence the `cash-register` names.

| Status | Codes |
| --- | --- |
| 400 | `INVALID_SALE`, `INVALID_AMOUNT`, `INVALID_EXPENSE`, `PAYMENTS_DO_NOT_MATCH` |
| 404 | `SHIFT_NOT_FOUND`, `EXPENSE_NOT_FOUND`, `ORDER_NOT_FOUND` |
| 409 | `ORDER_ALREADY_EXISTS`, `TOTAL_CHANGED`, `REGISTER_CLOSED`, `SHIFT_ALREADY_OPEN`, `SHIFT_ALREADY_CLOSED`, `SHIFT_CLOSED`, `EXPECTED_CASH_CHANGED`, `EXPENSE_ID_CONFLICT` |
| 422 | `INSUFFICIENT_STOCK`, `VARIANT_NOT_FOUND`, `PAYMENT_METHOD_NOT_FOUND`, `SELLER_NOT_ACTIVE`, `INVALID_BUYER`, `PROFILE_INCOMPLETE`, `TOKEN_REFUSED`, `INVOICING_UNAVAILABLE` |
| 503 | `PERSISTENCE_UNAVAILABLE` |

## 9. Events and cross-feature integration

No new event and no new job. The payments of an in-store sale publish `payment_confirmed` and deduct stock through the current listener, inside the same transaction.

| Capability | Owner | Used by |
| --- | --- | --- |
| `readShiftSales(shiftId)` | `orders/composition.ts` | `cash-register` |
| `lockOpenShift(shiftId)`, `readRegister` | `cash-register/composition.ts` | `in-store-sales` |
| `createConfiguredOrder` with `inStore` | `orders/composition.ts` | `in-store-sales` |
| `listActivePeople()`, `findActivePerson(userId)` | `users/composition.ts` | `in-store-sales` |
| `voucherOptions`, `checkVoucher`, `readPrintableDocument` | `invoicing/sale-document-composition.ts` | `in-store-sales` |
| `searchSaleVariants`, `findVariantByCode` | `products/composition.ts` | `in-store-sales` |

| Failure window | What happens | Effect for the user |
| --- | --- | --- |
| The charge never reaches the server | Verification finds nothing | «La venta no se registró. Cobra de nuevo.» |
| The charge commits and the answer is lost | Verification finds the sale, and the voucher step runs with the same `documentId` | Ends as a normal sale, with one voucher |
| The charge is recorded and the voucher is refused | The sale stays | «No se pudo emitir la boleta.»; nothing prints by itself |
| The voucher is issued and its answer is lost | The step is repeated once with the same `documentId`, which returns the stored document | Normal, or «No sabemos si se emitió la boleta.» if it is lost again |
| The page is closed between the charge and the voucher | The sale has no voucher | It is issued from the order (section 17) |

### What the last wave uses from the roles design

| Symbol or table | File | Use |
| --- | --- | --- |
| `defineFeature`, `declaredFeatures` | `src/features/business-features/domain/feature.ts` | Declares `inStoreSalesFeature = defineFeature("in_store_sales")` |
| `BusinessFeature`, `pnpm features:switch` | its migration and `features-cli.ts` | Switches the feature; nothing is written from here |
| `requirePageFeature`, `requirePagePermission`, `requireActionPermission` | `app/page-access.ts` | Guards of the pages |
| `requireApiFeature` | `business-features/presentation/feature-guard.ts` | `kind: "card"` in `POST /api/company/payment-methods` |
| `PERMISSION_DENIED`, `FEATURE_OFF` | `shared/contracts/registration.ts` | JSON refusals of the resource routes |
| `privateUserContext` with `permissions` and `features` | `app/private-user-context.ts`, `users/application/user-access.ts` | Menu, order filter, buttons, `mayReviewShifts` |
| `Permission`: `orders.view`, `orders.sell`, `payments.void`, `settings.manage` | `users/domain/role-permissions.ts` | See the next table. The file does not change |
| `user.companyAccessActive` | migration `add_roles_and_business_features` | Filter of `listActivePeople` and `findActivePerson` |
| `private-section.tsx` | `app/routes/` | Parent of the four pages |
| `private-fetch.ts` | `app/lib/` | Replaces `fetch` in the two new browser clients |
| Menu by permission | `app/routes/private-layout.tsx` | Two entries |
| `every private API route declares its permission`, `every private page declares its permission and has a loader when restricted` | its coverage tests | Their tables gain our routes |

| Entry | Permission | Feature on |
| --- | --- | --- |
| Sale page, variants, charge, status; register page; `open`, `expense`, `close` | `orders.sell` | Required |
| `void_expense`; the two pages of earlier shifts | `payments.void` | Required |
| Ticket of an order | `orders.view` | Not required |
| Adding a card | `settings.manage` | Required |

## 11. Transactions and concurrency

All of them run in the company's tenant transaction with lock 2000 ms and statement 3000 ms.

**Charge**

1. `SELECT … FROM "RegisterShift" WHERE id = $1 AND "closedAt" IS NULL FOR SHARE`. No row is `REGISTER_CLOSED`.
2. The current order of locks: company counter, order, payments, stock.
3. Commit.

**Close**

1. `SELECT … FOR NO KEY UPDATE` on the shift. It waits for the charges and expenses that hold it, and later ones wait for it.
2. Sales and expenses are read in statements that start after the lock, so they include everything those transactions recorded.
3. Compare, store and commit. A charge that was waiting re-evaluates `closedAt IS NULL` and is refused.

| Two at once | Result |
| --- | --- |
| Two charges | Both share the shift and queue on the company counter, as today |
| Charge and closing | The charge is in the summary or is `REGISTER_CLOSED` |
| Expense, or its void, and closing | The same, with `SHIFT_CLOSED` |
| Two openings | The partial unique index leaves one; the other reads it |
| Two closings | The second waits and gets `SHIFT_ALREADY_CLOSED` |
| Payment or void on an order of the shift, and closing | They do not wait for each other. What commits before the closing reads is in the summary; what commits after it counts as done after closing |
| The same charge twice | The order's primary key leaves one; the other is `ORDER_ALREADY_EXISTS` and the browser reads the sale |

The shift is always the first lock, and no code that holds an order asks for it, so there is no cycle.

**Verification.** After a lost answer the browser reads the sale at once and every 2 s until 10 s have passed since the charge was sent; only then it says that it was not recorded. The charge transaction cannot live longer than Prisma's 5000 ms plus the wait for a connection. Initial values, adjustable. The next attempt keeps the same `orderId`, so a request that arrived even later cannot create a second sale.

**Edited after "not recorded".** The person can change the sale before charging again, still with the same `orderId`. If the first request was recorded after the 10 s, the second gets `ORDER_ALREADY_EXISTS` and what counts is the first content. The screen then ends with the recorded sale: its number, no change when its total is not the one of the attempt, and the ticket, which is drawn from the stored order. The voucher is issued for that order, and issuing checks its buyer again. What was added afterwards is not in it. It needs a commit that arrives later than the transaction allows, so it has no notice of its own.

## 12. Code organization

```text
src/features/cash-register/
  domain/          register-shift.ts, expense.ts, shift-summary.ts
  application/     open-register.ts, read-register.ts, expenses.ts, close-register.ts, read-shifts.ts
  infrastructure/  shift-repository.ts, expense-repository.ts
  presentation/    schemas.ts, cash-register-client.ts, open-register-form.tsx, shift-summary.tsx,
                   cash-register-screen.tsx, expense-dialog.tsx, close-dialog.tsx, shifts-list.tsx, cash-register-texts.ts
  composition.ts
src/features/in-store-sales/
  domain/          feature.ts (last wave)
  application/     charge-in-store-sale.ts, read-in-store-sale.ts, draw-order-ticket.ts, ticket-content.ts
  infrastructure/  ticket-pdf.ts
  presentation/    schemas.ts, in-store-sale-client.ts, sale-state.ts, charge-state.ts, scan-detector.ts, use-scanner.ts,
                   in-store-sale-screen.tsx, variant-search.tsx, charge-dialog.tsx, voucher-fields.tsx, print-ticket.ts,
                   in-store-sale-texts.ts
  composition.ts
```

| Existing file | Change |
| --- | --- |
| `orders/domain/{order-state-machine,payment,payment-method-snapshot}.ts` | `inStore`, `in_store`, `card` |
| `orders/application/{create-order,create-complete-order,list-order-aggregates,read-orders}.ts`, `orders/composition.ts` | `inStore` block, total check, origin, `readShiftSales` |
| `orders/infrastructure/{order-repository,payment-row,order-references,sales-summary-repository}.ts` | New columns, predicate, kind |
| `orders/presentation/{order-json,order-payment-methods-json,api-routes,use-payment-methods}.ts` | Projections of section 8 |
| `companies/domain/payment-method.ts`, `companies/{application,infrastructure,presentation}/…payment-method…` | `card` with the rules of cash |
| `products/application/list-stock-movements.ts`, `products/presentation/stock-texts.ts`, `products/infrastructure/order-stock.ts` | Origin, with its seller as the person of the movement; search |
| `assistants/domain/order-projection.ts`, `src/composition/sales-summary-labels.ts` | «Venta en tienda» and «Tarjeta» |
| `users/composition.ts`, new `users/infrastructure/active-people-repository.ts` | Active people. A file of its own, because the roles branch changes `user-repository.ts` |
| `invoicing/application/` and `sale-document-composition.ts` | `voucher-check.ts`, `readPrintableDocument`; `SaleDocumentPdfContent` moves to application as `PrintableSaleDocument` |

The texts of each feature live in its own file, in Spanish and Portuguese, and `app/locales.ts` only imports them. Every control comes from `app/components/ui/`; success notices are toasts.

**Meeting points with the roles branch**

| Shared file | How the collision is kept small |
| --- | --- |
| `prisma/schema.prisma` | Different models. Before merging, a migration of ours whose timestamp is older than theirs is renamed to sort after it; none has reached a shared database |
| `app/locales.ts` | Two imports and two spreads |
| `orders/presentation/use-payment-methods.ts` | One line (`?include=card`), next to their change of `fetch` |
| `users/composition.ts` | One export |
| `app/routes.ts`, `private-layout.tsx`, `order-{list,detail}.tsx`, `payment-settings.tsx`, `order-view*.tsx`, `saved-delivery-card.tsx`, `order-sale-document-actions.tsx` | Changed only in the last wave, on top of theirs |
| Session and access load, payment void, order API guards | Not changed by this design |

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `in_store_sale_charged` | info | `in-store-sales/composition.ts` | `["companyId","userId","orderId","shiftId","paymentsCount","voucherKind","durationMs"]` |
| `in_store_sale_refused` | info | same | `["companyId","userId","orderId","shiftId","errorCode"]` |
| `register_opened` | info | `cash-register/composition.ts` | `["companyId","userId","shiftId"]` |
| `register_closed` | info | same | `["companyId","userId","shiftId","salesCount","balanced","durationMs"]` |
| `register_close_refused` | info | same | `["companyId","userId","shiftId","errorCode"]` |
| `register_expense_recorded`, `register_expense_voided` | info | same | `["companyId","userId","shiftId","expenseId"]` |
| `stored_shift_invalid` | error | `shift-repository.ts` | `["companyId","shiftId"]` |
| `order_ticket_failed` | error | `in-store-sales/composition.ts` | `["companyId","orderId","errorCode","err"]` |

Persistence failures are logged as in the current repositories. Never logged: amounts, difference, motives, names, buyer data and scanned codes.

## 14. Tests

Placed following the [Testing](../../.agents/skills/testing/SKILL.md) skill. The titles are listed in the task that leaves them green (section 16). By level:

- **Unit:** shift summary, order origin, payment kinds, charge use case, scan detector, sale and charge reducers, ticket content.
- **Core integration, with PostgreSQL:** charge, locks, isolation, repositories, route modules.
- **Contract:** an in-store sale paid by card parsed with the schemas of the installed apps.
- **Component:** the two screens and the dialogs.
- **E2E, happy path only:** one journey, in the last wave.

## 15. Limits and checks during implementation

- **Left out:** what the product document leaves out. Also moving the voucher to the server (section 17), storing tickets, and searching by code in «Nueva venta».
- **Seller deactivated during a charge:** the seller is checked inside the transaction without locking the person. A deactivation in the same instant counts as later than the sale.
- **More than 99 units:** the search and the lines receive an availability capped at 99, so 99 means "99 or more" and never marks a line before charging. The server refuses with the real figure: a line of 120 with 100 in stock reads «Solo hay 100 disponibles.» after **Cobrar**.
- **Cards as «Pago favorito» or as the fixed method of a store design:** they follow cash. A card can be chosen as a customer's favorite, and the checkout never shows it.
- **To verify with hardware:** the 50 ms threshold with a USB and a Bluetooth reader, and with a reader that sends Tab instead of Enter; the ticket on an 80 mm printer, whose printable width is assumed to be 72 mm.
- **To verify when implementing:** that `pdfkit` allows a page as tall as the content (it is measured first and drawn second), and that `print()` on the iframe works in Chrome, Edge, Firefox and Safari. Where it does not, **Imprimir ticket** opens the PDF.
- **Code that breaks a rule already:** the type of the printed document lives in the Peru module. T4 moves it, because it uses it. Nothing else is decoupled.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1   T1 data, card and opening
              ├──────────────┐
Wave 2   T2 register    T3 sale and charge      (in parallel)
                             │
Wave 3                  T4 customer, seller, voucher and ticket
              └──────┬───────┘
Wave 4   T5 connection   (starts when the roles branch is in main and main is merged here)
```

Five tasks. Why not fewer: T1 blocks T2 and T3, which run in parallel on different features; joining T3 and T4 gives about 2,400 lines, over the 1,500 limit, and they are two flows; T5 cannot start until another branch is merged, and the first four can.

Until T5, the new route modules are not in `app/routes.ts`. They are added to the `entry` list of `knip.ts`, and T5 removes them from it. To look at a screen earlier, its routes are added locally and not committed; Storybook covers the states.

### T1. Data model, card and opening the register (about 1,400 lines)

**Scope:** the two migrations; `inStore` in the order and its creation, with the total check; the origin and the `card` kind in every reader of section 12; the projections of section 8; `cash-register` with `openRegister`, `lockOpenShift`, the open shift without summary, the `open` intent and `OpenRegisterForm`.
**Out of scope:** adding a card from the screen, summary, expenses, closing, any change in the order screens.
**Acceptance criteria:**
1. Two openings at once with S/ 50.00 and S/ 80.00 leave one shift. The other answers who opened it, when and with how much. Repeating the first with its id returns it.
2. An order created with `inStore` keeps Luis as seller and Ana as cashier. With an expected total of S/ 89.00 and a real one of S/ 95.00, nothing is stored.
3. A company with «Tarjeta» in the database: the method list without a parameter has no card and the installed app's schema parses it; with `?include=card` it has it.
4. An in-store sale paid by card passes the strict schemas of the aggregate, the list and its payment methods, as `manual` and `digital_wallet`, with the name «Tarjeta».
5. Current sales, their totals and their stock do not change.

**Test titles:**
- Unit: `an order with a shift comes from the store`; `a card payment requires a listed method`; `a card is never visible to buyers`; `the seller of an in-store order is the chosen person and the cashier is who charges`; `a total different from the expected one refuses the order`.
- Integration: `two simultaneous openings leave one open shift`; `repeating an opening returns the same shift`; `an order cannot have a shift without a cashier`; `a company does not see another company's register`; `an order that fails its expected total stores nothing`; `the manual origin filter leaves in-store sales out`; `the stock movement of an in-store sale names its seller`; `the sales summary adds card payments under their name`; `making a card visible to buyers is refused as for cash`; `reordering answers the whole list, cards included`.
- Contract: `an installed app parses an in-store sale paid by card`; `an installed app never receives a card in the method list`.
- Component: `the opening form accepts zero and refuses a negative amount`; `the opening form says who opened the register first`.

**Files:** modifies `prisma/schema.prisma`, `knip.ts`, `app/locales.ts`, `shared/payment-methods.ts` and, from the table of section 12, the rows of `orders`, `companies`, `assistants` and `products` (except `order-stock.ts`). Creates the migrations, `cash-register/` (domain, `open-register.ts`, `shift-repository.ts`, `schemas.ts`, `cash-register-client.ts`, `open-register-form.tsx`, texts, composition), `app/routes/cash-register-data.ts`, `webPaymentMethodsResponseSchema` in `shared/contracts/payment-methods.ts`. Pattern to follow: `orders/presentation/order-payment-methods-json.ts` for the projections, `companies/infrastructure/payment-method-repository.ts` for the repository.
**Implementation notes** (performance, from the design review):
- Validate the new `Order` constraints and foreign keys in a second transaction of the migration file, as `20261213013516_add_customer_identity_columns` does. In the same transaction, the lock taken to add them lasts while the table is scanned.
**Review:** own — migration, isolation, money, contract with the installed apps.
**Depends on:** nothing.

### T2. The register: summary, expenses, closing and earlier shifts (about 1,450 lines)

**Scope:** `readShiftSales`, `summarizeShift`, `readRegister`, expenses, `closeRegister`, `listShifts`, `readShift`; the «Caja» screen with all its states, the summary, the three dialogs, and the two pages of earlier shifts.
**Out of scope:** menu, guards. `canVoidExpenses` and `mayReviewShifts` are received as values.
**Acceptance criteria:**
1. Opening S/ 50.00, sales of S/ 89.00 in cash and S/ 150.00 by card, expense of S/ 15.00: expected S/ 124.00. Counting S/ 120.00 stores −S/ 4.00.
2. A charge that holds the shift while it is being closed is in the summary; one that starts after is refused.
3. Expected S/ 124.00 on screen and S/ 213.00 real: it is not closed, the new figure is shown and the counted amount stays. A card sale in between does not stop it.
4. After closing, voiding a payment, renaming a method or a person leaves the summary identical.
5. A voided expense of S/ 150.00 raises the expected cash by S/ 150.00 and stays listed. With the shift closed it is refused.
6. A closing whose answer is lost shows the final summary. A person who did not close that shift gets `SHIFT_NOT_FOUND` without `mayReviewShifts`.

**Test titles:**
- Unit: `expected cash adds the opening and the cash sales and subtracts the expenses`; `cards and wallets never enter the expected cash`; `expected cash can be negative`; `a sale without confirmed payments is not counted`; `methods, sellers and sales add up to the same amount`; `a voided expense is listed and not added`; `two cash methods both count as cash`.
- Integration: `a sale charged while closing is in the summary or is refused`; `an expense recorded while closing is in the summary or is refused`; `closing is refused when the expected cash changed`; `a card sale does not refuse the closing`; `a closed summary does not change with later payments or names`; `closing twice by the same person returns the same shift`; `closing after someone else says who closed it`; `repeating an expense records it once`; `voiding twice voids once`; `a payment recorded after closing enters no shift`; `an order from another origin never enters the shift`; `earlier shifts come newest first, 20 per page`; `a company does not read another company's shifts`.
- Component: `the closing dialog says how much is missing or left over`; `the counted amount stays when the expected cash changed`; `a load failure is never shown as a closed register`; `only who can void sees Anular gasto`; `an unanswered expense is verified before it is offered again`.

**Files:** modifies `orders/composition.ts`, `orders/infrastructure/order-repository.ts` (one read), `cash-register/{composition,infrastructure/shift-repository,presentation/schemas,presentation/cash-register-client,presentation/cash-register-texts}.ts`, `app/routes/cash-register-data.ts`, `knip.ts`. Creates the rest of `cash-register/` and `app/routes/cash-register{,-shifts,-shift}.tsx`. Pattern to follow: `orders/infrastructure/sales-summary-repository.ts` for the totals, `companies/presentation/payment-methods-screen.tsx` for the screen.
**Implementation notes** (performance, from the design review):
- `listShifts` selects the columns it shows, without the whole `summary` of 20 shifts, and reads all the names of the page in one `findUserNames` call.
- `closeRegister` holds the shift alone while it reads: one statement for sales, one for expenses and one for all the names, none per sale, method or person.
**Review:** own — money and concurrency.
**Depends on:** T1.

### T3. Sell and charge (about 1,350 lines)

**Scope:** `searchSaleVariants`, `findVariantByCode`, `findActivePerson`, `chargeInStoreSale` without voucher check, `readInStoreSale`; the «Venta en tienda» screen: search, scanner, lines, notices of missing methods, **Cobrar** with several rows, received and change, the closed register, refusals and verification.
**Out of scope:** choosing a customer or another seller (the sale is for «Público general» and of the person charging, although the server already accepts both), voucher and ticket (always `none`), menu, guards. `canConfigure` is received as a value: with it, the notice of missing methods has **Configurar medios de cobro**; without it, whom to ask.
**Acceptance criteria:**
1. S/ 89.00 paid with S/ 50.00 by card and S/ 39.00 in cash records one order, paid and delivered, with two payments. Rows adding up to S/ 80.00 are refused by screen and server.
2. With 2 units left, charging 3 records nothing and marks the line with 2. Two short products are both marked.
3. The polo goes from S/ 59.00 to S/ 65.00: nothing is recorded, the screen takes the new price and the second attempt works.
4. Scanning `POLO-M` twice leaves 2 units. `POLO` adds nothing. A deactivated variant adds nothing and says so.
5. With «Cantidad» at 3 and focused, scanning the cap leaves 3 and adds the cap. With **Cobrar** or the opening form over the sale, a scan changes nothing.
6. Three scans faster than their lookups and **Cobrar** at once: it opens with the three.
7. The answer is lost after the commit: verification ends in the sale, with one order. Without a commit: «La venta no se registró. Cobra de nuevo.».
8. The register is closed meanwhile: `REGISTER_CLOSED`, and the opening form appears over the intact sale.
9. A method deleted meanwhile and a seller of another company are refused, and nothing is recorded.

**Test titles:**
- Unit: `payments that do not add up to the total are refused`; `a deleted payment method is refused`; `every short line is answered with what is available`; `a burst ended by Enter is a scan`; `typing by hand is not a scan`; `a scan restores the field it was typed into`; `scans are resolved in order`; `a lost answer goes to verification and never to a second charge`; `the attempt keeps its ids until a sale is recorded`; `the last row takes what is left`; `received below the row's amount is an error`.
- Integration: `a charge records order, payments, stock and shift together`; `a short product records nothing`; `a charge on a closed shift is refused`; `the same order id charges once`; `a charge with another company's shift, seller or method is refused`; `the change is not recorded`; `a code finds its variant ignoring case and spaces`; `a partial code finds nothing`; `a hidden product can be sold and a deactivated variant cannot`; `the search returns one row per variant and says when there are more`.
- Component: `a scan with Cobrar open adds nothing and says why`; `Enter does not confirm the charge`; `the notice of missing cash tells a seller whom to ask`; `a sale recorded by an earlier attempt shows its own number and no wrong change`; `the change stays on screen until the next product`; `leaving with products asks first`.

**Files:** modifies `products/{composition.ts,infrastructure/order-stock.ts}`, `users/composition.ts`, `app/locales.ts`, `knip.ts`. Creates `in-store-sales/` except the voucher and ticket files, `users/infrastructure/active-people-repository.ts`, `app/routes/in-store-sale{.tsx,-variants.ts,-charge.ts,-status.ts}`. Pattern to follow: `app/routes/order-new.tsx` for the lost answer, `orders/presentation/product-picker-dialog.tsx` for the search, `orders/application/create-complete-order.ts` for the use case.
**Implementation notes** (performance, from the design review):
- After `INSUFFICIENT_STOCK`, read the availability with `findSellableVariantStock`: one light statement, while `findSellableVariants` also loads photos, tiers and attributes. It is not capped at 99 either, so a line of 120 with 200 in stock is not marked as short because another line is.
- The sale page reads the open shift of T1, not `readRegister`, which computes the summary of the whole shift.
- `searchSaleVariants` filters by company, limits to 21 variants in the database and loads their stock, volume prices and attributes in batch, never per row. The screen waits for a pause in typing and cancels the previous request.
- `findActivePerson` uses the tenant client inside the charge transaction, so it takes no second connection, and filters by `companyId`, because `user` has no RLS.
- Payments are recorded one by one while the company counter is locked: the charge schema limits the number of payments and uses `maxOrderLines` for the items.
**Review:** own — money, stock and concurrency.
**Depends on:** T1.

### T4. Customer, seller, voucher and 80 mm ticket (about 1,050 lines)

**Scope:** `listActivePeople`, the customer and «Vendedor» of the sale screen; `voucherOptions`, `checkVoucher` and `readPrintableDocument`; the voucher fields in **Cobrar**, the remembered type, the `issuing` step; `drawOrderTicket`, its route and printing after the sale.
The customer goes here because the voucher takes the name and billing data from them. `canConfigure`, already received by the screen, also decides **Configurar facturación**.
**Out of scope:** **Imprimir ticket** in the order, credit notes, storing PDFs.
**Acceptance criteria:**
1. Each row of the product's «Comprobante» table shows its choices, with invoicing off, incomplete, complete and not connected.
2. A boleta of S/ 750.00 without buyer, or a factura without RUC, records nothing and marks the fields. Not connected: a boleta records nothing and says why; a nota de venta works.
3. The answer of the charge or of the voucher is lost: one order and one voucher.
4. A voucher that fails leaves the sale recorded, says so and prints nothing.
5. The ticket of a nota de venta has the content of its A4, the payments by method and «Atendido por Luis». Without voucher it says that it is not a comprobante de pago. A 90-character name wraps and is complete.
6. Fiscal data completed in another tab: on returning, boleta and factura are offered and the sale is still there.
7. Ana charges choosing Luis: the order keeps Luis as seller and Ana as cashier, and the next sale starts with Ana.
8. With the customer search or **Nuevo cliente** open, a scan leaves its fields and the sale as they were.

**Test titles:**
- Unit: `a sale without voucher needs no fiscal data`; `the buyer is required above the limit of the country`; `a business that is not connected cannot charge with a tax document`; `the ticket prefers the tax document over the nota de venta`; `a rejected document is not printed`; `the plain ticket says it is not a receipt`; `the ticket never carries the amount received`; `factura is not remembered`.
- Integration: `an invalid buyer records no order`; `the voucher check and the issue refuse the same buyers`; `repeating the voucher step issues one document`; `the ticket of an order from another origin is not found`; `the ticket of another company is not found`; `an order with a voucher is not printed as a plain ticket while invoicing is off`; `the page is as tall as its content`.
- Component: `the seller returns to the person charging after a sale`; `a scan with Nuevo cliente open changes nothing`; `the voucher starts with the customer's billing data`; `the voucher field is hidden when invoicing is unavailable`; `a failed voucher keeps the sale and prints nothing`; `the voucher and its data stay when the total changed`; `the options are read again when the window regains focus`.

**Files:** modifies `invoicing/{sale-document-composition.ts,application/issue-sale-document.ts}`, `invoicing/infrastructure/countries/peru/sale-document-pdf/*` (the type and an export), `users/{composition.ts,infrastructure/active-people-repository.ts}`, `in-store-sales/{composition.ts,application/charge-in-store-sale.ts}`, `in-store-sales/presentation/{charge-dialog.tsx,charge-state.ts,in-store-sale-screen.tsx,schemas.ts,in-store-sale-texts.ts}`, `app/routes/in-store-sale{.tsx,-charge.ts}`, `knip.ts`. Creates `invoicing/application/voucher-check.ts`, `in-store-sales/application/{draw-order-ticket,ticket-content}.ts`, `in-store-sales/infrastructure/ticket-pdf.ts`, `in-store-sales/presentation/{voucher-fields.tsx,print-ticket.ts}`, `app/routes/order-ticket.ts`. Pattern to follow: `draw-sale-document-pdf.ts` for the drawing, `dispatch-label-print-dialog.tsx` for printing, `issue-sale-document-dialog.tsx` for the fields.
**Review:** own — invoicing and money.
**Depends on:** T3.

### T5. Connection with features, roles and the current screens (about 1,200 lines)

**Starts when** the roles branch is merged to `main` and `main` is merged into the integration branch.

**Scope:** everything of "What the last wave uses from the roles design"; routes and menu; `companyAccessActive`; adding «Tarjeta»; the order of an in-store sale (origin, «Vendido por», «Cobrado por», **Imprimir ticket**, «Entregado en tienda», no delivery question when issuing); the «Origen» filter; the E2E journey; promotion of both drafts to permanent documents.
**Out of scope:** new permissions, changes in the team screens, mobile.
**Acceptance criteria:**
1. Product criteria 16, 17, 21, 25, 27 and 31, with Ana as `seller` and Rosa as `admin` in the database.
2. With the feature off, each of our routes and `POST` of a card answers `FEATURE_OFF`. The ticket of an existing in-store sale still prints.
3. A deactivated person is not offered as seller, and charging in their name is refused.
4. The two coverage tests of the roles branch pass with our routes declared.
5. `knip.ts` has no entry left from this work.

**Test titles:**
- Integration: `with the feature off nobody sells in store or uses the register`; `a seller opens, sells, records an expense and closes`; `a seller cannot void an expense or read earlier shifts`; `a seller reads the shift they just closed`; `a deactivated person cannot be the seller`; `a card is added only with the feature on`; `a card payment can be recorded in any order on the web`; `the ticket is printed with the feature off`.
- Component: `the menu shows Venta en tienda and Caja only with the feature on`; `the origin filter offers Venta en tienda only with the feature on`; `an in-store order shows who sold, who charged and that it was delivered in store`; `issuing from an in-store order does not ask about the delivery`; `the card form has a name only`; `the settings screen adds, renames, reorders and deletes a card`.
- E2E: `a store opens the register, scans, charges in cash, prints and closes`.

**Files:** modifies `app/routes.ts`, `app/routes/{private-layout,order-list,order-detail,payment-settings}.tsx`, the new route modules, `orders/presentation/{order-view,order-view-saved,saved-delivery-card,order-status-labels,order-customer-card}.tsx`, `orders/presentation/order-list-filters.ts`, `shared/contracts/{orders,payment-methods}.ts` (web schemas only), `companies/presentation/{payment-method-form.ts,payment-method-dialog.tsx,payment-method-row.tsx,payment-methods-screen.tsx,payment-methods-client.ts,payment-method-routes.ts}`, `users/infrastructure/active-people-repository.ts`, `business-features/domain/feature.ts`, both coverage tests, `knip.ts`, `docs/{orders,checkout,electronic-invoicing}.md`. Creates `in-store-sales/domain/feature.ts`, `tests/e2e/in-store-sale.spec.ts`, `docs/cash-register.md`. Pattern to follow: the files the roles branch changed in its T2.
**Review:** own — permissions and isolation.
**Depends on:** T2, T4 and the roles branch in `main`.

### Final verification

- The 35 criteria of the product document, with invoicing switched on locally for 2, 12, 13, 14, 26, 31, 34 and 35.
- An installed mobile build from before this branch: the list and the detail of an in-store sale paid by card, recording a Yape and a cash payment, stock movements.
- A USB reader and an 80 mm printer, if there are any at hand. Otherwise the pull request says they were not tested.
- Phone width for both screens.

## 17. Questions decided by the review gate

The founder confirms them in the final pull request.

1. **Who asks for the voucher after the charge?** The browser, in a second request with a document id created before charging. Decided by the design reviewer in round 1, choosing the recommended option. Reason: the issuing routes are already idempotent by document id, so a lost answer still gives one voucher without new server code. The window that remains, closing the page between the charge and the voucher, loses no money or stock, and the voucher is issued from the order. Discarded: the server, inside the charge request, which removes that window but adds about 250 lines and a partial result, and makes the customer wait for both steps.

**Decided unless objected** (the design reviewer had no objections):

- An in-store sale is an order with two more columns; its origin is derived from having a shift.
- There is a register table from the first version, with one row per store, so branches add rows and move no data.
- The open shift's summary is calculated on each read; the closed one is stored whole.
- A payment voided in the very instant of the closing may stay in the closed summary, as if it had been voided after.
- Installed apps see in-store sales as «Venta manual» (in stock movements, «Venta») and card payments as a wallet named «Tarjeta»; the app is not changed.
- Voiding expenses and seeing earlier shifts use the permission for voiding payments; there is no new permission.
- A seller can read again only the shift they closed, until another one is opened.
- A lost charge is searched for 10 seconds before saying that it was not recorded.
- A scan is recognized by its speed; Enter in the search field also looks for an exact code.
- «Nueva venta» and the app still search by name only.
- A card can be a customer's «Pago favorito», as cash can today, and buyers never see it.
- The ticket prints the boleta or factura if there is one that was not rejected, then the nota de venta.
- The new screens have no address until the roles work is in `main`.

**Risks the founder may want as tasks** (none is created): returns and exchanges, reading the Yoyos label QR with the scanner, and recording cash of other orders in the shift, all described in the product document.
