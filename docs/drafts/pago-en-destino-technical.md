# Delivery paid at destination: technical design

**Status:** design closed, pending implementation. Input: founder description (2026-12-14), no product draft: a delivery option (home or agency) can be marked «Pago en destino»; an order with that option keeps its delivery cost but its total excludes it, because the buyer pays the courier on delivery or pickup. Base: `main` at `1dd814d9`.

## 1. Technical goal

A zone option carries `deliveryPayment: "prepaid" | "at_destination"`. Quoting copies the delivery payment into each rate. Assigning a rate with the delivery payment stores the delivery payment in the order's delivery snapshot, keeps `deliveryCost` = rate price and sets `deliveryCharge` = 0, so `total = itemsTotal`. Every reader that shows the delivery shows the cost with a «Pago en destino» icon, never «Gratis». The checkout never computes a total in the browser: before confirming, each buyer rate carries the order total core computes for it; after confirming, the checkout reads the stored total. After the buyer pays (closing screen and paid state), the checkout says the delivery costs the fee and is paid at destination. Invoicing, assistants and sales totals keep reading `deliveryCharge` and therefore leave the fee out, which is correct: the business never collects it.

```text
DeliveryOption.deliveryPayment ──quote──▶ DeliveryRate.deliveryPayment ──assign──▶ Order.delivery.pricing.deliveryPayment
                                                                                      Order.deliveryCost = price
                                                                                      Order.deliveryCharge = 0
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Scope | One implementation task covering core (settings, quotation, assignment, order view, checkout) and mobile (zone editor, order assignment and detail). |
| Where the delivery payment lives | On the option, next to its price. Not on the zone (a zone can mix «Shalom pago en destino» with a prepaid home option) and not per order (the seller would have to remember it each time). |
| Methods | Home and agency (founder, 2026-12-14). Store pickup has no price and no delivery payment. |
| Name | `deliveryPayment: "prepaid" | "at_destination"` in types, contracts, columns and JSON; the order states which agreement it has. Visible text «Pago en destino». It is a general concept, no courier name. |
| Snapshot | The delivery payment is copied into the rate and into the order's `DeliveryPricing`. Reason: what was agreed with the buyer must not change if the seller toggles the option later ([Delivery](../delivery.md#assigning-delivery-to-an-order), guide 6.6). |
| Charge rule | `setDelivery` computes `charge = deliveryPayment === "at_destination" ? 0 : cost`. The order invariant gains `deliveryPayment = "at_destination" ⇒ deliveryCharge = 0`; the existing `deliveryCharge ∈ {0, deliveryCost}` rule stays. |
| `expectedPrice` | Keeps meaning the rate price (the cost) in every assignment and edit contract. Its comparisons move from `deliveryCharge` to `deliveryCost` where they assumed charge = price. |
| Delivery payment changed after quoting | A rate whose delivery payment differs from the option's current delivery payment is `RATE_UNAVAILABLE`; the client re-quotes, as it already does. No new error code. |
| Option price | Any non-negative price, as today. Assumption: the seller enters the courier fee they quote to buyers. |
| Checkout total before confirming | Core computes it. The buyer quotation (the one authorized by `orderId`) returns `orderTotal` per rate, computed by the orders domain with the same charge rule as `setDelivery`; the browser shows it and never adds amounts. This replaces today's browser sum in `checkoutTotal` for every rate, not only at-destination ones. Reason: one source of truth for the total (founder, 2026-12-14). |
| How the fee is shown | Seller and buyer «Entrega» rows show the cost (S/ 12.00) with a «Pago en destino» icon (design system icon plus accessible label «Pago en destino»), not added to the total. |
| After paying | The checkout closing screen («Recibimos tu comprobante») and the paid state add one plain sentence: «La entrega cuesta S/ 12.00 y se paga en destino.» Only for a paid-at-destination delivery. |
| Buyer sees the fee | The public checkout carries the order's `deliveryCost` (replacing `deliveryCharge`, which no checkout screen needs once the total comes from core) and the snapshot's `pricing.deliveryPayment`. The «Entrega» row shows the cost; when the agreement is `at_destination` it adds the icon and the closing and paid screens add the sentence. The obsolete absorbed-cost orders are development data only (no customers), so showing the cost leaks nothing. |
| Invoicing | No change: the «Entrega» line appears only when `deliveryCharge > 0`, so a paid-at-destination fee is never invoiced by the business. |
| Assistants and sales | No change: `entrega_cobrada` and «Envíos» read `deliveryCharge`, the money the business collects. |
| Courier exports and labels | Out of scope. Labels carry no money today; cash on delivery stays deferred (founder, 2026-10-23). |
| Contract compatibility | Contracts change in place (founder, 2026-12-14; no customers yet). Installed mobile builds parse options, rates and the order snapshot strictly and stop working until the new build is installed; a new APK ships with the change. |
| Earlier «seller absorbs» path | Stays obsolete. Charge ≠ cost is allowed only through this agreement, with a different meaning: the buyer pays the courier, not the seller. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Option model | `apps/core/prisma/schema.prisma` `DeliveryOption` (285) | `priceAmount`, `priceCurrency`, no delivery payment |
| Rate model | `schema.prisma` `DeliveryRate` (230) | Snapshot of price, no delivery payment |
| Order amounts | `schema.prisma` `Order` (712-716) | `deliveryCost`, `deliveryCharge` Decimal; `delivery Json?` snapshot |
| Option domain | `apps/core/src/features/delivery-settings/domain/delivery-zone.ts` (12-15, 39, 51, 65, 100, 130) | `DeliveryOptionBase = {id, zoneId, name, enabled, price}` |
| Zones repository | `delivery-settings/infrastructure/delivery-zones-repository.ts` (34, 70) | Reads and writes price |
| Zones contract | `shared/contracts/delivery-settings.ts` (55-59 output, 70-78 input) | Strict per option |
| Quotation build | `delivery-settings/domain/quotation.ts` `buildQuotationWithRates` (139, 165), `DeliveryRate` (19-23), `parseDeliveryRate` (62) | Copies only the price |
| Quotation persistence | `delivery-settings/infrastructure/quotation-repository.ts` (17, 35) | Writes and reads rate rows |
| Quotation contract | `shared/contracts/quotations.ts` `rateFields` (17-20) | Strict per method |
| Rate validation | `delivery-settings/domain/selected-delivery-rate.ts` `validateSelectedDeliveryRate` (27), `ResolvedDeliveryRate` (14-23) | Compares price, no delivery payment |
| Cost resolution | `orders/application/resolve-delivery-selection.ts` `resolveShippingCost` (18, 41-50) | Returns `{delivery, cost}` |
| Charge | `orders/domain/order-state-machine.ts` `setDelivery` (344-355), invariant (226-231), `DeliveryPricing` (32), snapshot schemas (196-212), `buildRatedDeliverySnapshot` (177-186) | `charge = cost` |
| Unchanged-delivery check | `orders/domain/order-edit.ts` (93) | Compares `deliveryCharge` with `expectedPrice` |
| Order contract | `shared/contracts/orders.ts` `deliveryPricingSchema` (98), aggregate (146-150), `buyerPaymentViewSchema` (200) | Strict |
| Public checkout | `shared/contracts/order-checkout.ts` (63): `deliveryCharge`, `delivery` snapshot without `recordedBy` | The snapshot carries `pricing`, so the delivery payment reaches the buyer; the cost does not (it is seller-only) |
| Web order view | `orders/presentation/order-view.tsx` (247), `order-view-state.ts` (282-292, 328), `order-payments-panel.tsx` (82), `order-delivery-card.tsx` (61, 102), `saved-delivery-card.tsx` (63) | Draft charge falls back to the rate price |
| Checkout UI | `app/components/checkout-sections.tsx` (23-26 `checkoutTotal`, 72, 83), `checkout-delivery-fields.tsx` (98, 103, 154, 163) | `checkoutTotal` adds the rate price to `itemsTotal` in the browser while pending; 0 shows «Gratis» |
| Buyer quotation route | `delivery-settings/presentation/quotation-routes.ts` (36-49) | Already resolves buyer access and loads `orders.getCheckoutView` for the order before quoting |
| Closing and paid screens | `orders/presentation/checkout-closing-card.tsx`, `buyer-payment-content.tsx` (122, `paidTitle`/`paidBody`), `app/components/checkout-state-view.tsx` (32) | No delivery text |
| Zone editors | Web `app/components/delivery-zones-section.tsx` (26, 44, 47, 118, 132, 188-192); mobile `apps/mobile/src/features/delivery-settings/presentation/delivery-zones-section.tsx` (34-40, 123, 136-140) | Price field only |
| Mobile orders | `apps/mobile/src/features/orders/infrastructure/order-api.ts` (203), `presentation/order-detail-screen.tsx` (539, 667, 751, 798), `domain/order-estimates.ts` (26), `presentation/delivery-fields.tsx` (19-24), `presentation/new-order-screen.tsx` (306) | Response check requires charge = `expectedPrice`; estimates add the rate price |
| Invoicing | `invoicing/domain/receipt-lines.ts` (37-41) | Reads `deliveryCharge`, unchanged |
| Assistants | `assistants/domain/order-projection.ts` (31, 244), `sales-projection.ts` (138), `orders/infrastructure/sales-summary-repository.ts` (48, 64, 108) | Read `deliveryCharge`, unchanged |

## 4. Gaps this design closes

1. Options have no way to say the buyer pays the fee at destination (§6, §7, §8).
2. Rates do not carry the delivery payment, so assignment cannot know it without reading the live option (§6, §7).
3. `setDelivery` always charges the cost (§5, §6).
4. The order snapshot cannot tell a paid-at-destination delivery from an obsolete absorbed one (§6).
5. Web and mobile compare `deliveryCharge` with `expectedPrice` and estimate totals with the rate price (§5, §10).
6. Checkout, order view and mobile detail show a zero charge as «Gratis» or hide the row (§10, §12).
7. The checkout computes the pending total in the browser (§5, §8, §12).
8. The closing and paid screens do not tell the buyer the fee is paid at destination (§12).

## 5. Use cases

No new use case. Changed ones:

- **`saveDeliveryZones`** (delivery-settings): input options carry `deliveryPayment`; `prepareDeliveryZones` copies it; the repository writes it. A `home` or `agency` option without the field is `INVALID_INPUT` (the contract requires it).
- **`createQuotation`** (delivery-settings): `buildQuotationWithRates` copies `entry.option.deliveryPayment` into each rate; the repository persists and reads it.
- **`validateSelectedDeliveryRate`** (delivery-settings, domain): after the agency check and before the price check, `rate.deliveryPayment !== applicable.option.deliveryPayment` → `RATE_UNAVAILABLE`. `ResolvedRateBase` gains `deliveryPayment`.
- **`resolveShippingCost`** (orders): unchanged flow; the delivery payment reaches the snapshot through `buildRatedDeliverySnapshot`, which copies it into `DeliveryPricing`. Output stays `{delivery, cost}`.
- **`setDelivery`** (orders domain, used by `set-delivery.ts`, `edit-order.ts`, `checkout.ts`, `create-complete-order.ts`): `charge = deliveryChargeFor(cost, deliveryPaymentOf(details))`.
- **`isUnchangedDelivery`** (`order-edit.ts:93`): compares `order.deliveryCost` with `expectedPrice`.
- **Buyer quotation** (route in delivery-settings presentation, buyer branch): after `createQuotation`, maps each rate to `orderTotal = previewOrderTotal(checkout, rate)` through a new orders capability exposed in `orders/composition.ts`. `previewOrderTotal(input: { itemsTotal: Money }, rate: { price: Money; deliveryPayment: DeliveryPayment }): Result<Money, OrderDomainError>` lives in the orders domain next to `setDelivery`, and both use one `deliveryChargeFor(price, deliveryPayment)` rule. A total out of range drops nothing: the route answers 500 `INTERNAL_ERROR` as for any invalid projection. Seller quotations do not carry `orderTotal`.
- **`getCheckoutView`** (orders): carries `deliveryCost` instead of `deliveryCharge`.

Store pickup and amendments (recipient, address, document) are untouched: an amendment keeps the stored rate, cost, charge and flag.

## 6. Domain and typing

```ts
// delivery-settings/domain/delivery-zone.ts
type DeliveryOptionBase = Readonly<{ id: DeliveryOptionId; zoneId: DeliveryZoneId; name: string; enabled: boolean; price: Money; deliveryPayment: DeliveryPayment }>;

// delivery-settings/domain/quotation.ts
export type DeliveryRate = Readonly<{ /* existing fields */ price: Money; deliveryPayment: DeliveryPayment }>;

// orders/domain/order-state-machine.ts
export type DeliveryPricing = Readonly<{ quotationId: QuotationId; rateId: DeliveryRateId; optionId: DeliveryOptionId;
  settingsVersion: DeliverySettingsVersion; deliveryPayment: DeliveryPayment }>;
export type DeliveryPayment = "prepaid" | "at_destination";
export function deliveryPaymentOf(delivery: DeliverySnapshot | null): DeliveryPayment | null; // null for no delivery and store pickup
```

- `DeliveryPayment` is a closed union rather than a boolean so the order states which of the two agreements it has (prepaid or at destination), as the founder asked; the amount is the existing price and cost. Defined once in delivery-settings domain and mirrored by name in orders and contracts.
- Invariant added to the amounts check (226-231): `deliveryPaymentOf(order.delivery) === "at_destination" && order.deliveryCharge.amount !== 0` → `INVALID_ORDER`.
- `deliveryPaymentOf` is the only reader of the agreement in core and is mirrored in mobile's order model (§10).

| Layer | Types and authority |
| --- | --- |
| delivery-settings domain | Option and rate carry the delivery payment; rate validation rejects a stale delivery payment |
| orders domain | Snapshot carries the delivery payment; `setDelivery` decides the charge; invariant guards it |
| Contracts | Carry the delivery payment; never compute the charge |
| Web, mobile | Read the delivery payment to label and estimate; the stored total comes from core |

## 7. Persistence

Migration `add_delivery_paid_at_destination` (follow `.agents/skills/database-migrations/SKILL.md`, generated with the Prisma CLI):

- `DeliveryOption.deliveryPayment String @default("prepaid")` with `CHECK ("deliveryPayment" IN ('prepaid','at_destination'))`.
- `DeliveryRate.deliveryPayment String @default("prepaid")` with the same check.
- Data step in the same migration: `UPDATE "Order" SET delivery = jsonb_set(delivery, '{pricing,deliveryPayment}', '"prepaid"') WHERE delivery ? 'pricing'`. Reason: the snapshot schemas are strict, and stored orders must keep parsing. Adding a column with a constant default does not rewrite the table.

No new table, index or policy; both tables already have `companyId` and row-level isolation.

## 8. Contracts between applications

| Contract | Change |
| --- | --- |
| `shared/contracts/delivery-settings.ts` | `optionFields` and `optionInputFields` gain `deliveryPayment: z.enum(["prepaid", "at_destination"])` |
| `shared/contracts/quotations.ts` | `rateFields` gains `deliveryPayment: z.enum(["prepaid", "at_destination"])`. New `buyerQuotationResponseSchema`: the quotation with each rate extended by `orderTotal: moneySchema`; the buyer branch validates against it, the seller branch against `quotationResponseSchema` |
| `shared/contracts/orders.ts` | `deliveryPricingSchema` gains `deliveryPayment: z.enum(["prepaid", "at_destination"])`; it flows into the aggregate and, through the snapshot, into `publicCheckoutSchema.delivery` |
| `shared/contracts/order-checkout.ts` | `publicCheckoutSchema` replaces `deliveryCharge` with `deliveryCost`; the agreement comes in `delivery.pricing.deliveryPayment` |

No new error code or status. `expectedPrice` keeps meaning the rate price.

## 9. Events and cross-feature integration

None. Orders already consumes delivery-settings through `resolveSelectedDeliveryRate` in composition; only the resolved rate gains a field.

## 10. Mobile

| File | Change |
| --- | --- |
| `features/delivery-settings/presentation/delivery-zones-section.tsx` | **Pago en destino** switch per home and agency option (ui `Switch`), with hint; summary line adds «· Pago en destino»; form ↔ input maps carry the field |
| `features/orders/infrastructure/order-api.ts` (203) | Response check: `deliveryCost` equals `expectedPrice`; `deliveryCharge` equals it, or 0 when the returned pricing has `deliveryPayment: "at_destination"` |
| `features/orders/domain/order-estimates.ts` (26) | Estimated charge is 0 for an at-destination rate |
| `features/orders/presentation/delivery-fields.tsx`, `new-order-screen.tsx` | Rate label shows «S/ 12.00 · Pago en destino» |
| `features/orders/presentation/order-detail-screen.tsx` (539, 667, 751, 798) | Delivery row shows «Pago en destino: S/ 12.00» instead of the charge and is not added to the total |
| Translations | New keys in es and pt |

No local storage change.

## 11. Transactions and concurrency

Unchanged. Zone saves keep the optimistic `expectedVersion`; assignment keeps the delivery settings lock held until the order is written. A seller toggling the delivery payment while a buyer confirms: the settings write increments the version, the buyer's rate has the old flag, `validateSelectedDeliveryRate` answers `RATE_UNAVAILABLE` and the checkout re-quotes. Never two charges for one rate.

## 12. Code organization

| File | Change |
| --- | --- |
| `apps/core/prisma/schema.prisma` + migration | Two columns, JSON data step |
| `delivery-settings/domain/delivery-zone.ts` | Field in option types, zod field sets, `prepareDeliveryZones` |
| `delivery-settings/infrastructure/delivery-zones-repository.ts` | Read and write |
| `delivery-settings/presentation/zones-response.ts` | Map the field |
| `delivery-settings/domain/quotation.ts`, `infrastructure/quotation-repository.ts`, `presentation/quotation-routes.ts` | Copy, persist, read and expose the delivery payment |
| `delivery-settings/domain/selected-delivery-rate.ts` | Stale-flag check; flag in `ResolvedRateBase` |
| `orders/domain/order-state-machine.ts` | `DeliveryPricing`, snapshot schemas, `buildRatedDeliverySnapshot`, `setDelivery`, invariant, `isPaidAtDestination` |
| `orders/domain/order-edit.ts` | Compare cost with `expectedPrice` |
| `shared/contracts/delivery-settings.ts`, `quotations.ts`, `orders.ts` | §8 |
| `app/components/delivery-zones-section.tsx` | **Pago en destino** switch and summary, web |
| `orders/domain/checkout.ts` (47, 69, 146) | Checkout view carries `deliveryCost` instead of `deliveryCharge` |
| `app/components/checkout-sections.tsx`, `checkout-delivery-fields.tsx` | `checkoutTotal` stops adding: pending total is the chosen rate's `orderTotal`, kept delivery and confirmed states use `checkout.total`. Rate label and «Entrega» row show the price with the «Pago en destino» icon; after confirming the row shows `deliveryCost` with the icon when `delivery.pricing.deliveryPayment` is `at_destination`; «Conservar entrega actual» takes its amount from `deliveryCost`; never «Gratis» for an at-destination delivery. The checkout reads quotations with `buyerQuotationResponseSchema` |
| `orders/presentation/checkout-closing-card.tsx`, `buyer-payment-content.tsx` (paid state) | Sentence «La entrega cuesta S/ 12.00 y se paga en destino.» when `delivery.pricing.deliveryPayment` is `at_destination`, with the amount from `deliveryCost`; plain text, no list |
| `orders/domain/order-state-machine.ts` | `deliveryChargeFor`, `previewOrderTotal` |
| `orders/composition.ts` | Expose `previewOrderTotal` |
| `orders/presentation/order-view-state.ts`, `order-view.tsx`, `order-payments-panel.tsx`, `order-delivery-card.tsx`, `saved-delivery-card.tsx` | Draft charge 0 for an at-destination rate; delivery row shows the fee as paid at destination |
| `app/locales.ts` | es and pt keys |
| Mobile | §10 |
| `docs/delivery.md`, `docs/orders.md`, `docs/checkout.md` | Promoted on merge |

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `buyer_quotation_created` (existing) | info | `quotation-routes.ts` | Existing fields plus `atDestinationRateCount` |

No other event: assignment, zone save and rejections already log through their routes. Never logged: amounts, district, agency names.

## 14. Tests

Unit, core:
- `test("prepares a zone option marked paid at destination and keeps the delivery payment")`
- `test("copies the option's paid-at-destination flag into each quoted rate")`
- `test("rejects a selected rate whose paid-at-destination flag no longer matches the option as unavailable")`
- `test("charges nothing and keeps the cost when the assigned rate is paid at destination")`
- `test("charges the full cost when the assigned rate is prepaid")`
- `test("rejects an order whose paid-at-destination delivery has a charge")`
- `test("replacing a paid-at-destination delivery with a prepaid one adds the cost to the total")`
- `test("treats a paid-at-destination delivery as unchanged when the expected price equals its cost")`
- `test("previews the order total without the fee for a paid-at-destination rate and with it for a prepaid one")`
- `test("the checkout total while pending is the chosen rate's order total and is never summed in the browser")`
- `test("the delivery row shows the fee with the paid-at-destination icon instead of free")`
- `test("the closing screen tells the buyer the delivery costs S/ 12.00 and is paid at destination")`

Integration, core:
- `test("saves and reads back a zone option marked paid at destination")`
- `test("assigns a paid-at-destination agency rate from the checkout: total equals the items and delivery cost is stored")`
- `test("the buyer quotation returns each rate's order total and the seller quotation does not")`
- `test("the public checkout carries the delivery cost and the delivery payment agreement")`
- `test("seller assigns a paid-at-destination home rate and the order total excludes the fee")`
- `test("a receipt for a paid-at-destination order has no delivery line")`
- `test("stored orders written before the migration still load")`

Unit, mobile:
- `test("accepts the assigned order when the charge is zero for a paid-at-destination rate")`
- `test("estimates the total without the fee for a paid-at-destination rate")`
- `test("the zone editor sends the paid-at-destination switch")`

Web E2E (happy path): `test("a buyer picks a paid-at-destination agency and the total excludes the fee")`.

Manual: on the Android emulator, mark an option, assign it to an order from mobile and check the detail row and total.

## 15. Limits and checks during implementation

- Courier exports and labels do not mention the fee. If a courier export needs an amount-to-collect for the fee, that is a separate task with cash on delivery.
- Check every `deliveryCharge` reader listed in §3 for a `> 0` check that hides the row; the paid-at-destination row must show the cost instead.
- Check `checkoutTotal` and the mobile estimate with an at-destination rate selected but not yet confirmed.
- Use the design system `Switch` on web and mobile; all visible strings in i18n (es, pt).

## 16. Implementation plan

### Order and parallelism

A single task. The schema, contracts and domain change are small and every surface depends on them, so splitting adds coordination without parallelism.

### T1. Delivery paid at destination, end to end

**Scope:** migration and data step; option, rate and snapshot flag; stale-flag check; charge rule and invariant; `expectedPrice` comparisons on cost; web zone editor, checkout and order view; mobile zone editor, order assignment and detail; es and pt texts; `buyer_quotation_created` field; tests of §14; new APK build per the release procedure.
**Out of scope:** courier exports and labels; cash on delivery of products; any absorbed-by-seller option.
**Acceptance criteria:**
1. The seller marks «Shalom · S/ 12.00» as **Pago en destino** on web; mobile shows the switch on and the summary «Shalom · S/ 12.00 · Pago en destino».
2. A buyer with S/ 98.00 of products picks a Shalom agency with that option: before confirming the «Entrega» row shows S/ 12.00 with the «Pago en destino» icon and «Total a pagar: S/ 98.00», taken from the rate's `orderTotal`; picking a prepaid S/ 10.00 home rate shows S/ 108.00, also from core. After confirming, the order stores `deliveryCost` 12.00, `deliveryCharge` 0.00, `total` 98.00 and the row keeps S/ 12.00 with the icon.
2b. The buyer sends the receipt: the closing screen shows «La entrega cuesta S/ 12.00 y se paga en destino.»; once the seller confirms the payment, the paid state shows the same sentence.
3. The seller replaces it with «Domicilio · S/ 10.00» (prepaid): total becomes S/ 108.00.
4. The seller unmarks the option while the buyer has the checkout open; confirming answers that the rate is unavailable, the checkout re-quotes and offers S/ 12.00 charged in the total.
5. Issuing a boleta for the order in criterion 2 has no «Entrega» line and totals S/ 98.00.
6. Orders created before the migration load and show their delivery as before.
7. `scripts/ci.sh` passes.
**Depends on:** nothing.

### Final verification

On the emulator: assign a paid-at-destination rate to an order from mobile and check the detail row and total. Capture the web checkout summary and the order view row for the pull request.
