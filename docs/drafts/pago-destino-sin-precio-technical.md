# Delivery paid at destination without a price: technical design

**Status:** design closed, pending implementation; the architecture review gate approved it in round 1 with no blockers and its suggestions are applied (the founder confirms in the pull request). 2026-12-14. Based on [pago-destino-sin-precio.md](pago-destino-sin-precio.md). Base: `pago-destino-sin-precio` at `703623ac` (main after PR #589).

## 1. Technical goal

A home or agency option with `deliveryPayment: "at_destination"` may have `price: null`. Quoting copies the null price into the rate. Assigning such a rate stores `deliveryCost: null` and `deliveryCharge: 0` on the order, so `total = itemsTotal + extraFeeCharge`. Every client that shows a delivery amount shows «Se paga en destino» when the price or cost is `null`. Core stays the only place that computes totals; the null travels through contracts as `null`, never as `0`.

```text
DeliveryOption.price: Money | null ──quote──▶ DeliveryRate.price: Money | null ──assign──▶ Order.deliveryCost: Money | null
  (null only with deliveryPayment = at_destination)                                       Order.deliveryCharge = 0
                                                                                          total = itemsTotal + extraFeeCharge
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Scope | One implementation task: migration, core (settings, quotation, assignment, order invariant, checkout projection), shared contracts, web (zone editor, checkout, order view, seller delivery form) and mobile (zone editor, new order, order delivery, order detail). |
| How «no price» is typed | `price: Money \| null` on the option, the rate and the resolved rate; `deliveryCost: Money \| null` on the order. `null` means «no price agreed». It is never `0` and never converted from or to `0`. |
| Why a nullable field and not a union | The price and `deliveryPayment` are already flat siblings in the option, rate, contracts, repositories and both editors; a `{ payment, price }` union would rewrite every reader for one rule. The rule «`null` only with `at_destination`» is enforced by the domain parser, the order invariant and database `CHECK`s. |
| Where the order records «no price» | `Order.deliveryCost = null`. The snapshot (`DeliveryPricing`) gains no field: the cost column already is the agreed price, and a second copy could disagree. |
| Charge rule | `deliveryChargeFor(cost, deliveryPayment, currency)` returns zero when the cost is `null` or the payment is `at_destination`, the cost otherwise. `setDelivery` refuses a `null` cost with a prepaid agreement (`INVALID_ORDER`). |
| `expectedPrice` | Becomes `Money \| null` in every rated assignment contract (seller assignment, order edit, checkout replace, complete order, mobile pending draft). `null` means the client saw no price. Store pickup keeps `expectedPrice` = 0. |
| Price gained or lost before confirming | A presence mismatch (rate or `expectedPrice` without price, option or resolved cost with one, or the reverse) is `RATE_UNAVAILABLE`; the client re-quotes, as it already does. Two prices that differ stay `TOTAL_CHANGED` with `currentPrice`. Reason: `TOTAL_CHANGED` carries an amount and drives «El precio de la entrega cambió a S/ …», which has nothing to show for «no price»; the product asks for today's re-quote (buyer) and «rate no longer available» (seller). `currentPrice` stays `Money`. |
| Contract enforcement of the rule | Contracts carry the shape (`moneySchema.nullable()`); the rule «null only with at_destination» lives in the delivery-settings domain parser, the `CHECK`s and each editor's own validation. Reason: one rule in core, and a `refine` on a discriminated-union member would split the contract's error paths. |
| Rate order | Quotation: method (home first), priced before unpriced, price, option ID. Checkout agencies: priced before unpriced, price, agency name, courier name, agency ID. Deduplication: a priced choice beats an unpriced one; two unpriced choices fall to today's option-name tie-break. |
| Buyer `orderTotal` | Unchanged meaning and type (`Money`, never null): `previewOrderTotal` accepts a `null` price and adds nothing for it. |
| Presentation helper | Web gets one formatter for a delivery amount (`deliveryAmountText(price: Money \| null, …)`) used by every web surface; mobile gets its own in its presentation layer. Both return «Se paga en destino» for `null` and keep «Gratis»/«Entrega gratis» only for a prepaid 0. |
| Invoicing, assistants, sales, dispatch | No change: they read `deliveryCharge` (0 here) and never `deliveryCost`. |
| Contract compatibility | Contracts change in place (no customers in production). Installed mobile builds parse `price` and `deliveryCost` strictly and fail on a `null` until the new APK is installed; existing data has no `null`, so they keep working until a seller saves an option without a price. |
| Migration | `allow_delivery_without_price`: nullable `priceAmount` on options and rates, nullable `Order.deliveryCost`, three `CHECK`s. No data step: every stored row has a price. |
| Observability | No new log event; existing events do not log amounts. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Option and rate rows | `apps/core/prisma/schema.prisma` `DeliveryOption` (289), `DeliveryRate` (230) | `priceAmount Decimal` required, `priceCurrency`, `deliveryPayment`, extra fee columns; `CHECK`s `DeliveryOption_price_check`, `DeliveryRate_price_check` (`BETWEEN 0 AND …`) |
| Order amounts | `schema.prisma` `Order` (749-751) | `deliveryCost`, `deliveryCharge`, `extraFeeCharge` `Decimal @default(0)`; `CHECK Order_delivery_amounts_valid` in `20261214220903_add_delivery_extra_fee` |
| Option domain | `apps/core/src/features/delivery-settings/domain/delivery-zone.ts` (14, 25, 43, 93-97) | `price: Money`, parsed with `parseDeliveryPrice` |
| Quotation build and order | `delivery-settings/domain/quotation.ts` `applicableDeliveryOptions` (130-134), `buildQuotationWithRates` | Sorts by method, price, ID; copies price, payment and fee into the rate |
| Rate validation | `delivery-settings/domain/selected-delivery-rate.ts` (26, 53) | Price mismatch → `TOTAL_CHANGED` with `currentPrice: Money` |
| Cost resolution | `orders/application/resolve-delivery-selection.ts` (19-50) | `expectedPrice: Money`, returns `{ delivery, cost: Money }`, mismatch → `TOTAL_CHANGED` |
| Charge, invariant, preview | `orders/domain/order-state-machine.ts` `DeliveryPricing` (33), aggregate (81-84), invariant (233-238), `deliveryChargeFor` (359), `previewOrderTotal` (379), `setDelivery` (388-400) | `deliveryCost: Money`; charge = cost unless at destination |
| Unchanged-delivery check | `orders/domain/order-edit.ts` (36, 91-93) | Compares `deliveryCost` amount with `expectedPrice` |
| Checkout projection | `orders/domain/checkout.ts` (47, 69, 146); `orders/application/checkout.ts` (26, 70, 235) | `deliveryCost: Money`; replace carries `expectedPrice: Money` |
| Order repository | `orders/infrastructure/order-repository.ts` (133, 178, 472-478) | Reads and writes `deliveryCost` as a number |
| Use cases with `expectedPrice` | `set-delivery.ts` (15-42), `edit-order.ts` (62, 266), `create-complete-order.ts` (37), `orders/composition.ts` (399-402, 772-774) | `Money` |
| Buyer quotation | `delivery-settings/presentation/quotation-routes.ts` (78) | `orders.previewOrderTotal({ itemsTotal }, rate)` |
| Contracts | `shared/contracts/delivery-settings.ts` (61, 76), `quotations.ts` (18-32, `orderTotal: rateFields.price`), `orders.ts` (55, 162, 272), `order-checkout.ts` (37, 65) | `price`, `deliveryCost`, `expectedPrice` are `moneySchema` |
| Web zone editor | `apps/core/app/components/delivery-zones-section.tsx` (149 list price, form) | Price required; 0 → «Entrega gratis» |
| Web checkout | `app/checkout-agency-choices.ts` (`better`, `inOrder`, `buyerAgencyLabel`), `app/components/checkout-delivery-fields.tsx` (122, 165), `checkout-sections.tsx` (88), `paid-at-destination.tsx` (`destinationFeeOf`, `DestinationFeeSentence`) | Assume a numeric price |
| Web order view | `orders/presentation/order-view-state.ts` (316, 467-537: `expectedPriceOf` uses `null` for «incomplete»), `order-view.tsx`, `order-payments-panel.tsx`, `order-delivery-card.tsx` (53, 68), `saved-delivery-card.tsx` (57), `rated-delivery-form.tsx` (62) | Numeric price and cost |
| Web texts | `apps/core/app/locales.ts` (es 30-37, pt 763-770) | `deliveryZones.priceHint`, `paidAtDestinationHint`, `checkoutDelivery.kept`, `paidAtDestination.*` |
| Mobile settings | `apps/mobile/src/features/delivery-settings/application/{delivery-settings,quotation}.ts`, `infrastructure/{delivery-settings-api,quotation-api}.ts`, `presentation/delivery-zones-section.tsx`, `presentation/translations.ts` (`zonesPriceHint`, `optionPaidAtDestinationHint`, `zonesInvalid`) | `price: Money` |
| Mobile orders | `features/orders/domain/order-draft.ts` (64-72, 153), `domain/order-estimates.ts` (25-36), `infrastructure/order-api.ts` (52, 203-218), `application/order-operations.ts` (37, 295), `presentation/{delivery-fields,new-order-screen,order-delivery-form,order-delivery-screen,order-detail-screen}.tsx`, `presentation/{translations,order-detail-translations}.ts` | Numeric price, cost and `expectedPrice` |
| Invoicing, assistants, sales | `invoicing/domain/receipt-lines.ts`, `assistants/domain/*-projection.ts`, `orders/infrastructure/sales-summary-repository.ts` | Read `deliveryCharge` only; unchanged |

## 4. Gaps this design closes

1. An option cannot be stored without a price (§6, §7, §8).
2. Rates and orders cannot carry «no price» (§6, §7).
3. The charge rule, the invariant and `previewOrderTotal` assume a cost (§5, §6).
4. `expectedPrice` cannot say «I saw no price», and a price appearing or disappearing has no defined error (§5, §8).
5. Rate order and agency deduplication compare amounts that may be absent (§5, §12).
6. Every screen formats a number where «Se paga en destino» goes (§10, §12).
7. Zone editors require the price and show the old hints (§10, §12).

## 5. Use cases

No new use case. Changed ones:

- **`saveDeliveryZones`** (delivery-settings): `parseDeliveryZones` reads `price` as `null` or money. `null` with `deliveryPayment: "prepaid"` → `INVALID_DELIVERY_OPTION`, `field: "price"`, `optionIndex`. `prepareDeliveryZones` and the repository copy the nullable price.
- **`createQuotation`** (delivery-settings): `applicableDeliveryOptions` sorts with `compareOptionalPrice` (priced first, then amount); `buildQuotationWithRates` copies the nullable price.
- **`validateSelectedDeliveryRate`** (delivery-settings domain): before the price comparison, `(rate.price === null) !== (option.price === null)` → `RATE_UNAVAILABLE`. Both `null` passes. Both priced keeps today's `TOTAL_CHANGED`. The currency check (`rate.price.currency !== configuration.currency`) stays and runs only when the price is not null; it is not removed. `ResolvedDeliveryRate.price` becomes `Money | null`.
- **`resolveRatedShippingCost`** (orders, `resolve-delivery-selection.ts`): `expectedPrice: Money | null`; validated with `validateDeliveryCost` only when not null. Presence mismatch between `expectedPrice` and the resolved cost → `RATE_UNAVAILABLE`; amount mismatch → `TOTAL_CHANGED`. The currency checks on the cost and on `expectedPrice` stay and run only on a non-null value. Output `{ delivery, cost: Money | null }`.
- **`setDelivery`** (orders domain, used by `set-delivery.ts`, `edit-order.ts`, `checkout.ts`, `create-complete-order.ts`): `SetDeliveryChange` carries `cost: Money | null`; `null` with a non-`at_destination` snapshot → `INVALID_ORDER`; `charge = deliveryChargeFor(cost, deliveryPaymentOf(details), order.total.currency)`.
- **`setDelivery`, `editOrder`, `confirmCheckout`, `createCompleteOrder`** (orders application): input `expectedPrice: Money | null` for rated deliveries; store pickup still requires 0. Their schemas (`checkout.ts:70`, `order-edit-schemas.ts:32`) follow the contracts.
- **`isUnchangedDelivery`** (`order-edit.ts`): compares `order.deliveryCost` with `expectedPrice` through `sameOptionalMoney` (both null, or same amount and currency).
- **`previewOrderTotal`** (orders domain): `rate.price: Money | null`; adds nothing for `null`.
- **`getCheckoutView`** (orders): carries `deliveryCost: Money | null`.

Store pickup, amendments (recipient, address, document) and extra fee rules are untouched: an amendment keeps the stored cost, including `null`.

## 6. Domain and typing

```ts
// delivery-settings/domain/delivery-zone.ts
type DeliveryOptionBase = Readonly<{ id; zoneId; name; enabled; price: Money | null; deliveryPayment: DeliveryPayment; extraFee: DeliveryExtraFee | null }>;
// parseDeliveryZones: price === null && deliveryPayment !== "at_destination" → INVALID_DELIVERY_OPTION (field "price")

// delivery-settings/domain/quotation.ts and selected-delivery-rate.ts
export type DeliveryRate = Readonly<{ /* existing fields */ price: Money | null }>;
type ResolvedRateBase = Readonly<{ /* existing fields */ price: Money | null }>;

// shared/money.ts (pure, used by core and both clients)
export function compareOptionalPrice(left: Money | null, right: Money | null): number; // priced < unpriced; then amount
export function sameOptionalMoney(left: Money | null, right: Money | null): boolean;

// orders/domain/order-state-machine.ts
export type OrderAggregate = Readonly<{ /* … */ deliveryCost: Money | null; deliveryCharge: Money; extraFeeCharge: Money }>;
export function deliveryChargeFor(cost: Money | null, deliveryPayment: DeliveryPayment | null, currency: Currency): Money;
export function previewOrderTotal(order: Readonly<{ itemsTotal: Money }>,
  rate: Readonly<{ price: Money | null; deliveryPayment: DeliveryPayment; extraFee: DeliveryExtraFee | null }>): Result<Money, OrderDomainError>;
```

- No new type. `Money | null` follows the guide (unknown data is `null`, never `0`); the two helpers exist because the null comparison is needed in core (sort, equality) and in the web checkout (agency order), and a copy per place would drift.
- Order invariant (233-238) adds: `deliveryCost === null` ⇒ the delivery is home or agency, `deliveryPaymentOf(delivery) === "at_destination"` and `deliveryCharge = 0`. The existing rules read the cost only when it is not null (`delivery === null ⇒ cost = 0`, `charge ∈ {0, cost}`). Store pickup keeps cost 0.
- Stored rows with `priceAmount = null` and `deliveryPayment = "prepaid"` parse as `INVALID_STORED_DATA` (the `CHECK` prevents them; the parser does not trust it).

| Layer | Types and authority |
| --- | --- |
| delivery-settings domain | Decides when a price may be `null`; sorts and validates rates with it |
| orders domain | Decides the charge and the total; invariant guards `null` cost |
| Contracts | Carry `null`; never compute |
| Web, mobile | Format `null` as «Se paga en destino»; validate the editor rule before saving; estimates add nothing for `null` |

## 7. Persistence

Migration `allow_delivery_without_price`, generated with the Prisma CLI and edited for the `CHECK`s (`.agents/skills/database-migrations/SKILL.md`, `SET lock_timeout` as earlier migrations):

- `DeliveryOption.priceAmount Decimal?` and `DeliveryRate.priceAmount Decimal?` (`priceCurrency` stays required: the currency is the company's even without an amount). The existing `*_price_check` stay (a `NULL` passes them). New `DeliveryOption_price_required CHECK ("priceAmount" IS NOT NULL OR "deliveryPayment" = 'at_destination')` and the same `DeliveryRate_price_required`.
- `Order.deliveryCost Decimal? @default(0)`. `Order_delivery_amounts_valid` is dropped and recreated: `("deliveryCost" IS NULL OR "deliveryCost" >= 0) AND "deliveryCharge" >= 0 AND "extraFeeCharge" >= 0 AND ("deliveryCharge" = 0 OR ("deliveryCost" IS NOT NULL AND "deliveryCharge" = "deliveryCost")) AND "total" = "itemsTotal" + "deliveryCharge" + "extraFeeCharge"`. The explicit `IS NOT NULL` matters: `"deliveryCharge" = NULL` is `NULL`, which a `CHECK` accepts.
- `Order_delivery_cost_presence CHECK ("deliveryCost" IS NOT NULL OR COALESCE("delivery"->'pricing'->>'deliveryPayment' = 'at_destination', false))`: a null cost only on a rated snapshot paid at destination (no delivery and store pickup have no `pricing`, so the comparison is `NULL`, which a `CHECK` accepts; the `COALESCE` makes them fail it). It mirrors the domain invariant as the option and rate `CHECK`s do, and costs one scan of demo data.
- `priceCurrency` of an unpriced row is the company currency: `writeDeliveryZones` writes the configuration currency (`countryCurrencies` of the company, already loaded for parsing) for every option, and `insertQuotationWithRates` gains a `currency: Currency` parameter (the quotation's `configuration.currency`, passed by `createQuotation`) written for every rate. The rate keeps no `currency` field and `priceCurrency` stays `NOT NULL`; reading an unpriced row ignores it beyond the existing `isCurrency` check.
- `DROP NOT NULL` rewrites nothing; recreating the `CHECK`s scans the three tables, which hold demo data only.
- No data step, no new index, table or policy; all three tables already carry `companyId` and row-level isolation.
- Repositories: `delivery-zones-repository.ts`, `quotation-repository.ts` and `order-repository.ts` map `null` ↔ `null` (never `?? 0`) and validate rows with their existing Zod row schemas made nullable.

## 8. Contracts between applications

| Contract | Change |
| --- | --- |
| `shared/contracts/delivery-settings.ts` | `optionFields.price` and `optionInputFields.price`: `moneySchema.nullable()` |
| `shared/contracts/quotations.ts` | `rateFields.price`: nullable. `buyerRateFields.orderTotal` becomes its own non-null money schema (today it reuses `rateFields.price`) |
| `shared/contracts/orders.ts` | `setRatedOrderDeliverySchema.expectedPrice`: nullable; aggregate `deliveryCost`: nullable. `currentPrice` unchanged |
| `shared/contracts/order-checkout.ts` | Replace `expectedPrice`: nullable; `publicCheckoutSchema.deliveryCost`: nullable |
| Order edit schema (`orders/presentation/order-edit-schemas.ts`, web only) | Replace `expectedPrice`: nullable |

No new error code or HTTP status. A presence mismatch answers today's `409 RATE_UNAVAILABLE`. Core answers `400` with `field: "price"` for a prepaid option without price. Contract tests in `shared/contracts/*.test.mjs` add the `null` cases.

## 9. Events and cross-feature integration

None. Orders keeps consuming delivery-settings through `resolveSelectedDeliveryRate` and exposes `previewOrderTotal` to the quotation route; only types widen.

## 10. Mobile

| File | Change |
| --- | --- |
| `delivery-settings/application/delivery-settings.ts`, `application/quotation.ts` | `price: Money \| null` |
| `delivery-settings/infrastructure/delivery-settings-api.ts`, `quotation-api.ts` | Parse with the shared contracts; map `null` to `null` |
| `delivery-settings/presentation/delivery-zones-section.tsx` | Form: empty price valid only while the option's «Pago en destino» is on; required mark follows the switch; error `zonesPriceRequired` under the field plus `zonesInvalid` near **Guardar zona**; empty price is sent as `null`; turning the switch off touches no price. Summary line: «Shalom · Agencia · Se paga en destino» |
| `delivery-settings/presentation/translations.ts` | `zonesPriceHint`, `optionPaidAtDestinationHint`, `zonesInvalid` changed; `zonesPriceRequired`, `zonesUnpriced` added (es and pt) |
| `orders/domain/order-draft.ts` | Rated `expectedPrice` nullable; the refine keeps store = 0; `null` adds nothing in the draft total (153). Stored pending drafts keep parsing (a widening) |
| `orders/domain/order-estimates.ts` | `estimatedDeliveryCharge(price: Money \| null, …)` returns zero for `null` |
| `orders/infrastructure/order-api.ts` | Response check: `deliveryCost` equals `expectedPrice` through `sameOptionalMoney`; `deliveryCharge` is 0 when the cost is `null` or the pricing is at destination |
| `orders/application/order-operations.ts` | Carries `expectedPrice: Money \| null`; `RATE_UNAVAILABLE` handling unchanged |
| `orders/presentation/delivery-fields.tsx`, `order-delivery-form.ts`, `order-delivery-screen.tsx`, `new-order-screen.tsx` | Rate labels «Se paga en destino» for `null`; estimated total adds nothing; selected rate kept as an object so «no rate chosen» never reads as «rate without price» |
| `orders/presentation/order-detail-screen.tsx` | The three places that format `deliveryCost` (delivery money row around 699, delivery summary line around 794 with `orderDeliveryAtDestination`, delivery section line around 841 with `orderDeliveryCost`) show «Se paga en destino» / «Entrega: Se paga en destino» for `null`; totals unchanged (they come from core) |
| `orders/presentation/translations.ts`, `order-detail-translations.ts` | `orderDeliveryUnpriced` «Entrega: Se paga en destino», `deliveryUnpriced` «Se paga en destino» (es and pt) |

No SQLite migration and no new sync rule.

## 11. Transactions and concurrency

Unchanged. Zone saves keep the optimistic `expectedVersion`; assignment keeps the delivery settings lock held until the order row is written, so the presence check in `validateSelectedDeliveryRate` and the write see the same option. Two buyers or a buyer and a seller racing a price change resolve as today: the loser gets `RATE_UNAVAILABLE` or `TOTAL_CHANGED` and re-quotes.

## 12. Code organization

| File | Change |
| --- | --- |
| `apps/core/prisma/schema.prisma`, `prisma/migrations/<ts>_allow_delivery_without_price/migration.sql` | §7 |
| `shared/money.ts`, `shared/money.test.mjs` | `compareOptionalPrice` (built on `compare`, a currency mismatch sorts as equal, as the quotation sort does today), `sameOptionalMoney` |
| `shared/contracts/{delivery-settings,quotations,orders,order-checkout}.ts` (+ `.test.mjs`) | §8 |
| `delivery-settings/domain/{delivery-zone,quotation,selected-delivery-rate}.ts` | §5, §6 |
| `delivery-settings/infrastructure/{delivery-zones-repository,quotation-repository}.ts`, `delivery-settings/application/create-quotation.ts` | Nullable price; `priceCurrency` from the company currency (§7); `insertQuotationWithRates(quotation, currency)` |
| `delivery-settings/presentation/{zones-response,quotation-routes}.ts` | Project `null` |
| `orders/domain/{order-state-machine,order-edit,checkout}.ts` | §5, §6 |
| `orders/application/{resolve-delivery-selection,set-delivery,edit-order,checkout,create-complete-order}.ts`, `orders/composition.ts` | `expectedPrice` and `cost` nullable |
| `orders/infrastructure/order-repository.ts` | Nullable `deliveryCost` |
| `orders/presentation/{api-routes,order-edit-schemas}.ts` | Nullable `expectedPrice`, projection |
| `apps/core/app/delivery-amount.ts` (new) | `deliveryAmountText(price: Money \| null, deliveryPayment, t, language)`: «Se paga en destino» for `null`, «Gratis» only for prepaid 0, the amount otherwise. Reason: seven web surfaces format the same thing |
| `app/components/delivery-zones-section.tsx` | Editor rule and texts as in mobile; list amount column «Se paga en destino» without the «· Pago en destino» mark |
| `app/checkout-agency-choices.ts` | `better` and `inOrder` with `compareOptionalPrice` |
| `app/components/checkout-agency-destination.tsx` | Its `amount: (price: Money, …)` callback takes `Money \| null` and formats through `deliveryAmountText`, so an agency entry never formats `null` as an amount |
| `app/routes/checkout.tsx`, `app/routes/order-detail.tsx`, `app/routes/order-new.tsx` | Forward `expectedPrice: Money \| null` |
| `app/components/checkout-delivery-fields.tsx` | Rate and agency labels through `deliveryAmountText`; kept notice `checkoutDelivery.keptUnpriced` when the saved `deliveryCost` is `null` |
| `app/components/checkout-sections.tsx` | Summary «Entrega» «Se paga en destino» in the secondary text color, no mark under the label |
| `app/components/paid-at-destination.tsx` | `destinationDeliveryOf(checkout): { kind: "priced"; amount: Money } \| { kind: "unpriced" } \| null` replaces `destinationFeeOf`; `DestinationFeeSentence` renders the unpriced sentences («La entrega se paga en destino.», and with a fee at destination «… También se paga en destino: Embalaje S/ 5.00.»); priced sentences unchanged |
| `orders/presentation/{order-view-state,order-view,order-payments-panel,order-delivery-card,saved-delivery-card,rated-delivery-form,checkout-closing-card,buyer-payment-content}.tsx/ts` | `null` cost and price through `deliveryAmountText`; `expectedPriceOf` distinguishes «no rate chosen» (incomplete) from «chosen rate without price» (`null`); «Pago» panel row without the mark |
| `app/locales.ts` | es and pt: `deliveryZones.priceHint`, `deliveryZones.paidAtDestinationHint` changed; `deliveryZones.priceRequired`, `paidAtDestination.unpriced`, `paidAtDestination.unpricedSentence`, `paidAtDestination.unpricedWithExtraFee`, `checkoutDelivery.keptUnpriced` added |
| `orders/presentation/order-1042.fixture.ts`, `store-appearance/presentation/preview-fixtures.ts` | Types only |

No `index.ts`; nothing new in compositions.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| (none new) | | | |

`buyer_quotation_created` and the existing assignment and save logs are unchanged; they never log prices, so `null` needs nothing. Never logged: prices, costs, totals, `orderId`.

## 14. Tests

**Shared (`node --test`)**
- `test("compareOptionalPrice puts every price before no price and orders prices by amount")`
- `test("sameOptionalMoney treats two nulls as equal and a null and S/ 0.00 as different")`
- `test("option, rate, order and checkout contracts accept a null price or cost and reject a missing one")`
- `test("buyer rate orderTotal rejects null")`

**Core unit**
- `test("saves an at-destination option without a price")`
- `test("rejects a prepaid option without a price with field price")`
- `test("keeps S/ 0.00 as a price for prepaid and at-destination options")`
- `test("orders quotation rates by method, priced before unpriced, price and id")`
- `test("copies a null price into the rate")`
- `test("rejects a rate without price when the option now has a price as RATE_UNAVAILABLE")`
- `test("rejects a priced rate when the option lost its price as RATE_UNAVAILABLE")`
- `test("rejects an expectedPrice that differs in presence from the resolved cost as RATE_UNAVAILABLE")`
- `test("keeps TOTAL_CHANGED with currentPrice when two prices differ")`
- `test("assigns a delivery without price with null cost, zero charge and total of items plus prepaid extra fee")`
- `test("rejects a null cost on a prepaid delivery as INVALID_ORDER")`
- `test("rejects an order with null cost and a non-zero delivery charge")`
- `test("previewOrderTotal adds nothing for a rate without price")`
- `test("treats an unchanged delivery without price as unchanged when expectedPrice is null")`
- `test("keeps a null cost when the recipient is amended")`

**Core integration**
- `test("stores and reads an option and a rate without price")`
- `test("database refuses a prepaid option or rate without price")`
- `test("database refuses an order with null cost and a delivery charge")`
- `test("PUT delivery zones answers 400 field price for a prepaid option without price")`
- `test("buyer quotation lists the unpriced rate after priced ones with orderTotal equal to items")`
- `test("checkout confirms an agency without price and stores null cost and total of items")`
- `test("checkout refuses confirming after the option gained a price and re-quotes at the new price")`
- `test("checkout confirms an agency in a priced and an unpriced option with the priced rate and stores cost 12.00")`
- `test("database refuses a null cost on store pickup or a prepaid snapshot")`
- `test("quotation stores the company currency for an unpriced rate")`
- `test("seller assignment with expectedPrice null stores the delivery without price")`
- `test("order keeps null cost after the option gets a price")`
- `test("receipt has no delivery line and assistants report zero delivery charge for a delivery without price")`

**Web unit (Vitest, jsdom)**
- `test("deliveryAmountText shows Se paga en destino for null and Gratis only for a prepaid zero")`
- `test("agencyChoices lists unpriced agencies after priced ones by agency then courier name")`
- `test("agencyChoices keeps the priced option when an agency is in a priced and an unpriced option")`
- `test("zone editor saves an empty price while Pago en destino is on")`
- `test("zone editor marks the empty price and shows the zone message when Pago en destino is off")`
- `test("zone editor shows the required mark only while Pago en destino is off")`
- `test("zone list shows Se paga en destino without the Pago en destino mark")`
- `test("checkout summary shows Se paga en destino and the core total")`
- `test("closing sentence for an unpriced delivery with a prepaid fee is only La entrega se paga en destino")`
- `test("closing sentence for an unpriced delivery with a fee at destination keeps the fee in its own sentence")`
- `test("kept delivery without price shows the kept-unpriced notice")`
- `test("order view and Pago panel show Se paga en destino and add nothing to the estimate")`
- `test("rated delivery form sends expectedPrice null for a rate without price")`
- `test("checkout texts in Portuguese show Paga-se no destino")`

**Web E2E (happy path)**
- `test("buyer confirms an agency without price, pays and sees La entrega se paga en destino")` in `tests/e2e/checkout.spec.ts`.

**Mobile (Jest, RNTL)**
- `test("zone editor saves an empty price with Pago en destino on")`
- `test("zone editor marks the second option's empty price and shows the zone message when Pago en destino is off")`
- `test("zone summary shows Agencia · Se paga en destino")`
- `test("new order rate list shows Se paga en destino and the estimate adds nothing")`
- `test("order api accepts a response with null cost for expectedPrice null")`
- `test("pending draft with expectedPrice null parses and syncs")`
- `test("order detail shows Entrega: Se paga en destino")`

**Manual checks**
- Emulator: zone editor with an empty price, assignment from the order and the detail screen.
- Web: checkout of Pedido #1042 in Spanish and Portuguese with an unpriced agency, with prepaid and at-destination fees; boleta without «Entrega».

## 15. Limits and checks during implementation

- Out: recording what the courier charged, price ranges, cash on delivery, store pickup (product draft).
- Check that no reader of `deliveryCost` remains that assumes a number (`grep deliveryCost` in core, web, mobile); invoicing, assistants and sales must keep reading `deliveryCharge` only.
- Check the web order view draft: today `ratePrice: null` means «no rate chosen»; it must not be reused for «rate without price».
- Installed mobile builds break on the first `null`; ship the APK with the change.
- The obsolete `docs/drafts/pago-en-destino-technical.md` describes the merged feature; it is not part of this task.

## 16. Implementation plan

### Order and parallelism

Wave 1: T1. One task, and why not more: the change widens shared contracts (`price`, `deliveryCost`, `expectedPrice`), and CI typechecks core, web and mobile on any `shared/` change, so a contract or core task could not merge without also adapting both clients; a split would leave web or mobile blocked on it with no parallel gain. The estimate is about 1,400 lines with tests, under the split threshold.

### T1. Delivery without a price, from the zone editor to the order

**Scope:** §5 to §12: migration, delivery-settings domain and repositories, shared helpers and contracts, orders domain, use cases and repository, web zone editor, checkout, order view and seller delivery form, mobile zone editor and order screens, texts in es and pt.
**Out of scope:** recording the courier's actual charge, price ranges, cash on delivery, store pickup, labels and exports, invoicing/assistants/sales code (they already read `deliveryCharge`), permanent docs (promoted on merge).
**Acceptance criteria:** the 17 criteria of [the product draft](pago-destino-sin-precio.md#acceptance-criteria), among them:
1. Saving «Provincias» with an agency option «Shalom», «Pago en destino» on and an empty price stores `priceAmount = NULL`; the list shows «Se paga en destino» on web and mobile.
2. Turning «Pago en destino» off with the price empty saves nothing and shows «Escribe la tarifa. Solo puede quedar vacía con pago en destino.» and the zone message; a direct `PUT` gets `400` with `field: "price"`.
3. Pedido #1042 (items S/ 89.90) confirmed with an unpriced agency stores `deliveryCost = NULL`, `deliveryCharge = 0`, `total = 89.90`; with a prepaid fee «Embalaje» S/ 5.00 the total is 94.90.
4. Setting S/ 15.00 on the option while the checkout is open makes the confirmation answer `RATE_UNAVAILABLE`, the checkout re-quotes and shows S/ 15.00 with the mark; Pedido #1042 already assigned keeps `deliveryCost = NULL`.
5. Rates «Olva» S/ 10.00 and «Reparto Arequipa» without price come in that order; agencies without price follow priced ones by agency name.
6. Every test title in §14 is green.
**Files:** modifies the files in §7, §10 and §12, including `app/components/checkout-agency-destination.tsx`, `app/routes/{checkout,order-detail,order-new}.tsx`, `delivery-settings/application/create-quotation.ts` and the three `deliveryCost` spots of mobile `order-detail-screen.tsx`; creates `prisma/migrations/<ts>_allow_delivery_without_price/migration.sql` and `apps/core/app/delivery-amount.ts`; pattern to follow: the extra fee commits of PR #589 (option, rate, order column, contracts, editors) and `app/components/paid-at-destination.tsx`.
**Review:** own — money (charge, total and invariant), a web–mobile contract and a migration that relaxes `CHECK`s on orders.
**Depends on:** nothing.

### Final verification

Emulator: zone editor with an empty price, order assignment and detail. Web: checkout of an unpriced agency in es and pt, with prepaid and at-destination fees, closing sentence, order view and «Pago» panel, boleta without «Entrega». Results go in the pull request description.

## Questions decided by the review gate

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| Technical questions for the founder | None were raised: the design gate approved round 1 with no blockers and no questions. | Reviewer (architecture gate, round 1) | Every product rule maps to a use case, a test and T1; the product questions were already decided by the product gate ([product draft](pago-destino-sin-precio.md#questions-decided-by-the-review-gate)). | — |
| Where `priceCurrency` comes from for an unpriced row | The company currency, passed to both repositories; no `currency` field on the rate, the column stays `NOT NULL`. | Reviewer (architecture gate, round 1, suggestion) | Avoids a nullable currency or an invented default. | Nullable `priceCurrency`; a `currency` field on the rate. |
| Should the order table enforce «null cost only at destination» | Yes, with `Order_delivery_cost_presence`. | Reviewer (architecture gate, round 1, suggestion) | Cheap, and mirrors the option and rate `CHECK`s. | Relying on the domain invariant alone. |

## Deferred items

None with real risk of loss, duplication or blocking. Improvements only: recording the courier's actual charge and price ranges (product triggers in the product draft).

## Decided unless objected

- «No price» is `null` on the option and rate price and on `Order.deliveryCost`; the snapshot gains no field.
- A price appearing or disappearing before confirming answers `RATE_UNAVAILABLE` (re-quote); two different prices keep `TOTAL_CHANGED`.
- `expectedPrice: null` means the client saw no price; store pickup keeps 0.
- The rule «no price only with Pago en destino» lives in the domain parser and database `CHECK`s; contracts only allow `null`.
- One task for core, web and mobile, with its own review.
- Unpriced option and rate rows store the company currency in `priceCurrency`; the order table refuses a null cost outside a rated snapshot paid at destination.
- No migration data step and no new log event.
