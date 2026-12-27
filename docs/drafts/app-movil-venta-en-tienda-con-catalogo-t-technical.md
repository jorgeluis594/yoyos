# In-store sale and register on the mobile app: technical design

**Status:** design closed, pending implementation. Based on [app-movil-venta-en-tienda-con-catalogo-t.md](app-movil-venta-en-tienda-con-catalogo-t.md) (criteria 1–47 below are its acceptance criteria). Base: `app-movil-venta-en-tienda-con-catalogo-t` at `03e632181`.

## 1. Technical goal

Mobile sells, charges, issues the voucher, prints the ticket and runs the register through new Bearer-session `/api` routes over the use cases the web already runs. Core gains no business rule about stock, prices, payments or the register, and no migration, event or job. The three new pieces of logic are a voucher request that answers the same document when repeated, a lookup that also reads the QR of a Yoyos label, and an in-store mark on the order that only clients asking for it receive. On the phone, one charge is stored before it is sent and deleted when it ends.

```text
mobile screen ─▶ mobile use case ─▶ /api/in-store-sales, /api/cash-register, /api/orders/:id/ticket ─▶ inStoreSales / cashRegister (unchanged rules)
                      │                                                                                        ▲
                      └─ kept charge (SecureStore, per company and person)            web page routes ─────────┘ (same bodies, same behavior)
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| How the app reaches core | New `/api` routers over `inStoreSales`, `cashRegister` and `products`. The web's page routes need the cookie session and a locale prefix, so the app cannot call them. They stay, with the same bodies and error envelope. |
| Contracts | The request, response and refusal bodies move from `presentation/schemas.ts` of both features to `shared/contracts/in-store-sales.ts` and `shared/contracts/cash-register.ts`, because core and mobile now exchange them. Responses are `z.object`, so a later field does not break an installed app; requests stay `z.strictObject`. |
| Error envelope | `/api` answers `{ code, error, …details }`, as every other `/api` route; the web keeps `{ error: { code, …details } }`. The mobile client reads a body without a text `error` as an invalid answer, which would turn a refusal into a doubt. |
| Shared sale logic | The pure logic of lines, totals, payment rows, change, charge steps, quick amounts, option table and scan queue moves from the web feature to `shared/`. It is money logic: two copies could show two totals for one sale. Behavior does not change. |
| Voucher from the app | One request, `POST /api/in-store-sales/:orderId/voucher`. Core previews and issues; the app never sees the digest. After the app is closed the digest is lost, so the web's two requests cannot be repeated safely from the phone. The web keeps its two requests. |
| In-store mark | `inStore: true` in the order aggregate, only for clients that send `x-order-in-store`. The aggregate is a strict object: an installed app would reject an unknown field. Same mechanism as `x-order-discounts`. |
| Ticket transport | JSON `{ fileName, pdf }` with the PDF in base64, as `POST /api/dispatch-labels` does. It reuses the mobile client's session renewal, validation and error codes, which only handle JSON. |
| Printing | `expo-print` with a `data:application/pdf;base64,` URI, no file. On Android its promise ends when the print screen opens, before the PDF is read, so deleting a file then would leave an empty print. |
| Sharing | `expo-sharing` with a private cache file named as the ticket. The file is deleted when the next ticket is prepared and when the app starts, because the receiving app may still be reading it when the share sheet closes. |
| Camera | `expo-camera` 57.0.6 with a pnpm patch of its Android analyzer. The published one reports only the first code of each image (`BarcodeAnalyzer.kt`, `barcodes.first()`), so two labels in the frame would add one of them; iOS already reports all. The patch reports every code. The package is compiled from source (`expo.autolinking.android.buildFromSource`), because the default build uses a precompiled library that a patch does not change. Discarded: `react-native-vision-camera` 5, which reports them all but adds four native packages and a release-candidate CameraX. |
| Vibration | `expo-haptics`, success and error notifications: two patterns recognizable on both platforms. |
| QR of Yoyos labels | Core looks the code up as an SKU first and, only for the app, as `ProductVariant.qrCode`. The web lookup is unchanged. |
| UPC-A and EAN-13 | They are one number written with or without a leading zero, and phones differ in which form they report. The app looks up the form it read and, only when no product has it, the other. Both looked up are exact matches. |
| Where the kept charge lives | SecureStore, split into parts of at most 1,900 bytes with a head written last. A sale of 100 lines passes the 2,048-byte value limit; `payment-methods-cache.ts` already splits for it. The SQLCipher database belongs to the WhatsApp feature and is not reused. |
| When the kept charge is deleted | When the sale is recorded and its voucher request ended, or when the seller discards the sale, emptying it included. A refused charge stays kept until then: the definition ends a charge only in those two ways. |
| Branch | `useSaleBranch` and `SaleBranchLine` as they are, with the branch remembered per account that «Nueva venta» already uses. |
| Payment methods | `GET /api/company/payment-methods?include=card`, which exists. Read on opening and on returning to the app; the list with cards never enters the cache of «Nueva venta». |
| New installation | Needed: four native packages change the fingerprint. `apps/mobile/app.json` goes to version 1.2 and version code 13. |
| Switches | None besides `in_store_sales`. |
| Measuring the hypothesis | `surface: "web" \| "app"` in the existing logs of a charge and of a closing. Nothing is stored. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Charge, sale read, people, voucher options, ticket | `apps/core/src/features/in-store-sales/composition.ts` (`inStoreSales`) | Complete; called by page routes only |
| Register, expenses, closing, shifts | `apps/core/src/features/cash-register/composition.ts` (`cashRegister`) | Complete; called by page routes only |
| Web routes | `apps/core/app/routes/{cash-register-data,cash-register-shifts,cash-register-shift,in-store-sale,in-store-sale-variants,in-store-sale-charge,in-store-sale-status,order-ticket}.ts*` | Cookie session, `resourceRefusal`; mapping and statuses live inside each route |
| Bodies | `presentation/schemas.ts` of both features | Marked as web only |
| Voucher from the web | `in-store-sales/presentation/issue-voucher.ts`, `in-store-sale-client.ts` (`voucherApi`) | Preview, then issue with the digest, on the order's routes |
| Issuing | `invoicing/application/{issue-sale-document,issue-sales-note}.ts`, `invoicing/sale-document-composition.ts` | A repeated document id answers the stored document before the digest is compared; previews refuse an order that already has its document |
| Code lookup | `products/infrastructure/order-stock.ts` `findVariantByCode` | SKU only, at most one row (unique expression index) |
| Label QR | `ProductVariant.qrCode` (`@unique`) | The label prints this value as is |
| Order JSON | `orders/presentation/order-json.ts` `toOrderAggregateJson` | Leaves `inStore` out; `source` is `manual` for these orders |
| API pipeline | `apps/core/src/app.ts` | `no-store` per prefix, `loadApiAccess`, `requireApiCompany`, list of prefixes with field errors |
| Permission coverage | `src/composition/route-permissions.integration.test.ts` | Fails for a private route missing in its table; `sale_documents.issue` has no `/api` route today |
| Pure sale logic | `in-store-sales/presentation/{sale-state,charge-state,cash-amounts,option-table,catalog-product,voucher-state}.ts`, `createScanQueue` in `use-scanner.ts` | No DOM except the storage in `voucher-state.ts` and the default id in `charge-state.ts` |
| Mobile HTTP | `apps/mobile/src/shared/infrastructure/{api-client,is-online}.ts` | JSON only; keeps status and body of a refusal; no timeout of its own, honors `signal` |
| Lost answers on mobile | `orders/application/in-doubt.ts`, `orders/infrastructure/pending-addition-store.ts` | Pattern to follow; the repeat policy differs, so it is not reused |
| Order detail | `orders/presentation/{order-detail-screen.tsx,order-detail-bar.ts,order-detail-link-actions.tsx}` | `linkButtons(canPrint, canSend)` already gives «print + send or copy» |
| Order above the tabs | `apps/mobile/src/app/products/stock-movements/order/[id].tsx` | Pattern for **Ver pedido** |
| Discard on a notice | `apps/mobile/src/composition/notice-opener.tsx` | Asks only for product and order drafts |
| Camera permission text | `apps/mobile/app.config.js` | Speaks only of product photos (iOS) |

## 4. Gaps this design closes

1. No `/api` route sells, reads the sale catalog or runs the register (sections 5 and 8).
2. The voucher cannot be requested again after the app is closed, because its digest is lost (5.1).
3. The QR of a Yoyos label names a variant that no sale lookup reads (5.2).
4. The app cannot tell an in-store sale from another order (8.4).
5. The app has no camera, printing or file sharing (10.4, 10.5).
6. Nothing on the phone remembers a charge in flight (10.3).
7. A notice tapped during a sale or a closing would discard it without asking (10.6).

## 5. Use cases

### Core, new

**5.1 `issueInStoreVoucher`** (`in-store-sales/application/issue-in-store-voucher.ts`)

```ts
export type IssueInStoreVoucherInput = Readonly<{ orderId: OrderId; documentId: SaleDocumentId; voucher: Exclude<VoucherChoice, { kind: "none" }>; customerName: string }>;
export type IssueInStoreVoucherDependencies = Readonly<{
  /** Only in-store sales: any other order is ORDER_NOT_FOUND. */
  readSale: (orderId: OrderId, access: VoucherAccess) => Promise<Result<ChargedSale | null, ReadError>>;
  preview: (input: IssueInStoreVoucherInput, access: VoucherAccess) => Promise<Result<Readonly<{ digest: string }>, VoucherIssueError>>;
  issue: (input: IssueInStoreVoucherInput & Readonly<{ expectedDigest: string }>, access: VoucherAccess) => Promise<Result<unknown, VoucherIssueError>>;
}>;
// Result<null, VoucherIssueError>; VoucherAccess = InStoreSaleAccess & { companyName: string }
```

1. `readSale`; without a sale, `ORDER_NOT_FOUND`.
2. `preview`. When it answers, `issue` with its digest.
3. When the preview refuses for any reason other than `PERSISTENCE_UNAVAILABLE`, `issue` with an empty digest. An empty digest never equals a real one, so this can only answer the document already stored with that id, or a refusal. The refusal returned is the preview's.
4. `ORDER_CHANGED` from step 2 previews and issues once more; a second one is returned.

The composition maps `preview` and `issue` to `saleDocuments.previewSalesNote`/`issueSalesNote` or `previewSaleDocument`/`issueSaleDocument` by `voucher.kind`. Numbering, locks and replay stay in invoicing. `VoucherIssueError` is the union of their errors.

**5.2 `findVariantByScannedCode`** (`products/infrastructure/order-stock.ts`, exposed by the products composition). Same signature and result as `findVariantByCode`. It asks by SKU and, with no match, by exact `qrCode`, inside the company's isolation. Both share the step that turns a row into `sellable` or `deactivated`. A separate function, not a parameter, because the web must keep leaving labels out.

### Core, changed

| Use case | Change |
| --- | --- |
| `inStoreSales.charge`, `cashRegister.closeRegister` | A last argument `surface: "web" \| "app"` that only reaches the log |
| `toOrderAggregateJson` | `client` gains `inStore: boolean` (8.4) |

### Mobile, new

| Use case | Feature | What it does |
| --- | --- | --- |
| `chargeSale` | `in-store-sales` | Checks the connection, keeps the charge, sends it, and settles it (10.3) |
| `resumeCharge` | `in-store-sales` | On opening the sale, reads the kept charge and settles it (10.3) |
| `discardCharge` | `in-store-sales` | Deletes the kept charge |
| `lookUpScannedCode` | `in-store-sales` | Looks up the code and, for UPC-A or EAN-13, its other form (10.4) |
| `openRegister`, `recordExpense`, `voidExpense`, `closeRegister` | `cash-register` | Send once; with a lost answer, read the register and say what happened (10.2) |
| `prepareTicket` | `tickets` | Downloads the ticket; nothing is opened if it was cancelled (10.5) |

## 6. Domain and typing

New modules in `shared/`, moved from the web feature with their tests turned into `shared/*.test.mjs`, which CI already runs:

| Module | From | Change |
| --- | --- | --- |
| `shared/in-store-sale-lines.ts` | `sale-state.ts`, `catalog-product.ts` | None |
| `shared/in-store-payment-rows.ts` | Rows, `typedAmount`, `checkRows` of `charge-state.ts`; `cash-amounts.ts` | None |
| `shared/in-store-charge.ts` | `Attempt`, `Sent`, `ChargeState`, `chargeReducer` of `charge-state.ts`; `VoucherOptions` of `voucher-check.ts`; `maxInStorePayments` | `newAttempt(newId)` requires its id generator: each platform has its own |
| `shared/in-store-voucher.ts` | `offeredKinds`, `voucherKindOf`, `prefilled`, `voucherRequestOf` and `rememberedKinds` of `voucher-state.ts` | The browser storage stays in core |
| `shared/in-store-option-table.ts` | `option-table.ts` | None |
| `shared/scan-queue.ts` | `createScanQueue` of `use-scanner.ts` | None |

`prefilled` and `voucherRequestOf` take the customer as a structural type with the fields they read (`kind`, `name`, `document`, `lastBilling`), because web and mobile have their own customer drafts.

New mobile types, each because no existing one fits. `ChargeRequest`, `ChargeRefusal` and `ChargedSaleJson` reach the domain through `shared/in-store-charge.ts`, because the inner layers of mobile may not import `shared/contracts`:

```ts
/** in-store-sales/domain/kept-charge.ts — what verifies a charge and shows it again. */
export type KeptCharge = Readonly<{
  request: ChargeRequest;            // as sent: ids, seller, customer, items, payments, voucher
  documentId: string;
  sent: Omit<Sent, "at" | "voucher">; // total, change, customer name, whether a voucher was offered
  sale: Readonly<{ lines: readonly SaleLine[]; rows: readonly PaymentRow[]; customer: DraftCustomer; seller: { id: string; name: string }; voucher: VoucherInput; branch: SaleBranchOption | null }>;
}>;

/** in-store-sales/domain/frame-reads.ts — which code of the frame counts. */
export type FrameState = Readonly<{ seen: readonly Readonly<{ code: string; firstAt: number; lastAt: number; counted: boolean }>[]; several: boolean }>;
export type FrameEvent = Readonly<{ type: "seen"; code: string; at: number }> | Readonly<{ type: "tick"; at: number }>;
export function frameStep(state: FrameState, event: FrameEvent): Readonly<{ state: FrameState; read: string | null }>;

export type SettledCharge =
  | Readonly<{ kind: "recorded"; sale: ChargedSaleJson; voucher: VoucherOutcome | "none" }>
  | Readonly<{ kind: "not_recorded" }> | Readonly<{ kind: "refused"; error: ChargeRefusal }>
  | Readonly<{ kind: "unverified"; refusal: AccessRefusalCode | null }>;
```

`frameStep` uses two initial values, adjustable constants: a code counts after 250 ms as the only one seen, and it is out of the frame after 1,000 ms without being seen. Two labels with the same code in the frame are one code, since they name the same product.

## 7. Persistence

No migration. `findVariantByScannedCode` reads through the existing unique index of `qrCode`, with the company in the condition.

On the phone, in SecureStore:

| Key | Value | Life |
| --- | --- | --- |
| `yoyos_store_charge_<company>_<person>` | Head: `{ version: 1, orderId, slot: "a" \| "b", parts }` | Until the charge ends |
| `yoyos_store_charge_<company>_<person>_<slot>_<n>` | Part of the JSON of `KeptCharge`, at most 1,900 UTF-8 bytes, never cutting a character | The same |
| `yoyos_store_voucher` | `sales_note`, `consumer` or `none` | A preference of the phone |

- **Write:** the parts go to the slot the head does not name, then the head, then the other slot is emptied. A write cut in the middle leaves the previous charge readable. Any failure before the head is written is `CANNOT_KEEP` and nothing is sent.
- **Delete:** the head first, then both slots, from the last part to the first. The two slots have fixed names because SecureStore cannot list its keys: opening «Venta en tienda» without a head empties whatever a cut deletion left.
- **Read:** validated with Zod. A readable head with unreadable parts still verifies the sale by `orderId`: recorded, it appears without change and with its voucher as unknown if it had one; not recorded, it is deleted and the sale starts empty.
- Signing out does not delete it. Another account reads its own keys only.

## 8. Contracts between applications

All routes require the Bearer session and an active company, and answer `Cache-Control: no-store`. Those of 8.1 and 8.2 also require the feature `in_store_sales` (`requireApiFeature`). `branchId` is absent only while the business has no branches. `shared/contracts/registration.ts` gains the codes that `apiErrorCodeSchema` does not list.

### 8.1 `/api/in-store-sales` — `shared/contracts/in-store-sales.ts`

| Route | Permission | Body or query → answer |
| --- | --- | --- |
| `GET /options?branchId` | `orders.sell` | `{ people: { id, name }[], voucherOptions: VoucherOptions \| null }`; `null` when it could not be read |
| `GET /catalog?branchId&text&category&after` | `orders.sell` | `catalogResponseSchema` |
| `GET /codes?branchId&code` | `orders.sell` | `codeResponseSchema`, SKU and label QR; `code` of 1 to 100 characters |
| `GET /stock?branchId&ids` | `orders.sell` | `stockResponseSchema`, up to 200 ids |
| `POST /` | `orders.sell` | `chargeRequestSchema` → 201 `saleResponseSchema` |
| `GET /:orderId` | `orders.sell` | `saleResponseSchema`; 404 `ORDER_NOT_FOUND` means not recorded |
| `POST /:orderId/voucher` | `sale_documents.issue` | `{ documentId, voucher, customerName }` → `{ documentId }` |

The company, the person and their permissions come from the session, never from the request. `GET /options`, `/catalog`, `/codes` and `/stock` check the branch with `branches.loadWorkplaces` as the web does: `BRANCH_NOT_ALLOWED` 409. Charge statuses are the web's: 400 `INVALID_SALE`, `PAYMENTS_DO_NOT_MATCH`; 409 `ORDER_ALREADY_EXISTS`, `TOTAL_CHANGED`, `REGISTER_CLOSED`, `BRANCH_NOT_ALLOWED`; 422 the rest of the refusals; 503 `PERSISTENCE_UNAVAILABLE`; 500 `INVALID_STORED_DATA`.

### 8.2 `/api/cash-register` — `shared/contracts/cash-register.ts`

| Route | Permission | Body or query → answer |
| --- | --- | --- |
| `GET /register?branchId` | `orders.sell` | `registerStateSchema` |
| `POST /shifts` | `orders.sell` | `{ shiftId, openingAmount, branchId? }` → `openShiftResponseSchema` |
| `GET /shifts?page&branchId` | `payments.void` | `shiftListSchema` |
| `GET /shifts/:shiftId` | `orders.sell` | `closedShiftResponseSchema`; `mayReviewShifts` is whether the person has `payments.void`, so a seller reads only the shift they just closed |
| `POST /shifts/:shiftId/expenses` | `orders.sell` | `{ expenseId, amount, motive }` → `expenseResponseSchema` |
| `POST /shifts/:shiftId/close` | `orders.sell` | `{ countedAmount, expectedCash }` → `closedShiftResponseSchema` |
| `POST /expenses/:expenseId/void` | `payments.void` | → `expenseResponseSchema` |

Statuses are those of `cash-register-data.ts`. The refusal details (`openedByName`, `openedAt`, `openingAmount`, `expectedCash`, `closedByName`) are in the body.

### 8.3 `GET /api/orders/:id/ticket?language=es|pt`

Permission `orders.view`, without the feature. Answers `{ fileName: string, pdf: string }`. 404 `ORDER_NOT_FOUND`, 422 `INVOICING_UNAVAILABLE`, 500 `TICKET_FAILED` or `INVALID_STORED_DATA`, 503 `PERSISTENCE_UNAVAILABLE`.

### 8.4 In-store mark

`orderInStoreHeader = "x-order-in-store"` in `shared/contracts/order-in-store.ts`. `orderAggregateSchema` gains `inStore: z.literal(true).optional()`. Core sends it only when the header comes and the order was sold in store, in every route that answers an aggregate, so the ticket button does not vanish after another action in the detail. `source` stays `manual`. Lists do not carry it.

## 9. Events and cross-feature integration

No event or job is added. `tax_submission_queued` keeps being published by invoicing when a boleta or factura is issued.

- Core: `in-store-sales` calls invoicing through `saleDocuments`, already in its composition.
- Mobile, without cycles: `in-store-sales` uses `cash-register`, `tickets`, `branches`, `customers`, `orders` and `users`; `orders` uses `tickets`; `cash-register` uses `branches` and `users`; `tickets` uses none. Each feature is used through its composition or `ui-composition`.

## 10. Mobile

### 10.1 Routes and state

| File | Change |
| --- | --- |
| `src/components/root-stack.tsx` | Adds `in-store-sale` and `cash-register`, above the tabs |
| `src/app/in-store-sale/_layout.tsx` | Requires permission and feature; mounts `InStoreSaleProvider`, which holds lines, customer, seller, voucher, rows, charge and pending reads |
| `src/app/in-store-sale/{index,charge,scan}.tsx`, `order/[id].tsx` | Sale and charged sale; charge; camera; order detail that returns to the charged sale |
| `src/app/cash-register/_layout.tsx`, `index.tsx`, `close.tsx`, `shifts/index.tsx`, `shifts/[shiftId].tsx` | «Caja», closing and earlier shifts. `?branchId=` opens it from a sale, with the branch fixed |
| `src/app/(tabs)/index.tsx` | The two rows, with `useFeature("in_store_sales")` and `useCan("orders.sell")` |
| `src/features/users/presentation/use-can.tsx` | Adds `useFeature`, over the `features` that `/api/me` already answers |

«Caja» opened from a sale is a screen pushed over it, so the sale stays mounted with everything it had. On focus, the sale reads the register again. On returning to the app the provider reads the register, places, methods, options and, for the lines and the catalog on screen, the units. A read that fails keeps what was there, except the register, which becomes «unavailable» and never «closed».

### 10.2 Register writes

| Situation | Decision |
| --- | --- |
| `isOnline()` is false | Nothing is sent: «not sent» |
| Refusal with its code | Shown as on the web, with what was typed kept |
| Lost answer to an opening | Read the register. Open: shown. Closed: not sent. Unreadable: opening again repeats the same `shiftId` |
| Lost answer to an expense | Read the register and look for `expenseId`. The id stays in memory for that account and shift until it is known, also after leaving the sheet or «Caja»; the next **Registrar gasto** checks it first |
| Lost answer to a voiding | Read the register; voiding again is harmless |
| Lost answer to a closing | `GET /shifts/:shiftId`. Found: final summary. `SHIFT_NOT_FOUND`: read the register to say whether it is still open |
| App returns from the background with one in flight | The same verification |

Each request has a timeout of 15 s, as on the web. An answer without a code, a 5xx or a network failure is a lost answer, except `PERSISTENCE_UNAVAILABLE` and `INVALID_STORED_DATA` of the register, where nothing was saved.

### 10.3 Charge

`chargeSale(input, access, deps)`, with `deps` = `isOnline`, `keep`, `forget`, `send`, `readSale`, `requestVoucher`, `clock`, `wait`:

1. Without connection: «not sent». Nothing is kept or sent.
2. `keep` the charge. If it fails: `CANNOT_KEEP`, nothing is sent.
3. `send`, with a timeout of 10 s.
4. Settle: recorded, refused with its code, or in doubt. `ORDER_ALREADY_EXISTS` is settled by reading the sale.
5. In doubt, `readSale` every 2 s until 10 s after sending, or after returning to the app. Only the code `ORDER_NOT_FOUND`, still there at the end, means not recorded. Any other failure at the end is «unverified».
6. Recorded with a voucher: `requestVoucher` with the kept `documentId`. A lost answer is repeated once; lost again, it is `unknown`. A refusal is `failed`.
7. `forget`, and then the sale is shown as charged.

| Situation | Decision |
| --- | --- |
| Refused, not sent or not recorded | Lines, rows and ids stay. Confirming again uses the same ids and overwrites the kept charge |
| The register changed meanwhile | The new request carries the open `shiftId` of now, with the same ids |
| Not recorded, but core finishes it later | The next confirmation gets `ORDER_ALREADY_EXISTS` and reads that sale |
| The seller leaves while in doubt | The request is abandoned and the charge stays kept |
| Opening «Venta en tienda» with a kept charge | `resumeCharge` runs steps 5 to 7 before the catalog appears. Not recorded: the charge screen returns with everything it had |
| Access lost | The verification answers a refusal: «unverified», and the charge stays kept |
| `forget` fails | The sale is shown as charged. The next opening verifies it again: same sale, same document |

Inicio shows «Tienes un cobro por revisar.» from a small store that says whether the signed-in account has a head; `keep` and `forget` update it.

### 10.4 Scanning

- **View:** `CameraView` mounted only while `scan` has the focus, the app is active and permission is granted. Types: `qr`, `ean13`, `ean8`, `upc_a`, `upc_e`, `code128`, `code39`, `code93`, `itf14`.
- **Inside the frame:** the center of the code's `bounds` falls inside the frame drawn on screen. A code outside does not count for «Apunta a un solo código.» either.
- **Value:** `raw` when the platform gives it, because Android's `data` is a text formatted for people; otherwise `data`.
- **Rule:** every code goes to `frameStep`, with a tick every 100 ms while there are codes in view. A `read` enters `createScanQueue`, which looks codes up one at a time and applies them in order.
- **Lookup:** `lookUpScannedCode` asks `/codes`. For `upc_a` and `ean13`, an unknown 12-digit code is asked again with a leading zero, and an unknown 13-digit one starting with zero, without it. Over 100 characters it is unknown without asking.
- **Applying:** sold out (`available` 0 or less) adds nothing. Otherwise the `add` action of the shared lines, with its limits.
- **Pending reads:** the provider counts them. **Cobrar** waits for zero, and a read that added nothing after leaving the camera cancels that **Cobrar**.
- **Permission:** `useCameraPermissions`; `canAskAgain` separates asking again from `Linking.openSettings()`. It is read again on returning to the app.
- **Patch:** `apps/mobile/patches/expo-camera@57.0.6.patch` replaces `barcodes.first()` with one `onComplete` per code. The version in `package.json` is exact, so an upgrade fails on install until the patch is checked again.
- **Permission text (iOS):** `expo-camera` and `expo-image-picker` write the same key, so both plugins get one text that covers photos and codes. Microphone and audio recording stay off.

### 10.5 Ticket

`TicketAction` of the `tickets` feature is one button with its sheet, used by the charged sale and the order detail.

- The ticket is downloaded when **Imprimir** or **Compartir** is tapped, each time, because the provider's data can arrive later.
- Each preparation has an `AbortController`. Leaving the screen, **Nueva venta** or the background aborts it, and an answer that arrives anyway opens nothing.
- **Imprimir:** `Print.printAsync({ uri: "data:application/pdf;base64,…" })`. iOS rejects when the person closes the print screen (`ERR_PRINT_INCOMPLETE`, to confirm in task 3): it is not a failure.
- **Compartir:** the file goes to `<cache>/tickets/<fileName>`, only with a name `^ticket-\d+\.pdf$`, then `Sharing.shareAsync` with `application/pdf`. The `tickets` folder is emptied before each one and at start.
- `INVOICING_UNAVAILABLE` has its text without retry; lost or no connection, the connection text; the rest, the general one.
- In the detail, `linkButtons` receives `"ticket"`, `"label"` or `null` as its first document. In-store sales show the ticket also when cancelled, as the web does.

### 10.6 Leaving without losing

One `LeaveGuardProvider` in `src/components/leave-guard.tsx`. A screen registers `{ title, description, confirmLabel, cancelLabel, onLeave }` while it has something to lose. `usePreventRemove` uses it for the back button and gesture, and `notice-opener.tsx` asks it after its two current drafts. The sale registers the discard question or, with a charge in doubt, the one of an unconfirmed charge; **Registrar gasto** and **Cerrar caja** register «¿Descartar cambios?». The product and order guards do not change.

## 11. Transactions and concurrency

No transaction changes. What makes each repetition safe:

| Write | Protection |
| --- | --- |
| Charge | `orderId` and `paymentId` created before the first sending and kept on the phone. Core answers `ORDER_ALREADY_EXISTS` |
| Voucher | `documentId` created with them. Invoicing answers the stored document, also when two requests race for the order row |
| Opening and expense | `shiftId` and `expenseId` created once per form |
| Closing | Core compares `expectedCash` under the shift's lock |
| Double tap | The charge reducer accepts `confirm` only while selling; the other forms have a sending state |
| Two people | The shift lock and the stock check of core, web and app alike |

## 12. Code organization

```text
shared/                       in-store-sale-lines · in-store-payment-rows · in-store-charge · in-store-voucher · in-store-option-table · scan-queue
shared/contracts/             in-store-sales · cash-register · order-in-store · order-ticket
apps/core/src/features/
  in-store-sales/application/issue-in-store-voucher.ts
  in-store-sales/presentation/{api-routes.ts, sale-json.ts}        catalog, charge and people mapping, shared with the web routes
  in-store-sales/presentation/ticket-api-route.ts                  mounted under /api/orders
  cash-register/presentation/{api-routes.ts, register-json.ts}     refusal details and statuses, shared with the web routes
apps/mobile/src/features/
  in-store-sales/{domain,application,infrastructure,presentation}, composition.ts
  cash-register/{application,infrastructure,presentation}, composition.ts, ui-composition.ts
  tickets/{application,infrastructure,presentation}, composition.ts, ui-composition.ts
```

The mapping and status tables now inside the web routes move to `sale-json.ts` and `register-json.ts`; web routes and API routes call them, each with its envelope. `app.ts` mounts the routers after `requireApiCompany` and adds both prefixes to `no-store` and to the list with field errors. Mobile texts go in one `translations.ts` per feature, added to `src/i18n.ts`, in Spanish and Portuguese.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `in_store_sale_charged`, `in_store_sale_refused`, `register_closed` | info | Existing | Gain `surface` |
| `in_store_voucher_refused` | info | `inStoreSales.issueVoucher` | `companyId`, `userId`, `orderId`, `documentId`, `voucherKind`, `errorCode` |
| `in_store_api_response_invalid` | error | New routers | `route`, `errorCode` |
| `place_refused`, `order_ticket_failed`, `sale_document_issued`, `register_*` | as today | Existing | No change |

No scanned code, amount, name, document or motive is logged. The phone logs nothing.

## 14. Tests

Titles; each task writes its own. Mobile has no E2E and the web's happy path already has its own.

**Core, unit**

- `test("a voucher is issued with the digest previewed in the same request")`
- `test("a repeated voucher request answers the document already stored")`
- `test("a refused preview returns its own refusal when no document has that id")`
- `test("an order that is not an in-store sale has no voucher here")`
- `test("the in-store mark goes only to a client that asks for it")`

**Core, integration**

- `test("a sale charged through the api is paid, delivered and in the register")`
- `test("charging twice with the same order id records one sale")`
- `test("requesting the voucher twice at once numbers one document")`
- `test("a refusal carries its code, its text and its details")`
- `test("the scanned code finds a SKU before a label and only within the company")`
- `test("the web lookup ignores the QR of a label")`
- `test("a seller reads only the shift they just closed and never the list")`
- `test("without the feature every route refuses except the ticket")`
- `test("the ticket of an order that is not an in-store sale is not found")`
- The table of `route-permissions.integration.test.ts` gains the fifteen routes.

**Mobile, unit**

- `test("without connection nothing is kept or sent")`
- `test("a charge that cannot be kept is not sent")`
- `test("a lost answer ends as recorded when the sale is found")`
- `test("only not found until the end means not recorded")`
- `test("the kept charge is deleted after its voucher ends, whatever the outcome")`
- `test("a refused charge keeps its ids and is overwritten on confirming again")`
- `test("a resumed charge requests its voucher with the kept document id")`
- `test("a hundred lines are kept in parts and read back equal")`
- `test("a write cut in the middle leaves the previous charge readable")`
- `test("another account does not see the kept charge")`
- `test("unreadable parts still verify the sale by its id")`
- `test("a code in view for ten seconds counts once")`
- `test("a code out of view for more than a second counts again")`
- `test("two codes in the frame count none until one leaves")`
- `test("a UPC is asked with its leading zero only when it is unknown")`
- `test("a cancelled ticket opens nothing")`
- `test("closing the print screen is not a failure")`
- `test("an expense without an answer is looked for before another one")`

**Mobile, screens (React Native Testing Library)**

- `test("a sale paid with S/ 100 shows its change and one charge is sent")`
- `test("a closed register shows its form over the same sale")`
- `test("short stock returns to the sale and marks the line")`
- `test("leaving a sale with products asks first")`
- `test("a notice during an unanswered charge asks the question of the charge")`
- `test("the expected cash that changed keeps the counted amount")`
- `test("a register that cannot be read is not shown as closed")`
- `test("an in-store order offers its ticket and the copy link")`
- `test("home shows the rows with the feature and the permission")`

**Manual, on an Android phone or emulator with the new APK:** criteria 13, 15, 20–24, 26, 37–39 and 43; reading an EAN-13, a UPC-A, a Code 128 and a Yoyos label; whether the share sheet offers printing; light and dark; Portuguese. The camera and a real printer need a physical phone. iPhone behavior of the camera, print and share is not checked, because the app is delivered only as an Android APK today.

## 15. Limits and checks during implementation

- **First step of task 6:** build the app with the patched `expo-camera` and see two codes of one image arrive. If it cannot be compiled from source, the task stops and says so; the frame rule is not weakened.
- Initial values, all constants in one place per feature: 250 ms, 1,000 ms and 100 ms of the frame; 10 s and 2 s of the verification; 15 s of the other requests; 1,900 bytes per part.
- A code the camera cannot focus for more than 1 s while in view counts again. Accepted: the card shows the units with **−**.
- `POST` bodies stay within the 100 kB of the API: 100 lines take about 10 kB.
- Web screens and page routes: same requests, same answers. Their current tests pass without changing what they expect.
- Before merging: the installed app of version 1.1 opens an in-store sale from «Pedidos» against the new core.
- Permanent documents that change with the delivery: `docs/cash-register.md`, `docs/electronic-invoicing.md`, `docs/orders.md`, and the two drafts are deleted.

## 16. Implementation plan

### Order and parallelism

Six tasks in three waves.

| Wave | Tasks | Starts when |
| --- | --- | --- |
| 1 | 1. API, contracts and shared logic | Now |
| 2 | 2. «Caja» · 3. Ticket · 4. Building the sale | Task 1 is merged; the three run in parallel |
| 3 | 5. Charging and recovering · 6. Scanning | Tasks 2, 3 and 4 are merged for 5; task 4 for 6. They run in parallel |

**Why not fewer:** task 1 frees the three of wave 2. «Caja», the ticket and the sale are different folders and flows, and together would pass 3,500 lines. Building the sale and charging it are one screen flow of about 2,900 lines, so it is split where the money starts. Scanning is a native integration with its own risk and runs beside the charge.

**Shared files:** `src/i18n.ts`, `(tabs)/index.tsx`, `root-stack.tsx` and `app.config.js` are touched by more than one task, in separate lines. Only tasks 3 and 6 change `package.json`, in different waves.

### Task 1. The app can sell and run the register through the API

- **Scope:** sections 5 (core), 6, 8 and 13. Contracts, shared logic with its tests, routers, voucher use case, scanned code lookup, in-store mark, ticket route. The web imports from the new places.
- **Out of scope:** any mobile file; any change in what the web shows or sends.
- **Acceptance criteria:**
  - With an open shift, `POST /api/in-store-sales` for S/ 94.00 answers 201 with its number; the order is paid, delivered and in the shift; repeating it answers 409 `ORDER_ALREADY_EXISTS` and there is one order.
  - Two voucher requests with the same `documentId` leave one boleta with one number.
  - `GET /codes` with the value of a Yoyos label answers its variant; the web's lookup answers `null` for it.
  - Without `x-order-in-store`, the aggregate of an in-store sale is identical to today's.
  - An «Almacenero» gets 403 in the fifteen routes; a seller, in the shift list and in voiding an expense.
  - The tests of the web's «Venta en tienda» and «Caja» pass with only their imports changed.
- **Tests:** core unit and integration of section 14, and the moved ones.
- **Files:** modifies `apps/core/src/app.ts`, `in-store-sales/{composition.ts,presentation/*}`, `cash-register/{composition.ts,presentation/*}`, `products/{composition.ts,infrastructure/order-stock.ts}`, `orders/presentation/{order-json,api-routes,order-delivery-routes,order-items-routes,order-review-routes,message-undo-routes}.ts`, `app/routes/order-detail.tsx` (passes `inStore: false`), the eight web routes, `shared/contracts/{orders,registration}.ts`, `route-permissions.integration.test.ts`; creates the files of section 12 in `shared/` and `apps/core`. Pattern: `dispatch-labels/presentation/api-routes.ts`.
- **Expected size:** about 1,400 lines, plus some 700 moved.
- **Review:** own — money, permissions, voucher idempotency and the web–mobile contract.
- **Depends on:** nothing.

### Task 2. The seller runs «Caja» in the app

- **Scope:** 10.2, `LeaveGuardProvider` with its use in `notice-opener.tsx` (10.6), `useFeature`, the «Caja» row in Inicio, opening, summary, expenses, voiding, closing, earlier shifts. `ui-composition.ts` exports `OpenRegisterForm` and the register read for task 5.
- **Out of scope:** the sale screen; the row «Venta en tienda».
- **Acceptance criteria:** 28 to 33, 35 and 36; 1 for the «Caja» row; opened with `?branchId=`, the branch cannot be changed.
- **Tests:** the expense, expected cash, unreadable register and home titles of section 14.
- **Files:** creates `src/features/cash-register/**`, `src/app/cash-register/**`, `src/components/leave-guard.tsx`; modifies `src/composition/notice-opener.tsx`, `src/app/_layout.tsx`, `src/app/(tabs)/index.tsx`, `src/components/root-stack.tsx`, `src/features/users/presentation/use-can.tsx`, `src/i18n.ts`. Pattern: `products/presentation` for the stock movements list and its infrastructure for the client.
- **Expected size:** about 1,500 lines.
- **Review:** own — cash amounts and repeated writes.
- **Depends on:** 1.

### Task 3. The seller prints or shares the ticket from the order

- **Scope:** 10.5, the header `x-order-in-store` in the mobile order client, the button in the order detail, `expo-print` and `expo-sharing`, version 1.2 and version code 13.
- **Out of scope:** the charged sale, which task 5 connects; the label printing.
- **Acceptance criteria:** 38, 39, 41, 42 and 44; 37 from the order detail; a WhatsApp order keeps its two buttons.
- **Tests:** the cancelled ticket, closed print screen and in-store order titles.
- **Files:** creates `src/features/tickets/**`; modifies `orders/infrastructure/order-api.ts`, `orders/presentation/{order-detail-screen.tsx,order-detail-bar.ts,order-detail-link-actions.tsx}`, `apps/mobile/{package.json,app.json}`, `src/i18n.ts`. Pattern: `printing/infrastructure/temporary-documents.ts`.
- **Expected size:** about 600 lines.
- **Review:** own — it reads the new contract and hands a private file to other apps.
- **Depends on:** 1.

### Task 4. The seller builds a sale in the app

- **Scope:** 10.1 for the sale: provider, catalog in parts, search, categories, sizes and colors, lines, **Ver venta**, seller, customer, branch, notices without methods, reading again on return, leaving with products, the row «Venta en tienda». **Cobrar** calls `requestCharge()` of the provider, which waits for pending reads and in this task ends there. The provider holds the pending reads that task 6 feeds.
- **Out of scope:** opening the register, charging, camera.
- **Acceptance criteria:** 4, 5, 6 and 14; 15 for the sizes sheet and leaving; 17 for the branch line; 19 for the notice; 1 for its row.
- **Tests:** leaving with products, and home with its row.
- **Files:** creates `src/features/in-store-sales/**` except the charge and scan files, `src/app/in-store-sale/{_layout,index}.tsx`; modifies `src/app/(tabs)/index.tsx`, `src/components/root-stack.tsx`, `src/i18n.ts`. For leaving it uses only `usePreventRemove`; task 5 connects it to `LeaveGuardProvider`, which arrives in parallel. Pattern: `orders/presentation/new-order-screen.tsx` and the web's `sale-catalog.tsx`.
- **Expected size:** about 1,400 lines.
- **Review:** final.
- **Depends on:** 1.
- **Implementation notes:** on returning to the app, read the units again in one `GET /stock` with the distinct variants of the lines and of the products visible on screen, not of every part loaded, and split only above 200 ids. Draw the catalog in a virtualized two-column list, ask for the next part once at a time, and wait 250 ms after typing before searching, as the web does, aborting the previous search.

### Task 5. The seller charges, and no charge is lost or repeated

- **Scope:** 10.3, section 7 on the phone, charge screen with rows, cash and vouchers, charged sale with its ticket and **Ver pedido**, opening form over the sale, link to «Caja», guard of the sale and of the charge in doubt, notice in Inicio.
- **Out of scope:** camera; discounts.
- **Acceptance criteria:** 2, 3, 7 to 13, 16, 18, 34, 40, 43 and 47; 15 for the charge; 17 for the charge title; 19 for charging.
- **Tests:** the charge, kept charge and resumed charge titles; the screens of change, closed register, short stock and notice.
- **Files:** creates `src/features/in-store-sales/{domain/kept-charge,application/charge-sale,application/resume-charge,infrastructure/kept-charge-store}.ts` and its charge screens, `src/app/in-store-sale/{charge.tsx,order/[id].tsx}`; modifies the provider and screen of task 4, `src/app/(tabs)/index.tsx`. Pattern: `orders/infrastructure/pending-addition-store.ts`.
- **Expected size:** about 1,500 lines.
- **Review:** own — money, idempotency and data kept on the phone.
- **Depends on:** 2, 3 and 4.
- **Implementation notes:** `GET /register` builds the whole summary of the shift. The sale reads it on opening, on returning from «Caja» or from the background and after `REGISTER_CLOSED`, not each time it regains focus from the charge, the camera or a sheet. Read the parts of the kept charge in parallel.

### Task 6. The seller scans products with the camera

- **Scope:** 10.4, the patch and its build from source, `expo-haptics`, permission text, scan button in the sale.
- **Out of scope:** Bluetooth readers, flashlight, sounds.
- **Acceptance criteria:** 20 to 27.
- **Tests:** the code in view, out of view, two codes and UPC titles.
- **Files:** creates `patches/expo-camera@57.0.6.patch`, `src/features/in-store-sales/{domain/frame-reads,application/look-up-scanned-code}.ts` and its scan screen, `src/app/in-store-sale/scan.tsx`; modifies `apps/mobile/{package.json,pnpm-workspace.yaml,app.config.js}` and the search bar of task 4. Pattern: the web's `use-scanner.ts` for the queue.
- **Expected size:** about 800 lines.
- **Review:** own — native integration with a patched library, and a wrong read charges another product.
- **Depends on:** 4.
- **Implementation notes:** the camera reports a code on almost every frame, and a tick runs every 100 ms. Keep `FrameState` in a ref and render only when a code is read or the «Apunta a un solo código.» state changes; stop the tick when no code is in view.

### Final verification

On the integration branch with the APK of all tasks: criteria 45 and 46 on every screen; `scripts/ci.sh` against `main`; the manual checks of section 14; one sale built with the camera, charged with a boleta, its ticket shared, and the register closed on the web with the same figures; the app closed right after **Confirmar cobro**; version 1.1 against the new core. Then the permanent documents of section 15 are updated and the drafts deleted. The pull request says that a new APK is needed.

## 17. Open items and questions

**Questions:** none. The product definition closed the three that changed the behavior, and what remained is technical and reversible.

**Decided unless objected**

1. The camera uses `expo-camera` with a small patch on Android. Each Expo upgrade must check the patch again; the alternative was four native packages more.
2. A new APK is needed, as version 1.2 (13).
3. A refused charge stays kept on the phone until it is charged or discarded. If the app is closed after a refusal, the sale comes back instead of being lost, and Inicio says there is a charge to review.
4. The logs of a charge and of a closing say whether they came from the web or the app, to check the product's hypothesis. The order does not store it.
5. The PDF shared with another app stays in Yoyos's private folder until the next ticket or the next start, because the other app may still be reading it.
6. Two labels of the same product in the frame count as one code.
7. A cancelled in-store sale keeps its ticket button, as on the web.

**Deferred with risk, already accepted in the product definition:** a failed or unknown voucher is resolved only on the web; a sale not charged is lost if the phone closes the app; a kept charge stays unverified while the person has no access.
