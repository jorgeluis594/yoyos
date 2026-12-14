# Extra fee on delivery options: technical design

**Status:** design closed, pending implementation. Based on [`docs/drafts/cargo-adicional.md`](cargo-adicional.md). Base: `origin/main` at `6c36df4c` (delivery paid at destination merged, #586). Guiding constraint (founder, 2026-12-14): minimal changes; the design follows the path «Pago en destino» opened.

## 1. Technical goal

A home or agency option carries an optional `extraFee: { name, amount, payment }`. Quoting copies it into each rate. Assigning a rate copies it into the order's delivery snapshot (`pricing.extraFee`) and stores the part the store collects in a new order amount, `extraFeeCharge`, next to `deliveryCharge`. The order total becomes `itemsTotal + deliveryCharge + extraFeeCharge`. Receipts, assistants, sales and screens read the two charges as separate amounts; `deliveryCharge` and `deliveryCost` keep their current meaning. No new use case, error code or event.

```text
DeliveryOption.extraFee ──quote──▶ DeliveryRate.extraFee ──assign──▶ Order.delivery.pricing.extraFee   (agreed: name, amount, payment)
                                                                      Order.deliveryCost     = price                          (unchanged)
                                                                      Order.deliveryCharge   = price unless at destination    (unchanged)
                                                                      Order.extraFeeCharge   = fee amount unless at destination, 0 without fee
                                                                      Order.total            = itemsTotal + deliveryCharge + extraFeeCharge
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Scope | One implementation task: core (settings, quotation, assignment, invoicing, assistants, sales summary, web order view, checkout) and mobile (zone editor, order assignment, new order, detail). Same shape as «Pago en destino». |
| Where the fee lives | On the option, as one nullable value object next to `price` and `deliveryPayment` (product decision). |
| Shape | `DeliveryExtraFee = { name: string; amount: Money; payment: DeliveryPayment }`, nullable. `payment` reuses `DeliveryPayment` (`"prepaid" | "at_destination"`): the same agreement applied to another amount. One object, so a fee is complete or absent. |
| Order amount | New column `Order.extraFeeCharge` (founder, 2026-12-14): the fee money the store collects, zero when there is no fee or it is paid at destination. It is a first-class amount of the totals, like `deliveryCharge`, so every reader sums or prints columns and nobody splits an amount. Named `extraFeeCharge`, not `deliveryFee`, because «fee» already names the courier price paid at destination in the delivery docs and code (`destinationFee`). |
| Total | `total = itemsTotal + deliveryCharge + extraFeeCharge`, in the invariant, `setDelivery`, item edits and `previewOrderTotal`. |
| Snapshot | The fee is copied into the rate and into `DeliveryPricing.extraFee`; the order keeps the name as quoted and the amount at destination (which has no column because the store never collects it). |
| Fee changed after quoting | Any change of amount or payment between the rate and the option is `RATE_UNAVAILABLE`, and the client re-quotes, as when the price's `deliveryPayment` changes (founder, 2026-12-14). A name-only change is accepted with the rate's name. |
| `expectedPrice` | Unchanged: the rate price. The fee needs no expected value: the rate must carry the option's current fee. The order-level `expectedTotal` comparisons stay as they are. |
| Charge rule | `extraFeeChargeFor(extraFee)` next to `deliveryChargeFor`; `setDelivery` and `previewOrderTotal` both use them, so the checkout's per-rate `orderTotal` includes the fee. |
| Receipt | «Entrega» line from `deliveryCharge` (unchanged); a fee line named `extraFee.name` from `extraFeeCharge` when above zero, kind `service`, taxed like «Entrega». |
| Sales summary | «Envíos» sums `deliveryCharge + extraFeeCharge` (product decision); the response field `deliveryCharges` keeps its name. |
| Assistants | `entrega_cobrada` unchanged; new optional `cargo_adicional: { nombre, monto }` when `extraFeeCharge > 0`. |
| Contract compatibility | Contracts change in place (no customers). Installed mobile builds parse options, rates, orders and snapshots strictly and stop working until the new build is installed; a new APK ships with the change. |
| Courier exports and labels | Out of scope: they carry no money. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Option and rate tables | `apps/core/prisma/schema.prisma` `DeliveryOption` (~285), `DeliveryRate` (~230) | `priceAmount`, `priceCurrency`, `deliveryPayment`; no fee |
| Order amounts | `schema.prisma` `Order` (~740); `CHECK Order_delivery_amounts_valid` in `20261001004253_split_order_payment_delivery` | `itemsTotal`, `deliveryCost`, `deliveryCharge Decimal @default(0)`, `total`; the CHECK requires `total = itemsTotal + deliveryCharge`; no index covers them |
| Precedent migration | `prisma/migrations/20261214151206_add_delivery_paid_at_destination` | Columns with `CHECK`, and `jsonb_set` on stored snapshots |
| Option domain | `delivery-settings/domain/delivery-zone.ts` | `DeliveryOptionBase` with `price`, `deliveryPayment`; `DeliveryPayment` defined here |
| Zones repository and contract | `delivery-settings/infrastructure/delivery-zones-repository.ts`; `shared/contracts/delivery-settings.ts` (55-71, 98) | Price and delivery payment; error `field` enum |
| Quotation | `delivery-settings/domain/quotation.ts`, `infrastructure/quotation-repository.ts`, `shared/contracts/quotations.ts` `rateFields` | Copies price and delivery payment |
| Buyer quotation total | `delivery-settings/presentation/quotation-routes.ts`; orders `previewOrderTotal` (`order-state-machine.ts` 360) | `orderTotal` per rate |
| Rate validation | `delivery-settings/domain/selected-delivery-rate.ts` | Payment mismatch → `RATE_UNAVAILABLE`; price mismatch → `TOTAL_CHANGED` |
| Order domain | `orders/domain/order-state-machine.ts`: `DeliveryPricing` (33), `OrderAggregate` amounts (81-83), `OrderForReceipt` (90), new-order zeros (133-140), `buildRatedDeliverySnapshot` (186), snapshot schema (201), invariant (230-236), item total (283), `deliveryChargeFor` (355), `previewOrderTotal` (360), `setDelivery` (368), receipt projection (519) | `total = itemsTotal + deliveryCharge` |
| Order repository | `orders/infrastructure/order-repository.ts` | Reads and writes the amount columns |
| Order contracts | `shared/contracts/orders.ts` `deliveryPricingSchema` (109), aggregate (162), `buyerPaymentViewSchema` (219); `shared/contracts/order-checkout.ts` (65) | Strict |
| Sales summary | `orders/infrastructure/sales-summary-repository.ts` (48, 64) | `charges` = sum of `deliveryCharge` |
| Invoicing | `invoicing/domain/receipt-lines.ts` (37-38) | One «Entrega» line of `deliveryCharge` |
| Assistants | `assistants/domain/order-projection.ts` (243-250), `presentation/tools/orders-tools.ts` (71) | `entrega_cobrada`; strict tool output |
| Checkout UI | `apps/core/app/components/checkout-sections.tsx` (26, 72-73), `checkout-delivery-fields.tsx`, `checkout-state-view.tsx`, `paid-at-destination.tsx`; `orders/presentation/checkout-closing-card.tsx`, `buyer-payment-content.tsx` | Total from core; mark and closing sentence for the price only |
| Web order view | `orders/presentation/order-view-state.ts` (243, 300-360), `order-payments-panel.tsx` (56-94) | `PaymentTotals` with `delivery` and `destinationFee` |
| Web zone editor | `apps/core/app/components/delivery-zones-section.tsx`, `apps/core/app/locales.ts` | Price and «Pago en destino» |
| Mobile | `delivery-settings/presentation/delivery-zones-section.tsx`, `translations.ts`; `orders/domain/order-estimates.ts` (7, 25-31), `infrastructure/order-api.ts` (209-213), `presentation/order-delivery-screen.tsx`, `new-order-screen.tsx`, `order-detail-screen.tsx`, `delivery-fields.tsx`, `translations.ts`, `order-detail-translations.ts` | Mirror of the delivery payment |

## 4. Gaps this design closes

1. Options and rates cannot hold a fee (§7, §8).
2. Rate validation ignores the fee (§5).
3. The order has no amount for the fee, and the total, invariant and preview ignore it (§5, §6, §7).
4. The snapshot cannot carry the fee (§6, §8).
5. Receipts, assistants and the sales summary do not know the fee (§5).
6. Web, checkout and mobile neither show the fee nor estimate with it (§10, §12).

## 5. Use cases

No new use case. Changed ones:

- **`saveDeliveryZones`** (delivery-settings): option input carries `extraFee: { name, amount, payment } | null`; `prepareDeliveryZones` parses it with `parseDeliveryExtraFee`; the repository writes the three columns. Invalid fee → existing `INVALID_DELIVERY_OPTION` with `field: "extraFee"`; `"extraFee"` is added to the domain error field type, to `invalidInput`'s field list and to mobile's error field type, so the error reaches the editor field.
- **`createQuotation`** (delivery-settings): `buildQuotationWithRates` copies `option.extraFee` into each rate; the repository persists and reads it.
- **`validateSelectedDeliveryRate`** (delivery-settings domain): right after the `deliveryPayment` check, `!sameFeeTerms(rate.extraFee, option.extraFee)` → `RATE_UNAVAILABLE` (presence, amount and payment; not the name). `ResolvedRateBase` gains `extraFee` (the rate's).
- **`resolveShippingCost`** (orders): unchanged flow; the fee reaches the snapshot through `buildRatedDeliverySnapshot`.
- **`setDelivery`** (orders domain; used by `set-delivery.ts`, `edit-order.ts`, `checkout.ts`, `create-complete-order.ts`): sets `extraFeeCharge = extraFeeChargeFor(extraFeeOf(details))` and `total = itemsTotal + deliveryCharge + extraFeeCharge`. Store pickup sets it to zero.
- **Item edits** (`order-state-machine.ts` 283): the recomputed total adds `extraFeeCharge`.
- **`previewOrderTotal`** (orders domain), called by the buyer quotation route: adds `extraFeeChargeFor(rate.extraFee)`.
- **`buildReceiptLines`** (invoicing domain): adds the fee line (§2).
- **`toAssistantOrder`** (assistants domain): adds `cargo_adicional` (§2).
- **Sales summary statement**: `charges` sums `w."deliveryCharge" + w."extraFeeCharge"`.

Store pickup and amendments (recipient, address, document) are untouched: an amendment keeps the stored rate, fee and amounts.

## 6. Domain and typing

```ts
// delivery-settings/domain/delivery-zone.ts
export type DeliveryExtraFee = Readonly<{ name: string; amount: Money; payment: DeliveryPayment }>;
type DeliveryOptionBase = Readonly<{ /* existing */ price: Money; deliveryPayment: DeliveryPayment; extraFee: DeliveryExtraFee | null }>;
export function parseDeliveryExtraFee(input: unknown, currency: string): Result<DeliveryExtraFee | null, DeliveryZoneError>; // name 1-40 after trim, amount > 0 with 2 decimals

// delivery-settings/domain/quotation.ts
export type DeliveryRate = Readonly<{ /* existing */ price: Money; deliveryPayment: DeliveryPayment; extraFee: DeliveryExtraFee | null }>;

// orders/domain/order-state-machine.ts
export type DeliveryPricing = Readonly<{ /* existing */ deliveryPayment: DeliveryPayment; extraFee: DeliveryExtraFee | null }>;
export type OrderAggregate = Readonly<{ /* existing */ deliveryCost: Money; deliveryCharge: Money; extraFeeCharge: Money; total: Money }>;
export type OrderForReceipt = Pick<OrderAggregate, /* existing */ "deliveryCharge" | "extraFeeCharge" | "total" | "receiptLock">;
export function extraFeeOf(snapshot: DeliverySnapshot | null): DeliveryExtraFee | null;   // null for none and store pickup
export function extraFeeChargeFor(extraFee: DeliveryExtraFee | null, currency: string): Money; // amount when prepaid, else zero
```

- `DeliveryExtraFee` is new because no existing type pairs a label with an amount and an agreement. Defined once in delivery-settings domain and mirrored by name in orders, as `DeliveryPayment` is.
- Invariant additions to the amounts check (230-236): `extraFeeCharge` is valid money in the order currency; `extraFeeCharge = extraFeeChargeFor(extraFeeOf(delivery))`, so it is zero without delivery, for store pickup, without fee and for a fee at destination; `total = itemsTotal + deliveryCharge + extraFeeCharge`. The existing `deliveryCharge` rules stay as they are.
- Domain and contracts carry no country term: the fee is a name, an amount in the company currency and a payment agreement.

| Layer | Types and authority |
| --- | --- |
| delivery-settings domain | Option and rate carry the fee; rate validation rejects a stale fee |
| orders domain | Snapshot carries the fee; `setDelivery` decides `extraFeeCharge` and the total; the invariant guards them |
| Contracts | Carry the fee and the charge; never compute them |
| Web, mobile | Read the fee and the charge to label and estimate; the stored total comes from core |

## 7. Persistence

Migration `add_delivery_extra_fee`, following the database-migrations skill:

- `DeliveryOption` and `DeliveryRate` gain `extraFeeName VARCHAR(40) NULL`, `extraFeeAmount DECIMAL(15,2) NULL`, `extraFeePayment TEXT NULL`. The fee currency is the row's `priceCurrency`. `CHECK` on each table: all three null or all set; `extraFeeAmount > 0`; `extraFeePayment IN ('prepaid','at_destination')`; `extraFeeName` not blank.
- `Order` gains `extraFeeCharge DECIMAL(15,2) NOT NULL DEFAULT 0`, next to `deliveryCharge`; no index needs it. The existing `CHECK` `Order_delivery_amounts_valid` (from `20261001004253_split_order_payment_delivery`, which requires `"total" = "itemsTotal" + "deliveryCharge"`) is dropped and recreated with the same conditions plus `"extraFeeCharge" >= 0` and `"total" = "itemsTotal" + "deliveryCharge" + "extraFeeCharge"`. Without it every order with a prepaid fee fails with 23514.
- The same migration sets `pricing.extraFee` to `null` in every stored rated snapshot (`UPDATE "Order" SET delivery = jsonb_set(delivery, '{pricing,extraFee}', 'null') WHERE jsonb_typeof(delivery -> 'pricing') = 'object'`), as `add_delivery_paid_at_destination` did for `deliveryPayment`, so the snapshot schema stays strict with no default.
- Nullable or defaulted columns and constraints that existing rows satisfy take a brief lock; the `UPDATE` touches only development and demo orders. Existing RLS policies cover the new columns.
- Row parsers validate the three fee columns together and return `INVALID_STORED_DATA` on a partial fee; the order row parser reads `extraFeeCharge` like `deliveryCharge`.

## 8. Contracts between applications

In place, no version bump:

- `shared/contracts/delivery-settings.ts`: `deliveryExtraFeeSchema = z.strictObject({ name: z.string().trim().min(1).max(40), amount: moneySchema (amount > 0, multipleOf 0.01), payment: deliveryPaymentSchema })`; `optionFields` and `optionInputFields` gain `extraFee: deliveryExtraFeeSchema.nullable()`; the error `field` enum gains `"extraFee"`.
- `shared/contracts/quotations.ts`: `rateFields` gains `extraFee: deliveryExtraFeeSchema.nullable()`.
- `shared/contracts/orders.ts`: `deliveryPricingSchema` gains `extraFee: deliveryExtraFeeSchema.nullable()`; the order aggregate gains `extraFeeCharge: moneySchema` next to `deliveryCharge`.
- `shared/contracts/order-checkout.ts` and `buyerPaymentViewSchema` do not change: the checkout reads the fee from the snapshot's `pricing.extraFee` and the total from core.
- Error codes and statuses do not change: a stale fee is `RATE_UNAVAILABLE` (422).
- Forms validate «name without amount» and «amount without name» before building `extraFee`; the contract never receives a half fee.

## 9. Events and cross-feature integration

No event. Delivery-settings exposes `DeliveryExtraFee` with the rate; orders exposes `extraFeeOf` and `extraFeeCharge` on its aggregate to invoicing and assistants, which already import order types from orders.

## 10. Mobile

| File | Change |
| --- | --- |
| `delivery-settings/presentation/delivery-zones-section.tsx`, `translations.ts` | «Cargo adicional (opcional)» group: name, amount, its own switch with accessible name; validation of name/amount pairs; second summary line |
| `delivery-settings/application/delivery-settings.ts`, `infrastructure/delivery-settings-api.ts` | Carry `extraFee` through save and read |
| `delivery-settings/infrastructure/quotation-api.ts`, `application/quotation.ts` | Rate model gains `extraFee` |
| `orders/domain/order-estimates.ts` | `EstimatedOrder` gains `extraFeeCharge`; `estimatedExtraFeeCharge(extraFee)` mirrors core; the estimated total adds it |
| `orders/infrastructure/order-api.ts` | Order model gains `extraFeeCharge`; the response check also requires `extraFeeCharge = estimatedExtraFeeCharge(fee)` |
| `orders/presentation/order-delivery-screen.tsx`, `new-order-screen.tsx`, `delivery-fields.tsx` | Second text line for the fee |
| `orders/presentation/order-detail-screen.tsx`, `order-detail-translations.ts`, `translations.ts` | Fee row after the delivery row; the products estimate (562) subtracts `extraFeeCharge` as well as `deliveryCharge` |

No local storage changes.

## 11. Transactions and concurrency

No new write path. Settings saves keep the version check (`DELIVERY_SETTINGS_CONFLICT`). Assignment keeps the delivery settings lock held until the order is written: the rate's fee is compared with the option's current fee under that lock, so a seller saving a new fee during a buyer's confirmation either commits first (the buyer gets `RATE_UNAVAILABLE` and re-quotes) or waits for the order write (the order keeps the fee the buyer saw). The order write sets `extraFeeCharge` in the same statement as the other amounts, so the recreated `Order_delivery_amounts_valid` check holds at every write.

## 12. Code organization

| File | Change |
| --- | --- |
| `apps/core/prisma/schema.prisma`, `prisma/migrations/<ts>_add_delivery_extra_fee/migration.sql` | §7 |
| `delivery-settings/domain/delivery-zone.ts`, `quotation.ts`, `selected-delivery-rate.ts` | Type, parser, copy into rate, stale-fee check |
| `delivery-settings/infrastructure/delivery-zones-repository.ts`, `quotation-repository.ts` | Three fee columns |
| `delivery-settings/presentation/zones-response.ts`, `quotation-routes.ts` | Project `extraFee`; pass it to `previewOrderTotal` |
| `orders/domain/order-state-machine.ts` | `DeliveryPricing.extraFee`, `extraFeeCharge`, snapshot schema, `extraFeeOf`, `extraFeeChargeFor`, invariant, totals |
| `orders/infrastructure/order-repository.ts`, `sales-summary-repository.ts` | Read and write `extraFeeCharge`; «Envíos» sum |
| `orders/presentation/*` order response projection | Carries `extraFeeCharge` |
| `orders/application/set-delivery.ts` (23), `edit-order.ts` (79) | `saveDelivery` change types include `extraFeeCharge` |
| `orders/presentation/rated-delivery-form.tsx`, `order-view.tsx` (251) | The chosen rate carries its `extraFee` into the estimate |
| `invoicing/domain/receipt-lines.ts` | Fee line |
| `assistants/domain/order-projection.ts`, `presentation/tools/orders-tools.ts` | `cargo_adicional` |
| `shared/contracts/delivery-settings.ts`, `quotations.ts`, `orders.ts` | §8 (`order-checkout.ts` does not change) |
| `apps/core/app/components/delivery-zones-section.tsx`, `locales.ts` | Zone editor group and summary line |
| `apps/core/app/components/checkout-sections.tsx`, `checkout-delivery-fields.tsx`, `checkout-state-view.tsx`; `orders/presentation/checkout-closing-card.tsx`, `buyer-payment-content.tsx` | Fee row in the summary; closing and paid sentence |
| `orders/presentation/order-view-state.ts`, `order-payments-panel.tsx` | `PaymentTotals` gains `extraFee: { name; amount; atDestination } | null`; the estimate adds the prepaid fee |
| Mobile files | §10 |
| `docs/delivery.md`, `checkout.md`, `orders.md`, `order-view.md`, `electronic-invoicing.md`, `assistants.md` | Promoted on merge (Documentation skill) |

## 13. Observability

No new event. `order_delivery_rejected` already logs `errorCode: "RATE_UNAVAILABLE"` for a stale fee. The fee name and amount are never logged (business data typed by the seller, and amounts are never logged).

## 14. Tests

Unit (core):
- `test("stores the fee amount as extraFeeCharge and adds it to the total when the fee is prepaid")`
- `test("keeps extraFeeCharge at zero and the total without the fee when the fee is paid at destination")`
- `test("charges only the fee when the price is paid at destination and the fee is prepaid")`
- `test("resets extraFeeCharge to zero when the delivery becomes store pickup")`
- `test("keeps the fee in the total when the order items change")`
- `test("previews the buyer total with the prepaid fee included")`
- `test("rejects an order whose extraFeeCharge does not match its snapshot fee")`
- `test("rejects a selected rate whose fee amount or payment differs from the current option")`
- `test("accepts a selected rate whose fee only changed its name and keeps the quoted name")`
- `test("rejects a fee name longer than 40 characters or an amount of zero")`
- `test("refuses a partial stored fee row with INVALID_STORED_DATA")` (row parser)
- `test("prints a fee line with its name next to the Entrega line")`
- `test("leaves a fee paid at destination out of the receipt")`
- `test("lists a prepaid fee apart from the delivery charge in the assistant order")`

Integration (core):
- `test("saves and reads an option with an extra fee")`
- `test("quotes a rate carrying the option's fee and the buyer total including it")`
- `test("assigns an agency rate with a prepaid fee and stores extraFeeCharge and the total")`
- `test("answers RATE_UNAVAILABLE when the fee changed between quoting and confirming")`
- `test("keeps the stored fee when the order keeps its delivery after the option fee changed")`
- `test("counts a prepaid fee in the sales summary shipping figure")`

Web components (core):
- `test("shows the fee on a second line under the option with its amount in the price column")` (criterion 1)
- `test("refuses saving an option with a fee amount and no name")` (criterion 11)
- `test("refuses saving an option with a fee name and no amount")` (criterion 16)
- `test("refuses saving an option with a negative fee amount and keeps the typed fields")` (criterion 17)
- `test("says the delivery and the fee are paid at destination after the receipt is sent")` (criterion 3)
- `test("estimates the new sale total with the chosen rate's prepaid fee and shows its row in Pago")` (criterion 8)
- `test("shows Entrega and the fee each with its paid at destination mark and the total equal to the subtotal")` (criterion 12)
- `test("drops the fee row and lowers the total when the delivery is replaced by an option without fee")` (criterion 15)

Mobile:
- `test("saves a zone option with an extra fee from the zone editor")`
- `test("refuses a fee name without amount and an amount without name in the zone editor")` (criteria 11 and 16)
- `test("shows the fee line in the delivery assignment footer and the order detail")`
- `test("accepts an assignment response whose extraFeeCharge matches the prepaid fee")`

Web E2E (happy path):
- `test("buyer confirms an agency with a prepaid packaging fee and sees it in the summary and total")`

Manual checks: install the new APK on the emulator and assign an option with a fee; issue a boleta in the invoicing provider's test account and check the fee line.

## 15. Limits and checks during implementation

- Find every place that computes, checks or subtracts `itemsTotal + deliveryCharge` (including subtractions such as mobile `order-detail-screen.tsx:562`, which a plain grep for sums misses) (`git grep -n "deliveryCharge"` in core, web and mobile, 16 non-test core files today) and add `extraFeeCharge` where it is a total.
- The obsolete absorbed-cost allowance on `deliveryCharge` stays as it is; it is not reachable by new assignments.

## 16. Implementation plan

### Order and parallelism
T1 only. One task, and why not more: contracts, core and mobile hinge on the same schemas and the same total rule, the change is estimated under 1,500 lines, and splitting core from mobile would leave one task blocked on the other with no parallel gain (as «Pago en destino» was built).

### T1. Extra fee on delivery options, from settings to receipt
**Scope:** §5 to §12: migration, delivery-settings domain and repositories, contracts, orders domain and repositories, sales summary, invoicing, assistants, web zone editor, checkout, web order view, mobile zone editor and order screens, translations.
**Out of scope:** labels and courier exports; per-order waiver; store pickup fee; permanent docs (promoted on merge).
**Acceptance criteria:** the 17 criteria of [the product draft](cargo-adicional.md#acceptance-criteria) and every test title in §14 green.
**Files:** modifies the files in §12 and §10; creates the migration; pattern to follow: the «Pago en destino» commits `c01caad1` (option and rate), `641dc0fd` (charge), `9658a43c` (checkout), `c9a960db` (web order view), `d7bf9d7a` (mobile).
**Review:** own — money (totals, receipts), a web–mobile contract and a migration that updates stored data.
**Depends on:** nothing.
**Implementation notes:** performance (design gate r1): the migration rewrites every rated `Order` row and validates the new `CHECK`s on `Order`, `DeliveryOption` and `DeliveryRate` (which grows with every buyer quotation) under `ACCESS EXCLUSIVE`; bound the wait with `SET lock_timeout` as earlier migrations do, which is enough with demo data only. The fee adds no query anywhere: quoting writes it in the same rate insert, rate validation compares it against the option already loaded under the settings lock, and the sales summary only adds `o."extraFeeCharge"` to the `win` CTE, which already reads the `Order` heap through `Order_companyId_createdAt_id_key`, so no index changes. Mobile payloads grow by one small nullable object per option, rate and rated order snapshot.

### Final verification
Emulator: zone editor with a fee, assignment and detail with the fee line. Web: checkout with prepaid fee and with fee at destination; boleta with the fee line.

## Decided unless objected

- `Order.extraFeeCharge` is the stored fee amount; `deliveryCharge` and `deliveryCost` keep their meaning.
- One task for core and mobile, reviewed (money, contract, migration).
- `DeliveryPayment` is reused for the fee's agreement; `DeliveryExtraFee` is the only new type.
- Stored order snapshots get `pricing.extraFee: null` in the migration; the snapshot schema stays strict.
- No new log event; fee name and amount are never logged.
