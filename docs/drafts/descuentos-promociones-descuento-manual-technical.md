# Discounts (product promotions, free delivery and manual discount): technical design

**Status:** design closed, pending implementation; the review gate approved it in round 2 and answered its question (section 17), which the founder confirms in the final pull request. 2026-12-23. Based on [descuentos-promociones-descuento-manual.md](descuentos-promociones-descuento-manual.md). Base: `descuentos-promociones-descuento-manual` at `68034a03` (main at `f3f186e2`). Permissions are designed on PR #661 (`funcionalidades-activables-por-negocio-y`), still open.

## 1. Technical goal

A pure engine in `shared/discounts.ts` turns a regular price, the promotions that reach it and the discounts a person gave into the price charged, what each discount took off and the order total. Core runs it when an order is created or edited and stores the result; no read recalculates. The seller's screens, the mobile app and the catalog cart run the same engine to show an estimate. Promotions, free deliveries and the sellers' cap live in a new `discounts` feature that `orders` and `catalog` read through capabilities.

```text
ProductPromotion, FreeDelivery ──discountState(today)──▶ active ones ──┐
regular price (sale or by quantity) ──────────────────────────────────┤
manual discounts of the request ──────────────────────────────────────┴─▶ engine ─▶ OrderItem.unitPrice, Order.discountAmount, Order.deliveryCharge
total = itemsTotal − discountAmount + deliveryCharge + extraFeeCharge ─▶ checkout, payments, sale documents, figures (stored amounts only)
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Engine | One pure module, `shared/discounts.ts`, next to `shared/volume-prices.ts`. It imports only `decimal.js` and `@shared/money`. It rounds half up with its own helper, because `shared/money.ts` truncates |
| Active or not | `discountState` in that module is the only place that decides scheduled, active, off or ended. A live mode adds its reason there |
| Today | The calendar day of the server clock in `salesTimeZone`, from `limaCalendarDay` of `shared/orders-date.ts`. The engine receives `today` as an argument |
| Meaning of `unitPrice` | It stays the price charged per unit, now after the product discount. `regularUnitPrice` is new. Every reader that charges or adds keeps working without a change |
| Meaning of `itemsTotal` | The sum of the lines after their product discounts: the screen's «Subtotal». The order discount is a separate column |
| Order discount per line | Its share of each line is stored (`orderDiscountShare`), spread by largest remainder. Sale documents and figures add stored shares, so they reconcile to the cent without recalculating |
| Which promotion a line keeps | The one that took off the most when the product entered the order. It is stored also when a manual discount wins, so removing that discount returns to it |
| Discounts in an edit | They are part of the `items` part of `editOrder`: same revision, lock and conflict rule |
| Discounts that take off nothing | Not stored: a manual one that ties or loses against the promotion, or that rounds to 0.00 |
| Who gave it | Core compares with the stored discount: same value keeps `givenBy`; another value takes the person who saves. A client never sends it |
| Losing the free delivery | Core decides and the client asks. A client that knows the notice sends `freeDeliveryLoss: "refuse"`; core saves nothing and answers the reason and the amounts; accepting repeats the save with `"accept"`. Without the field, core charges. Reason: the notice always has core's amounts and no client copies the rule |
| Free delivery and the zone | The order stores the zone of its delivery option when the delivery is set (`deliveryZoneId`). The strict delivery snapshot does not change |
| Contract with installed apps | A request header, `x-order-discounts: 1`, says that the client understands discounts. Without it core answers exactly today's shapes (section 8). It is chosen over a separate resource because every mutation returns the order, and a second read could describe another save |
| Sale documents | Each line is sent with its net price and net amounts, the order discount's share included. No discount field is sent. Yoyos's PDF and «Detalle» show the discounts; the XML and the tax authority's lookup do not say that there was one (section 17) |
| Cap | Checked in the use cases, under the order lock, from `discountAuthority` of the access. The entry point derives it from a permission; no use case knows a role |
| Permissions | `discounts.manage` and `discounts.unlimited`, only for `admin`, in the map of PR #661 |
| In-store sale | `createOrder` receives a required `pricing: "automatic_discounts" \| "regular"`. The in-store sale passes `"regular"`. Being required, its merge does not compile until it says so |
| Existing orders | Nothing is converted. `regularUnitPrice: null` reads as `unitPrice` with no discount |
| Initial values, adjustable | 200 products per promotion, 20 rows per page |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| `resolveUnitPrice`, `resolveLineUnitPrice` | `shared/volume-prices.ts` | Reused as they are; they receive and return regular prices |
| `add`, `multiply`… | `shared/money.ts` | Truncate to cents. Reused for sums and price × quantity |
| `salesTimeZone`, `limaCalendarDay` | `shared/orders-date.ts` | Reused |
| `OrderAggregate`, `withItems`, `totalOf`, `setDelivery`, `previewOrderTotal` | `apps/core/src/features/orders/domain/order-state-machine.ts` | Modified |
| `buildOrder` | `orders/domain/order.ts` | Refuses a unit price or subtotal of 0. Modified |
| `orderEdit`: `isItemsApplied`, `planItems`, `applyItems` | `orders/domain/order-edit.ts` | A line changes only by quantity. Modified |
| `createOrder`, `createCompleteOrder`, `createCatalogOrder`, `editOrder`, `setOrderDelivery`, `confirmCheckoutDelivery`, `confirmOrderReview`, `applyChatMessage`, `undoMessageChanges` | `orders/application/` | Modified |
| `settleEditStock` | `orders/application/apply-items-edit.ts` | Publishes `order_edited` in the transaction and deducts the stock of an order that became due. Reused |
| `TOTAL_CHANGED` of the checkout | `orders/domain/checkout.ts` | Compares `expectedTotal` with the stored total. Reused |
| Edit refusals in the app | `order-detail-screen.tsx`, `order-review-modal.tsx`, `application/in-doubt.ts` | An unknown code counts as a lost answer: the edit re-reads the order and says «Revisa tu conexión…», and the review repeats twice first. `INVALID_INPUT` shows the general error at once |
| `replaceItemVariant` | `orders/domain/order-state-machine.ts` | Creates a new row for the new variant. If the order already has that variant, adds the quantities on its row |
| `undoability` | `orders/domain/message-changes.ts` | Its check for later changes compares only the lines the message touched. Modified |
| Order constraints | migrations `20260928041822`, `20261001004253`, `20261215020523` | `unitPrice > 0`, `subtotal > 0`, `itemsTotal > 0`, `total = itemsTotal + deliveryCharge + extraFeeCharge`. Replaced |
| Strict aggregate, catalog, prices, review and undo contracts | `shared/contracts/orders.ts`, `order-review.ts`, `order-message-undo.ts` | An unknown key, change kind, doubt reason or refusal breaks an installed app |
| Unknown error in the app | `apps/mobile/src/features/orders/infrastructure/order-api.ts` | An unknown code becomes `INVALID_RESPONSE`. When creating a sale that counts as an unknown result and is retried |
| Cart order id | `apps/core/app/lib/catalog-cart-storage.ts` | A change of lines or of a shown price gives a new `orderId`. Reused |
| `createCatalogOrder` | `orders/application/create-catalog-order.ts` | The same id returns the order it created. Reused |
| Zone of an option | `DeliveryOption.zoneId`, read by `resolveSelectedDeliveryRate` | Zones are updated in place and no code deletes them |
| `buildSaleDocumentLines` | `invoicing/domain/sale-document-lines.ts` | Requires subtotal = quantity × price and splits the tax per line. Modified |
| Provider bodies | `invoicing/infrastructure/countries/peru/factpro/{v2,v3}/` | v2 sends calculated amounts; v3 sends the price and `descuento: 0`. Modified |
| `reconcileAmounts` | `invoicing/domain/sale-document-lines.ts` | Compares with the signed XML and logs `tax_submission_total_differs`. Reused as the safety net |
| Figures | `orders/infrastructure/sales-summary-repository.ts`, `sold-variants-repository.ts` | Sum `itemsTotal` and `subtotal`. Modified |
| Permissions | PR #661: `users/domain/role-permissions.ts`, `requireApiPermission`, `app/page-access.ts`, mobile `useCan` | Not in the base. Two coverage tests fail when a route or page has no permission |

## 4. Gaps this design closes

1. No discount calculation and no half-up rounding.
2. No storage for promotions, free deliveries or the cap.
3. An order cannot hold a regular price, a discount or a given delivery, and its constraints refuse a line at 0.00.
4. An edit cannot carry a discount nor detect one as a change.
5. Order lines do not know their product, needed to keep a promotion across variants.
6. An order does not know the zone of its delivery option.
7. Messages, their undo and the review do not know discounts.
8. The cart does not say what it showed when it continues.
9. Sale document lines cannot carry a reduction.
10. Installed apps reject any new key.

## 5. Use cases

### 5.1 New, in `features/discounts`

| Use case | Input | Output and errors |
| --- | --- | --- |
| `savePromotion` | `{ id, version: number \| null, name, value, productIds, startsOn, endsOn }` | The promotion. `INVALID_DISCOUNT` with the field, `PRODUCTS_UNAVAILABLE` with ids, `AMOUNT_REACHES_PRICE` with the product and price, `DISCOUNT_CHANGED`, `DISCOUNT_ENDED` |
| `saveFreeDelivery` | `{ id, version, name, minimum, zones, startsOn, endsOn \| null }` | The same, with `ZONES_UNAVAILABLE` |
| `switchDiscount` | `{ kind, id, on }` | The stored state. `DISCOUNT_NOT_FOUND`, `DISCOUNT_ENDED`. Repeating it is harmless, so it takes no version |
| `listDiscounts` | `{ page }` | Rows with state and the count of products the amount does not reach |
| `findDiscount` | `{ kind, id }` | The promotion with each product's prices, or the free delivery with its zones. The screen also uses it to verify a lost answer |
| `saveSellerCap`, `readSellerCap` | `{ percent: number \| null, version }` | `{ percent, version }`. `DISCOUNT_CHANGED` |

`savePromotion`, step by step: parse; open the transaction; lock the row by id; with `version: null` and an existing row of the same content, answer it (a repeated creation), or `DISCOUNT_CHANGED` with other content; with a version, refuse an ended one or another version; read the products' prices and refuse an amount that reaches the lowest one; write the row with `version + 1` and replace its products.

`listDiscounts` reads id, dates, switch and creation of the company's discounts, decides the state with `discountState`, orders and cuts the page in memory, and loads the details of that page only. Reason: ordering by state in SQL would copy the rule.

**Capabilities for other features** (`features/discounts/composition.ts`), all with `Result` and `PERSISTENCE_UNAVAILABLE`:

```ts
activePromotions(productIds: readonly ProductId[]): Promise<Result<ReadonlyMap<ProductId, readonly Promotion[]>, E>>;
activeFreeDeliveries(): Promise<Result<readonly FreeDeliveryTerms[], E>>;
sellerDiscountCap(): Promise<Result<number | null, E>>;
```

The SQL discards what ended before today or is switched off, only to read less; `discountState` decides on every row read.

### 5.2 Modified, in `features/orders`

- **`createOrder`** receives `pricing`, `discounts?: { lines, order }` and new dependencies `activePromotions` and `sellerDiscountCap`. It prices each line with `priceLine`, applies the order discount, checks the limit and the cap, and builds the aggregate.
- **`createCompleteOrder`** separates its own fields (`payments`, `delivery`, `deliverImmediately`, `shipImmediately`) and passes all the rest of its input to `createOrder`, plus the `homeDelivery` it derives. Today it copies a fixed list, where a new optional field is lost without a type error. When the sale has a delivery, it reads `activeFreeDeliveries` before creating and hands them to `setDelivery`, which decides the free delivery. It then records the payments, as today.
- **`createCatalogOrder`**: lines gain `expectedUnitPrice?: Money`. Flow: an existing order with that id is returned as today; otherwise the variants and promotions are read, availability is checked, and a line whose price differs answers `PRICES_CHANGED` without allocating a number. The existing order needs no comparison, because a changed price gives the cart a new id.
- **`editOrder`**, in order, inside the transaction and under the order lock:
  1. Load, drop the parts already applied, check locks and revisions, as today. A discount-only change is a change of `items`.
  2. Read variants, pricing, the products of the stored and requested variants, and the active promotions of the products that were not in the order.
  3. `applyItems` gives each line its entered promotion and its manual discount (section 6.3).
  4. Apply the order discount. Refuse with `DISCOUNTS_COVER_PRODUCTS` when the products reach 0.00 or a kept amount reaches a new regular price.
  5. `checkDiscountCap` against the order before the edit. Refuse with `SELLER_DISCOUNT_LIMIT`.
  6. Set the delivery when it is part of the edit, then `settleFreeDelivery`. A loss with `"refuse"` answers `FREE_DELIVERY_LOST`.
  7. Write, publish `order_edited`, answer. An error rolls everything back.
- **`setOrderDelivery`, `confirmCheckoutDelivery`**: `settleFreeDelivery` after the rate is resolved. `setOrderDelivery` uses the free deliveries it receives, and reads them only when there are none given. The checkout then compares `expectedTotal` as today. Keeping the delivery in the checkout decides nothing.
- **`confirmOrderReview`**: its corrections run steps 2 to 7.
- **`applyChatMessage`**: `priceAppliedLines` receives promotions and stored discounts. After it, `settleMessageDiscounts` removes the order discount, then the manual product ones, when the products reach 0.00, and one whose amount reaches a changed price. What it removes is stored with the message. It never checks the cap. A loss of the free delivery is charged.
- **`undoMessageChanges`**: restores the lines with their stored prices and the discounts the message removed, and takes back the free delivery the message won. It adds the refusal `discounts_cover_products`. Undoing is refused with `later_change` if someone changed, after the message, a discount that undoing would restore: the message removed the order discount and the order has one again, or a line whose manual discount the message removed or changed no longer has what the message left on it. A discount that undoing does not restore never blocks: an order discount that the message left in place stays as it is.
- **`previewOrderTotal`** receives the order's products after discounts and the free deliveries, and answers `{ deliveryCharge, total }`.
- **`readDiscountLimit(access)`**, new: `unlimited`, `percent` or `none`, for the screens.

New errors, shared by the seller's writes:

```ts
export type OrderDiscountError =
  | Readonly<{ code: "INVALID_DISCOUNT"; message: string }>
  | Readonly<{ code: "DISCOUNTS_COVER_PRODUCTS"; message: string }>
  /** `given`: a discount was added or raised. `weighs_more`: products were removed or lowered. */
  | Readonly<{ code: "SELLER_DISCOUNT_LIMIT"; message: string; cause: "given" | "weighs_more"; maximum: Money | null; discounts: Money }>
  | Readonly<{ code: "FREE_DELIVERY_LOST"; message: string; reason: "minimum" | "option" | "at_destination"; minimum: Money; products: Money; deliveryCharge: Money; total: Money }>;
```

`maximum: null` means that no cap is defined.

## 6. Domain and typing

### 6.1 `shared/discounts.ts`

```ts
export type DiscountValue = Readonly<{ kind: "percent"; percent: number }> | Readonly<{ kind: "amount"; amount: Money }>;
export type DiscountPeriod = Readonly<{ startsOn: string; endsOn: string | null; switchedOff: boolean }>;
export type DiscountState = "scheduled" | "active" | "off" | "ended";
export type Promotion = Readonly<{ id: string; name: string; value: DiscountValue }>;
export type FreeDeliveryTerms = Readonly<{ id: string; name: string; minimum: Money; zones: Readonly<{ kind: "all" }> | Readonly<{ kind: "some"; zoneIds: readonly string[] }> }>;
export type PricedLine = Readonly<{ regularUnitPrice: Money; unitPrice: Money; promotion: Promotion | null; applied: "none" | "promotion" | "manual" }>;

discountState(period, today): DiscountState;                       // ended before off
promotionPrice(regular, promotion): Money | null;                  // null where it does not apply
priceLine({ regularUnitPrice, promotions, manual }): PricedLine;   // a tie is the promotion's
orderDiscountAmount(value, products): Money;
spreadOrderDiscount(amount, subtotals): readonly Money[];          // largest remainder, ties by position
freeDeliveryFor({ offers, kept, products, zoneId, cost, payment }): FreeDeliveryTerms | null;
discountMaximum(percent, lines): Money;
```

| Type | Why it exists |
| --- | --- |
| `DiscountValue` | A percentage and an amount cannot both be present |
| `DiscountPeriod`, `DiscountState` | The same rule serves both kinds; the state is never stored |
| `Promotion`, `FreeDeliveryTerms` | What the engine needs and what the order freezes; no dates, which only decide whether it is active |
| `PricedLine` | One result for every surface, with the promotion even when it did not win |

Two algorithms are the decision:

- **Reduced unit price:** `half_up(regular × (100 − percent) / 100)`, or `regular − amount`. A promotion that gives 0.00 or less does not apply.
- **Free delivery:** only with a prepaid cost above 0. `kept`, when its minimum and zone are still met; otherwise the offer with the lowest minimum among those met, ties by id. An order without a stored zone takes only offers for all zones.

### 6.2 Order types

```ts
export type ManualDiscount = Readonly<{ value: DiscountValue; reason: string | null; givenBy: Readonly<{ userId: string; name: string }> }>;
/** What a request asks: absent leaves the stored one, `null` removes it. */
export type DiscountRequest = Readonly<{ value: DiscountValue; reason: string | null }> | null;
export type DiscountAuthority = "unlimited" | "capped";
/** Absent on a line that entered without any discount. */
export type LineDiscounts = Readonly<{ regularUnitPrice: Money; promotion: Promotion | null; manual: ManualDiscount | null; orderShare: Money }>;
/** Absent on an order without an order discount or a given delivery. */
export type OrderDiscounts = Readonly<{ order: (ManualDiscount & Readonly<{ amount: Money }>) | null; freeDelivery: FreeDeliveryTerms | null }>;
```

`OrderItem` gains `discounts?: LineDiscounts`, and `OrderAggregate` gains `discounts?: OrderDiscounts` and `deliveryZoneId?: string | null`. They are optional, like `mentionedPrice`, so some thirty files that build lines by hand do not change. `regularUnitPriceOf(item)` and `orderShareOf(item)` are the only readers of an absent value: the unit price and 0.00. Derived, never stored: the applied discount of a line, what it took off, and the delivery given (`deliveryCost − deliveryCharge` with a `freeDelivery`).

Invariants of the aggregate: `unitPrice ≤ regularUnitPrice`; `itemsTotal − discountAmount > 0`; the shares add up to the order discount; a `freeDelivery` implies a prepaid cost above 0 and a charge of 0.

### 6.3 Rules of a line in an edit

| Line | Regular price | Promotion | Manual discount |
| --- | --- | --- | --- |
| Kept, same quantity | The stored one | The stored one, or none | The stored one, or the request's |
| Kept, other quantity | `resolveLineUnitPrice` over the stored regular price | The same | The same |
| New variant of a product already in the order | Current | The best of those stored on that product's lines, or none | The request's |
| New product | Current | The best active one | The request's |

The products already in the order are those before the edit. A manual discount belongs to its line: when an edit removes size M and adds L, L keeps the promotion and starts without a manual discount, unless the request gives one. The cap then treats it as given now.

Messages do change the variant of a line, through `replaceItemVariant`:

| Case | Promotion | Manual discount |
| --- | --- | --- |
| The new variant was not in the order | The best of those stored on that product's lines, or none | The replaced line's, with who gave it |
| It was: the quantities add up on its line | The same | Of the two lines', the one that takes off the most at the new regular price; a tie is the remaining line's. It covers all the units, also when only one of the lines had one |

In both the regular price is the current one for the resulting quantity, and undoing the message restores the lines as they were.

### 6.4 Cap

`checkDiscountCap({ before, after, authority, percent })` is pure and lives in `orders/domain/order-discounts.ts`.

- `unlimited` always passes. Without a cap defined the percentage is 0.
- **Base:** regular price × quantity of every line. **Discounts:** what the applied manual ones take off, on products and on the order.
- To compare, a percentage counts at its exact value and an amount in cents, against the larger of the exact maximum and the maximum in cents. So neither a percentage equal to the cap nor an amount equal to the maximum shown fails by rounding.
- It passes when the order ends within the maximum.
- Above it, with the order within the maximum before: refused.
- Above it, already above before: refused when a manual discount was added or raised, or when some product was removed or lowered and discounts ÷ base grew, leaving out an unchanged percentage on the order. Otherwise it passes.

A manual discount was raised when its value takes off more than the stored one at the same regular price.

### 6.5 Messages

`DoubtReason` gains `{ kind: "discounts_removed" }`. It goes on the change row that caused it, in place of any other reason. No change kind is added: the discounts removed are stored with the message, and undoing restores them.

## 7. Persistence

One migration, `add_discounts`, generated with the Prisma CLI. It only adds tables and nullable or defaulted columns, and replaces constraints. No row is converted.

| Table | Columns | Constraints |
| --- | --- | --- |
| `ProductPromotion` | `id`, `companyId`, `name` (60), `percent Int?`, `amount Decimal(11,2)?`, `currency`, `startsOn`, `endsOn` (`Date`), `switchedOff`, `version`, `createdAt` | One of `percent` (1–99) and `amount` (> 0); `endsOn ≥ startsOn`; unique (`companyId`, `id`) |
| `ProductPromotionProduct` | `companyId`, `promotionId`, `productId` | Key of the three; index (`companyId`, `productId`); composite foreign keys, cascade |
| `FreeDelivery` | `id`, `companyId`, `name`, `minimum`, `currency`, `allZones`, `startsOn`, `endsOn?`, `switchedOff`, `version`, `createdAt` | `minimum > 0`; `endsOn ≥ startsOn`; unique (`companyId`, `id`) |
| `FreeDeliveryZone` | `companyId`, `freeDeliveryId`, `zoneId` | Key of the three; composite foreign keys, cascade from the free delivery and restrict from the zone |
| `SellerDiscountCap` | `companyId` (key), `percent Int?`, `version` | `percent` 1–100 |

All five have `companyId` by default from `app.company_id` and enabled and forced row-level isolation, in the same transaction that creates them.

| Table | New columns | Constraints |
| --- | --- | --- |
| `OrderItem` | `regularUnitPrice Decimal(11,2)?`, `discounts Json?`, `orderDiscountShare Decimal(15,2) @default(0)` | `unitPrice ≥ 0`, `subtotal ≥ 0`; `regularUnitPrice` null or > 0 and ≥ `unitPrice`; share between 0 and `subtotal` |
| `Order` | `discount Json?`, `discountAmount Decimal(15,2) @default(0)`, `freeDelivery Json?`, `deliveryZoneId Uuid?` | `itemsTotal > discountAmount ≥ 0`; `discount` null exactly when the amount is 0; `freeDelivery` null, or charge 0 and cost > 0; `total = itemsTotal − discountAmount + deliveryCharge + extraFeeCharge`, with the rest of `Order_delivery_amounts_valid` |
| `OrderMessage` | `discountsBefore Json?` | Only when the message removed discounts or won a free delivery |

- The three JSON columns and `discountsBefore` have strict Zod schemas, on write and on read. `OrderItem.discounts` is `{ promotion, manual }`. A stored value that does not parse is `INVALID_STORED_DATA`.
- `LineSnapshot`, stored in `OrderItemChange.before` and `after`, gains the optional `regularUnitPrice` and `discounts`; the stored ones keep parsing.
- `deliveryZoneId` has no foreign key: it is part of what was agreed.
- The new checks are added `NOT VALID` and validated in a second transaction of the file, with a bounded lock wait.
- `saveItemChanges` writes changed prices, discounts and shares of every line, not only changed quantities, because the order discount moves the share of all.

Reads: promotions by product ids in one query; free deliveries with their zones in one query. Neither runs per line.

## 8. Contracts between applications

New file `shared/contracts/order-discounts.ts`. Every change is additive for requests and depends on the header for responses.

**Requests.** Optional fields; absent means "keep what is stored" in an edit and "none" in a creation.

| Request | New fields |
| --- | --- |
| `POST /api/orders` | `items[].discount`, `orderDiscount` |
| `PATCH /api/orders/:id/items` | `lines[].discount`, `orderDiscount`, `freeDeliveryLoss: "refuse" \| "accept"` |
| `PUT /api/orders/:id/delivery`, `POST /api/orders/:id/reviews` | `freeDeliveryLoss` |
| Web `save_changes` (`order-edit-schemas.ts`) | The same three |
| Cart `continue` | `lines[].expectedUnitPrice` |

A discount is `{ value: { kind, percent } | { kind, amount }, reason: string | null }`: a whole percentage of 1–100 on a product and 1–99 on the order, a reason of up to 200 characters.

**Responses with `x-order-discounts: 1`:**

| Response | What is added |
| --- | --- |
| Order aggregate, everywhere it is returned | `discounts: { lines: [{ itemId, regularUnitPrice, promotion, manual }], order: { value, reason, givenBy, amount } \| null, freeDelivery: { terms, given } \| null }` |
| `GET /api/orders/catalog`, `GET /api/orders/variant-prices` | Regular prices, plus `promotions` active for each product |
| Seller's quotation | `zoneId` per rate and `freeDeliveries`, the active ones |
| Buyer's quotation | `deliveryCharge` per rate, next to `orderTotal` |
| Review and undo | The new doubt reason and refusal |

`GET /api/orders/discount-limit` is new: `{ kind: "unlimited" } | { kind: "percent", percent } | { kind: "none" }`.

**Installed app, without the header.** Its requests are valid as they are. What it receives has today's exact shape:

| Response | What core sends |
| --- | --- |
| Order aggregate | No new key. `unitPrice` and `subtotal` already reduced. `itemsTotal` minus the order discount, so its rows add up to the total. `deliveryCharge` 0 when given |
| Catalog and variant prices | The sale price and each price by quantity already reduced by the best active promotion. Each price is reduced on its own with the engine, so its estimate equals core's and a full payment is accepted |
| Review | `discounts_removed` becomes the reason of what happened to that line: `removed`, `quantity_set` or `variant_changed` |
| Undo | `discounts_cover_products` becomes `later_change` |

- **Creating from an installed app** never receives a new error code, because it sends no discount. This matters: an unknown code there is retried without end.
- **Editing from it** keeps the discounts and charges a lost delivery. Without the header, `PATCH …/items` and `POST …/reviews` answer `DISCOUNTS_COVER_PRODUCTS` and `SELLER_DISCOUNT_LIMIT` as `400 INVALID_INPUT`, a code it knows: it shows its general error at once, neither repeats the request nor blames the connection, and keeps the edit. A new code would do both. The log keeps the real one.
- **Known limit:** if the seller types there a full payment that includes a delivery that turns out free, core answers today's `PAYMENT_EXCEEDS_BALANCE`. The sale returns for review and nothing is lost.

**New app.** It always sends the header. A sale saved offline before the update has no discount fields and stays valid. The final deployment publishes core before the app.

| Code | HTTP |
| --- | --- |
| `INVALID_DISCOUNT` | 422 |
| `DISCOUNTS_COVER_PRODUCTS`, `SELLER_DISCOUNT_LIMIT`, `FREE_DELIVERY_LOST` | 409 |
| `PRICES_CHANGED` (cart) | 409 |

The public checkout gains, per item, `regularUnitPrice`, and `discountAmount` and `deliveryCharge` for the order. It never carries the promotion, the reason or who gave the discount. The cart refresh gains each variant's promotion values without id or name, and `freeDelivery: { offers: [{ minimum, allZones }], hasAtDestination } | null`, which is null when the store charges no delivery.

## 9. Events and cross-feature integration

No new event or job. A promotion starts and ends when it is read. `order_edited` and `order_delivery_changed` are published as today; a discount-only edit publishes the first, which deducts the stock of an order that became paid.

```text
catalog ──▶ orders ──▶ discounts ──▶ products (names and prices), delivery-settings (zones)
   └──────────────────▶ discounts        invoicing ──▶ orders (stored amounts only)
```

`products` and `delivery-settings` never import `discounts`. `ResolvedDeliveryRate` and `QuotedDeliveryRate` gain `zoneId`, read from the option.

### Readers of `itemsTotal`

It is the products before the order discount, so every reader that shows it next to a total also shows or subtracts the discount.

| Reader | What it does | Task |
| --- | --- | --- |
| `order-json.ts` without the header | Sends it minus the order discount | T2 |
| `quotation-routes.ts`, `previewOrderTotal` | Subtract it | T2, T5 |
| `orders/domain/checkout.ts`, `checkout-sections.tsx`, `checkout-delivery-fields.tsx`, `store-appearance/presentation/preview-fixtures.ts` | Show its row | T5 |
| `sales-summary-repository.ts` with the comment of its type in `summarize-sales.ts`, `assistants/domain/order-projection.ts` | Subtract it, and show its row | T6 |
| `order-view.tsx` | Shows its row | T7 |
| Mobile `order-detail-screen.tsx`, `order-detail-payment-card.tsx`, `order-delivery-screen.tsx` | Show its row | T8 |

`order-1042.fixture.ts` and `sale-document-db.integration.ts` build orders without discounts: the optional fields and the column default leave them as they are.

### Sale documents

| Fact | Source |
| --- | --- |
| v3 has `descuento` per item and `totales.monto_descuento_global` | Confirmed: official documentation, «Factura con descuentos» |
| v2 has `totales.descuentos` with code `02`, whose amount lowers the taxable base, tax excluded | Confirmed: archived v2 page «Descuento Global», October 2025 |
| A later copy of that page marks the calculated amounts of items and totals as removed and keeps `precio_unitario` and `descuentos.monto` | Confirmed: January 2026. It suggests that the provider may calculate from the unit price |
| v2 has no documented discount per item | Confirmed. Another product of the founder sends `items[].descuentos` with code `00`; that it is accepted is not verified |
| v2 accepts a unit value with more than two decimals | Confirmed with six (`184.745763`, «Factura con anticipo») |
| v2 and v3 accept a tax-included unit price with up to ten decimals | **Assumption** |

`SaleDocumentLine` keeps `unitPrice` as the regular price and gains the optional `productDiscount` and `orderDiscountShare`. `total`, `base` and `tax` are net: `unitPrice × quantity − productDiscount − orderDiscountShare`. The tax is split from the net cents of each line, as today, so lines, totals and the order total reconcile to the cent. A line whose net is 0.00 is left out.

Both adapters send the net unit price, `total ÷ quantity` to ten decimals, and the net amounts. The document's total is right whether the provider adds the amounts sent or multiplies the price. For S/ 68.63 in 3 units it sends 22.8766666667, which gives 68.63.

- The PDF and «Detalle» show the regular price, what was taken off and the amount after it on each line, and the order discount in its own row: the sum of the shares.
- The sales note stores the same two optional fields. Stored documents keep parsing. The digests include the new values only when present.
- **Tests without issuing in production:** the fake providers check that totals match under both ways of calculating. Then a company in the provider's «Demo» environment issues criterion 1 and a case of 3 units with a remainder, and its signed XML is compared. A real mismatch would show as `tax_submission_total_differs`.
- **If Demo refuses the decimals:** product discounts stay net, because their unit price is exact in cents, and only the order discount goes in `totales.descuentos`, code `02`. The change stays inside the adapters.

## 10. Mobile

| File | Change |
| --- | --- |
| `domain/order-draft.ts` | Discounts per item and on the order; the shown total comes from the engine; the request carries them |
| `domain/order-estimates.ts` | Estimates from the regular price, the entered promotion and the manual discount |
| `infrastructure/order-api.ts` | The header on every order request; new schemas and error codes; `discountLimit` |
| `features/delivery-settings/infrastructure/quotation-api.ts` | The header; zone per rate and active free deliveries |
| `application/order-operations.ts` | The new refusals of a creation join the reviewable list, so a kept sale returns to the seller |
| `presentation/discount-sheet.tsx` | New: the form of the product, one sheet for product and order |
| `presentation/new-order-screen.tsx`, `product-picker-sheet.tsx`, `delivery-fields.tsx`, `order-items-editor.tsx`, `order-detail-products-card.tsx`, `order-detail-screen.tsx`, `order-detail-payment-card.tsx`, `order-delivery-screen.tsx` | Prices, marks, totals, actions and notices |
| `presentation/order-review-model.ts`, `order-review-modal.tsx` | The new reason, refusal and loss notice |
| Translations | `es` and `pt-BR` |

No SQLite migration: the saved sale is JSON and the new fields are optional. Assumption: the reader of saved sales accepts them absent; T8 verifies it with a sale saved by the current version.

| Situation | Decision |
| --- | --- |
| Offline sale refused by the cap, the limit or an invalid discount | Not retried; it waits for review |
| Offline sale whose promotion changed | Saved with the current one; today's notice of the stored total |
| Unknown answer | Today's verification by id |

## 11. Transactions and concurrency

1. **Order writes** run in today's transaction and under today's order lock. Promotions, free deliveries and the cap are read inside it, without a lock. An order that commits while a promotion is switched off keeps it: it was active when read.
2. **Two sellers** on the same order: the second has an old items revision, whose digest includes discounts, and gets `ORDER_CHANGED`. An order without discounts keeps today's digest.
3. **Cap:** each save checks the whole order under its lock, so splitting a discount in two requests does not pass it.
4. **Two administrators:** the row lock and `version`. The second gets `DISCOUNT_CHANGED`.
5. **Repeated creation of a discount:** the client's id. The same content answers the stored one.
6. **Continuar twice:** today's rule by order id.
7. **Stock:** deducted inside the transaction of the edit. If it does not fit, the edit is saved and the order waits.

## 12. Code organization

| Place | Content |
| --- | --- |
| `shared/discounts.ts`, `shared/contracts/order-discounts.ts` | Engine and order contracts |
| `features/discounts/domain/` | `promotion.ts`, `free-delivery.ts`, `seller-cap.ts`: parsers, transitions and list order |
| `features/discounts/application/` | One file per use case of 5.1 |
| `features/discounts/infrastructure/` | `promotion-repository.ts`, `free-delivery-repository.ts`, `seller-cap-repository.ts`, `active-discounts.ts` |
| `features/discounts/presentation/` | List, two forms, product dialog, cap card, form schemas |
| `features/discounts/composition.ts` | Use cases and the three capabilities |
| `features/orders/domain/order-discounts.ts` | Manual discounts, order discount, limit, cap |
| `features/orders/domain/order-state-machine.ts` | The amounts of the aggregate and `settleFreeDelivery` |
| `features/orders/domain/message-discounts.ts` | `settleMessageDiscounts` and what undo restores |
| `features/orders/discount-composition.ts` | The reads and log callbacks that every order use case receives |
| `features/orders/infrastructure/order-discounts-row.ts` | Schemas of the stored JSON |
| `features/orders/presentation/discount-dialog.tsx`, `discount-refusal-dialog.tsx`, `free-delivery-loss-dialog.tsx` | Seller's web UI |
| `app/routes/` | `discount-list.tsx`, `promotion-form.tsx`, `free-delivery-form.tsx` |
| `app/components/ui/reduced-price.tsx` | The struck-through and reduced price with its spoken text, for seller, catalog and checkout |

Web and mobile use the design system: `Combobox`, `Select`, `Dialog`, `Button` and toasts. Modal messages are plain text. Every text goes through i18n in Spanish and Portuguese.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `discount_saved` | info | `features/discounts/composition.ts` | `["companyId","userId","discountId","kind","created","productCount","zoneCount"]` |
| `discount_switched` | info | same | `["companyId","userId","discountId","kind","on"]` |
| `seller_cap_saved` | info | same | `["companyId","userId","defined"]` |
| `unable_to_save_discount`, `unable_to_read_discounts` | error | repositories | `["companyId","operation","errorCode","err"]` |
| `order_discount_refused` | info | `features/orders/discount-composition.ts` | `["companyId","userId","orderId","errorCode","cause"]` |
| `free_delivery_loss_refused` | info | same | `["companyId","orderId","reason"]` |
| `chat_discounts_removed` | info | same | `["companyId","orderId","messageId","orderDiscount","lineCount"]` |
| Today's creation and edit completion events | info | `features/orders/composition.ts` | They gain `["promotedLines","manualLines","orderDiscount","freeDelivery"]`, counts and booleans |

Never logged: amounts, percentages, names of promotions or people, reasons, credentials.

## 14. Tests

**Unit, `shared/discounts.test.mjs`**

- `test("29.90 with 15 % is 25.42 and three are 76.26")`
- `test("the largest of promotion and manual applies and a tie is the promotion's")`
- `test("the promotion applies to the price the quantity gives")`
- `test("a promotion that reaches the price or rounds it to zero does not apply")`
- `test("a promotion is active from its first day to its last, both included")`
- `test("an ended discount is ended even when it was switched off")`
- `test("the shares of the order discount add up to it and never exceed a line")`
- `test("a kept free delivery wins while met; otherwise the lowest minimum met")`
- `test("free delivery never covers a delivery paid at destination or one at zero")`

**Unit, core**

- `test("2 polos at 50 with 20 %, 10 % on the order and 10 of delivery total 82")`
- `test("removing a manual discount returns to the promotion the line entered with")`
- `test("another size of a product already in the order keeps its promotion")`
- `test("a size replaced in an edit does not keep the manual discount")`
- `test("two lines that a message turns into one keep the largest manual discount for all the units, also when only one had it")`
- `test("a new product in an edit takes the active promotion")`
- `test("an unchanged discount keeps who gave it and a new value takes the person who saves")`
- `test("a discount that leaves the products at zero is refused")`
- `test("a percentage equal to the cap never fails by rounding")`
- `test("splitting a discount between product and order does not pass the cap")`
- `test("an order already above the cap accepts a higher quantity and refuses a removal that weighs more")`
- `test("without a cap a seller's removal is refused, and adding products passes")`
- `test("without a cap a seller lowers or removes a discount and cannot raise it")`
- `test("an edit that loses the free delivery is refused with the reason and the amounts, or charged when accepted")`
- `test("a message that leaves the products at zero removes the order discount first")`
- `test("undoing that message restores the line and the discount")`
- `test("a message is not undone over a discount given after it")`
- `test("choosing store pickup leaves the discounted products to charge and the order is paid and delivered")`
- `test("a complete creation passes every field of the order to createOrder")`
- `test("a cart with a changed price creates no order and takes no number")`
- `test("an order without discounts keeps its items revision")`
- `test("the net lines and their tax add up to the order total")`
- `test("the provider's total is the order's when it adds the lines and when it multiplies the price")`
- `test("a document stored before discounts still reads")`

**Core integration**

- `test("a company cannot read or change another's promotions, free deliveries or cap")`
- `test("saving the same new promotion twice stores one")`
- `test("the second of two edits of a promotion is refused")`
- `test("a discount that reaches what was paid deducts the stock in the same save")`
- `test("a request without the header answers today's exact order, catalog, prices, review and undo")`
- `test("an installed app creates a sale in promotion paid in full")`
- `test("an installed app edits a quantity and keeps the discounts")`
- `test("an installed app's edit refused for its discounts answers a code it knows")`
- `test("a free delivery still charges the additional charge")`
- `test("the summary and the best sellers count what was charged")`
- `test("a seller is refused by the server on every route that gives a discount")`
- `test("a seller cannot open or call Descuentos")`

**Mobile**

- `test("the sheet shows what it takes off and what remains")`
- `test("an offline sale refused by the cap returns for review with its discount")`
- `test("a sale saved by the previous version is still sent")`
- `test("losing the free delivery asks before saving")`
- `test("the rows add up to the total with an order discount")`

**Web E2E, happy path:** `test("a promotion is created and the buyer pays the reduced total")`, `test("a seller gives a discount and the order, the link and the document show it")`.

**Pending manual checks:** the provider's Demo environment, with the founder's approval; the current production APK against the branch: open an order with the three discounts, create a sale in promotion, edit a quantity, and have an edit refused for its discounts.

## 15. Limits and checks during implementation

- **Left out:** what the product leaves out, and any screen for discounts in the in-store sale. No loss, duplication or blocking follows from it.
- **Risk to flag:** the archived v2 documentation is titled «pronto dejará de funcionar». This feature does not depend on it, because both adapters are covered, but issuing by default does.
- An edit that wins a free delivery is not anticipated on screen; the saved total is notified as today.
- **Verify in T0:** that a price by quantity higher than a reduced sale price breaks no reader. It happens when an amount applies to one and not to the other.
- **Verify in T3:** what private designs draw as the price; each one shows the reduced price.
- **Verify in T6:** the pdfkit layout with the extra row; the reserved height of the totals grows.
- **Merging PR #661:** it guards `PUT /:id/delivery` inside `api-routes.ts`. After the merge the guard goes in `order-delivery-routes.ts`; its coverage test fails if it is lost.
- **POS:** `pricing` is required in `createOrder`. Whichever branch merges second makes the in-store sale pass `"regular"`.
- **Migrations:** if another branch's migration reaches main first, this one is regenerated to sort after it.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1   T0 engine, storage and contracts
Wave 2   T1 Descuentos (web) │ T2 orders that hold discounts
Wave 3   T3 catalog and cart │ T4 manual discounts and cap │ T5 free delivery and checkout │ T6 documents and figures
Wave 4   T7 seller's web │ T8 mobile │ T9 messages and undo
Wave 5   T10 permissions: starts when PR #661 is in main and main is merged into the integration branch
```

| Task | Depends on | Expected lines, tests included |
| --- | --- | --- |
| T0 | — | 1,050 |
| T1 | T0 | 1,450 |
| T2 | T0 | 1,350 |
| T3 | T2 | 1,150 |
| T4 | T2 | 1,250 |
| T5 | T2 | 1,050 |
| T6 | T2 | 1,100 |
| T7 | T4, T5 | 1,250 |
| T8 | T4, T5 | 1,400 |
| T9 | T4 | 900 |
| T10 | T1, T7, T8, T9 and PR #661 in main | 700 |

The line counts are estimates made before writing code. A task that passes 1,500 tells the coordinator before going on.

**11 tasks.** Why not fewer:

- T0 with T2 would pass 1,500 lines, and T1 would wait for the order model, which it does not need.
- T4 with T5 would pass 1,500 lines. They are two flows: what a person gives in a sale or an edit, and what the store gives with a delivery. T9 needs only the first.
- T3, T5 and T6 work on the catalog, the checkout and invoicing; any two together pass 1,500 lines.
- T7, T8 and T9 are web, mobile and the message domain; any two together pass 1,500 lines.
- T10 waits for another pull request.

**No file is shared within a wave.** Four things of the earlier waves make it possible:

| Shared place | How it stops being shared |
| --- | --- |
| `shared/contracts/` | T0 writes every contract change of section 8. Until T4 and T5, core ignores the new request fields; no client sends them before wave 4 |
| `app/locales.ts` | T0 registers three text files: `discount-texts.ts` (T1), `order-discount-texts.ts` (T7) and `message-discount-texts.ts` (T9). T3 writes in `storefront-texts.ts` and T5 in `checkout-customer-texts.ts`, already registered |
| `orders/composition.ts` | T2 creates `orders/discount-composition.ts` with the reads and the log callbacks, and spreads it in the wiring of every order use case. Later tasks add a dependency only to the type of their use case |
| `orders/presentation/api-routes.ts` | T2 moves `PUT /:id/delivery` to `order-delivery-routes.ts` (T5), as `order-items-routes.ts` does, and creates `order-discount-errors.ts` with the HTTP answer of each error. `api-routes.ts` is then only T4's |

`order-state-machine.ts`, `order-repository.ts` and `create-complete-order.ts` are complete in T2; no later task writes them. `create-order.ts` passes from T2 to T4, and `set-delivery.ts` from T2 to T5, one wave later.

**What cannot ship before T10:**

| From | Surface | What is missing |
| --- | --- | --- |
| T1 | The three pages of «Descuentos», their actions and the menu entry | `discounts.manage` |
| T4 | `POST /api/orders`, `PATCH /api/orders/:id/items`, `POST /api/orders/:id/reviews`, and the web actions of «Nueva venta» and `save_changes` | The cap: every person gives discounts as `"unlimited"` |
| T4 | `GET /api/orders/discount-limit` | A permission |
| T5 | `PUT /api/orders/:id/delivery` in its new file | The guard that PR #661 puts on it in the old one |
| T7 | Discount actions in «Nueva venta», the order and the review | The seller's view |
| T8 | A new build of the app | The seller's view. It is published only after core with T10 is in production |

Nothing of this feature reaches main in parts, T3, T6 and T9 included: all stays in the integration branch, and the final pull request opens for merge only with T10 done and #661 in main. The two coverage tests of #661 fail while a page or route lacks its permission.

### T0. Engine, storage and contracts

**Scope:** `shared/discounts.ts`; the migration with every table and column; the stored-row schemas and reads of promotions, free deliveries and cap, with the three capabilities; every contract change of section 8; the header helper; the `ReducedPrice` component with its story; the three text files, registered.
**Out of scope:** any change of behavior in orders, catalog or documents; writing promotions.
**Acceptance criteria:**
1. The engine gives S/ 76.26 for 3 × S/ 29.90 with 15 %, S/ 6.40 and S/ 8.00 around the price by quantity, and an order discount of S/ 8.00 on S/ 80.00.
2. A promotion that ends on 27/12 is active at 23:59 of that day in Lima and not at 00:00 of the 28th.
3. `activePromotions` reads the promotions of several products with one query and never another company's.
4. The database refuses a line above its regular price, a total that does not match its parts, and a given delivery with a charge.
5. The orders, contracts and tests of today pass without a change.

**Tests:** all of `shared/discounts.test.mjs`; the integration one of isolation, for reads.
**Files:** modifies `apps/core/prisma/schema.prisma`, `shared/contracts/{orders,order-items-edit,order-review,order-message-undo,quotations,order-checkout}.ts`, `app/locales.ts`. Creates the migration, `shared/discounts.ts`, `shared/contracts/order-discounts.ts`, `discounts/infrastructure/{active-discounts,discount-rows}.ts`, `discounts/composition.ts`, `src/shared/presentation/reads-discounts.ts`, `app/components/ui/reduced-price.tsx` and the text files. Pattern: `shared/volume-prices.ts` and the migration of `ProductVariantVolumePrice`.
**Implementation notes:** index (`companyId`, `zoneId`) on `FreeDeliveryZone`, because deleting a zone checks its restrict foreign key.
**Review:** own — money, migration, isolation, contract with installed apps.
**Depends on:** nothing.

### T1. «Descuentos» on the web

**Scope:** the use cases of 5.1; list, both forms, product dialog, cap card, switch dialogs, verification of a lost answer; the menu entry.
**Out of scope:** permissions; applying anything to an order.
**Acceptance criteria:**
1. A promotion of 20 % created for a product appears «Activa» and `activePromotions` answers it.
2. The lost answer of a creation ends, after verifying, with one promotion.
3. The second of two administrators gets «Este descuento cambió mientras lo editabas.» with **Recargar**.
4. A promotion of S/ 10.00 on a product lowered to S/ 8.00 shows «No se aplica a 1 producto»; the same for a new variant of S/ 9.00 and a price by quantity of S/ 7.00.
5. A free delivery without an end date stays «Activa»; one for some zones without any zone is refused.
6. An ended promotion opens read-only.

**Tests:** the integration ones of promotions, and isolation for writes.
**Files:** creates the rest of `features/discounts/` and the three routes; modifies `discounts/composition.ts`, `discount-texts.ts`, `app/routes.ts` and the private menu. Pattern: `product-categories.tsx` and the delivery zones editor.
**Permissions, changed after PR #661 reached main (coordinator):** T1 adds `discounts.manage` to the role map and guards its routes, loaders, actions and menu entry with it, because the coverage tests of that PR require a declared permission on every new surface. T10 keeps `discounts.unlimited`, the seller's cap and the seller's views, and checks T1's guards.
**Implementation notes:** `listDiscounts` counts the products that an amount does not reach in one aggregated query for the promotions of the page, not one per row.
**Review:** own — concurrency, idempotency and isolation of new tables.
**Depends on:** T0.

### T2. Orders that hold discounts

**Scope:** the order types, invariants and persistence, `saveItemChanges` included; the items revision; the shares; `setDelivery`, `settleFreeDelivery`, `previewOrderTotal` and `replaceItemVariant` with discounts; the zone in the resolved rate; `createOrder` with `pricing` and active promotions; `createCompleteOrder` passing its whole input, as in 5.2, and handing over the free deliveries; the types of `discounts` in `CreateOrderInput` and of the free deliveries in `SetDeliveryInput`; both versions of the aggregate, the sale catalog and the variant prices; `discount-composition.ts`, `order-delivery-routes.ts` and `order-discount-errors.ts`.
**Out of scope:** applying the `discounts` of a creation, which the strict schema of `createOrder` refuses until T4; deciding a free delivery in a use case; catalog orders, which keep the regular price until T3.
**Acceptance criteria:**
1. With an active promotion of 20 %, `POST /api/orders` with 2 polos at S/ 50.00 stores S/ 80.00, the regular price 50.00 and the promotion.
2. Without the header, that order parses with today's schema and the sale catalog shows S/ 40.00; a sale paid in full with those prices is accepted.
3. An order stored with a line discount, an order discount and a given delivery reads back equal and totals S/ 82.00 in the reference case.
4. An order without discounts reads as before and keeps its items revision.
5. `PUT /:id/delivery` answers as before from its new file.
6. `createCompleteOrder` hands `createOrder` every field of `CreateOrderInput`, `pricing` and the line and order discounts included. The test's input is typed `Required<CreateOrderInput>`, so a field added later does not compile until the test covers it.
7. A sale with a delivery reads the free deliveries once, before it takes its number, and `setDelivery` receives them.

**Tests:** from core unit, the total of 82, the items revision and the complete creation; from integration, the header for order, catalog and prices, and the installed app's paid sale.
**Files:** modifies `orders/domain/{order,order-state-machine,order-revisions}.ts`, `orders/application/{create-order,create-complete-order,register-immediate-sale,resolve-delivery-selection,set-delivery}.ts`, `orders/infrastructure/order-repository.ts`, `orders/presentation/{order-json,api-routes}.ts`, `orders/composition.ts`, `delivery-settings/domain/selected-delivery-rate.ts`. Creates `orders/infrastructure/order-discounts-row.ts`, `orders/discount-composition.ts`, `orders/presentation/{order-delivery-routes,order-discount-errors}.ts`. Pattern: how the extra fee entered the aggregate.
**Implementation notes:** in a creation, promotions and free deliveries are read before `allocateOrderNumber`, which locks the company's row until the commit. `saveItemChanges` keeps its single batched `UPDATE … FROM (VALUES …)` when it writes the discounts and shares of every line.
**Review:** own — money, concurrency and contract with installed apps.
**Depends on:** T0.

### T3. Catalog and cart

**Scope:** reduced prices in the list, the product page, home sections, every theme and private design; the cart with the engine; the free delivery line; promotions in catalog orders; `expectedUnitPrice` and `PRICES_CHANGED`.
**Out of scope:** the checkout.
**Acceptance criteria:**
1. With 20 % active, the list and the product show S/ 50.00 struck through and S/ 40.00, and «Desde» the lowest reduced price.
2. With S/ 80.00 and a minimum of S/ 100.00 the cart says «Te faltan S/ 20.00 para la entrega gratis.»; the five situations of the product have their text.
3. The promotion ends with the cart open: **Continuar** creates no order, shows the new subtotal, and the next one continues.
4. The cart of Friday at S/ 100.00 opens a new order of S/ 80.00 on Saturday; without a change it reopens the same one.
5. If promotions cannot be read, the catalog shows its load error, never the regular price.
6. The page carries neither the name nor the dates of the promotion.

**Tests:** the cart unit test.
**Files:** modifies `products/domain/catalog-product.ts`, `products/infrastructure/catalog-products-repository.ts` (the card's lowest price per variant), `catalog/application/{browse-catalog,continue-to-checkout}.ts`, `catalog/{browse,cart}-composition.ts`, `catalog/presentation/cart-schemas.ts`, `orders/application/create-catalog-order.ts`, `orders/domain/catalog-order.ts`, `app/lib/catalog-cart-storage.ts`, `app/routes/catalog-cart.tsx`, `app/components/catalog-*.tsx`, `app/storefront/` with its `layouts/` and texts. Pattern: how the cart handles `volumePrices`.
**Implementation notes:** the product list, each group of home sections and the cart refresh read their promotions with one `activePromotions` call for all the products shown, never one per product or section. A catalog order reads its promotions before it takes its number.
**Review:** own — prices shown to the buyer and order creation.
**Depends on:** T2.

### T4. Manual discounts and cap

**Scope:** `order-discounts.ts`: manual and order discounts, limit and cap; creation, edit and the corrections of a review with discounts; the loss of the free delivery in those edits, with `settleFreeDelivery` of T2; the refusals for installed apps; `discount-limit`; stock and payment state after a discount-only edit. `discountAuthority` is a required input that every entry point passes as `"unlimited"` until T10.
**Out of scope:** screens; messages and undo; setting a delivery outside an edit; permissions.
**Acceptance criteria:**
1. With authority `"capped"` and 10 %, a second discount of S/ 5.00 over S/ 100.00 is refused with a maximum of S/ 10.00, also when split.
2. S/ 72.00 received on S/ 80.00: a discount of S/ 8.00 leaves the order paid with its stock deducted; removing it leaves S/ 8.00 to collect and the stock untouched.
3. After the promotion ends, raising the kept polo to 3 keeps the 20 %, and a new «Gorra» enters at its regular price.
4. A line of size M with 20 % of promotion and 30 % by hand is replaced in an edit by one of size L: L has the 20 % and no manual discount. A seller with a cap of 10 % who sends 30 % for L is refused.
5. S/ 30.00 off S/ 100.00 by an administrator, and a seller without a cap: removing S/ 40.00 in products is refused; removing the discounts too, or adding products instead, is saved.
6. 100 % on the order is refused; 100 % on one product passes while another charges.
7. Removing a product that loses the free delivery with `"refuse"` saves nothing and answers S/ 96.00, S/ 12.00 and S/ 108.00; with `"accept"` it saves them. A review correction does the same.
8. Without the header, an edit keeps the discounts, and a refusal because of them answers `400 INVALID_INPUT`.

**Tests:** the unit ones of edits, limit, cap and loss; the integration ones of stock and of the installed app's edit and refusal.
**Files:** modifies `orders/domain/order-edit.ts`, `orders/application/{create-order,edit-order,apply-items-edit,confirm-order-review}.ts`, `orders/presentation/{api-routes,order-items-routes,order-review-routes,order-edit-schemas}.ts`, and the access they pass in `app/routes/{order-new,order-detail}.tsx`. Creates `orders/domain/order-discounts.ts` and `orders/application/read-discount-limit.ts`. Pattern: `order-edit.ts`.
**Implementation notes:** in a creation, the cap is read before `allocateOrderNumber`.
**Review:** own — money, concurrency, stock, contract.
**Depends on:** T2.

### T5. Free delivery and checkout

**Scope:** `settleFreeDelivery` when a sale is created with a delivery, when a delivery is set and when the buyer confirms; `freeDeliveryLoss` when setting a delivery; both quotations; the buyer's checkout with every discount; the storefront preview.
**Out of scope:** the seller's screens; edits of a saved order (T4).
**Acceptance criteria:**
1. S/ 120.00 with S/ 12.00 of delivery and free delivery from S/ 100.00: an order stored with 10 % off charges S/ 108.00 with the delivery free; with 20 %, S/ 108.00 with the delivery charged.
2. An agency paid at destination keeps «Pago en destino». A prepaid one with an additional charge of S/ 5.00 charges only the S/ 5.00.
3. An order of S/ 50.00 with S/ 49.00 off and S/ 10.00 of delivery goes from S/ 11.00 to S/ 1.00 when the buyer chooses store pickup, and is paid and delivered as any other.
4. A free delivery that ended before confirming answers the new total, records nothing and keeps the form.
5. The checkout shows «Gratis» on the covered option and the order discount's amount, and neither the reason nor who gave it.
6. A district outside the zones pays the delivery; an order that already had it free keeps it after switching it off.
7. The storefront preview's rows add up to its total.

**Tests:** the unit ones of free delivery and store pickup; the integration one of the additional charge.
**Files:** modifies `orders/application/{set-delivery,checkout}.ts`, `orders/domain/checkout.ts`, `orders/presentation/order-delivery-routes.ts`, `delivery-settings/domain/quotation.ts`, `delivery-settings/presentation/quotation-routes.ts`, `delivery-settings/infrastructure/quotation-api.ts`, `app/routes/checkout.tsx`, `app/components/checkout-*.tsx`, `app/checkout-customer-texts.ts`, `store-appearance/presentation/preview-fixtures.ts`. Pattern: how `extraFee` reaches the quotation and the checkout.
**Implementation notes:** a creation already hands over the free deliveries that T2 reads before `allocateOrderNumber`; `setOrderDelivery` does not read them again.
**Review:** own — money, concurrency, contract.
**Depends on:** T2.

### T6. Sale documents, figures and assistants

**Scope:** document lines with discounts, both adapters, their fakes, the sales note, the PDF and «Detalle»; the summary and the best sellers; **Ver pedido** and the assistants' figures. Its tests store orders with their discounts, so it needs only T2.
**Out of scope:** the assistants' product tools; issuing in Demo.
**Acceptance criteria:**
1. The boleta, factura and sales note of the order of S/ 82.00 show the promotion, the order discount and S/ 82.00.
2. 3 units with a remainder add up to the order's total in the fake that adds and in the one that multiplies.
3. A given delivery has no «Entrega» line and a product at 0.00 is left out.
4. A document issued before this change downloads the same.
5. The summary gives S/ 72.00 in products, S/ 10.00 in deliveries and S/ 82.00 in sales; the polo, S/ 72.00.
6. **Ver pedido** shows each discount, its value, what it took off and the delivery given.

**Tests:** the unit ones of documents and the integration one of figures.
**Files:** modifies `invoicing/domain/{sale-document,sale-document-lines,sale-document-digest,sales-note}.ts`, `invoicing/infrastructure/sale-document-rows.ts`, `invoicing/infrastructure/countries/peru/{factpro,sale-document-pdf}/`, the issue dialogs and `invoicing-texts.ts`, `orders/infrastructure/{sales-summary,sold-variants}-repository.ts`, `orders/application/summarize-sales.ts`, `assistants/domain/{order,sales}-projection.ts`. Pattern: how the extra fee became a line.
**Review:** own — money and external integration.
**Depends on:** T2.

### T7. Seller's web

**Scope:** «Nueva venta» and the order: picker, marks, discount dialog, totals, delivery options, refusal and loss dialogs, live document sentence; the same two dialogs in the order review; the header in the web clients.
**Out of scope:** the new doubt and its text (T9); the seller's view by permission.
**Acceptance criteria:**
1. The reference order shows «Subtotal» S/ 80.00, «Descuento» −S/ 8.00, «Entrega» S/ 10.00 and «Total» S/ 82.00, amounts alone in the right column.
2. Typing 10 % on S/ 80.00 shows «Rebaja S/ 8.00. Quedan S/ 72.00.».
3. **Volver** in the loss dialog saves nothing and keeps the edit; the district outside the zones names the option, not the minimum.
4. **Quitar descuentos** removes the manual ones from the edit without saving. In the order review it travels with the confirmation as `removeDiscounts: true`, optional: core removes every manual discount, of the products and of the order, in the same items step as the corrections.
5. Removing size M with a manual discount and adding L shows L's price without it before saving.
6. An order without discounts shows today's rows.
7. A review whose correction loses the free delivery asks first.
8. After a cancellation, a wallet match or a review, the screen still shows the discounts.

**Tests:** view-state unit tests; both web E2E.
**Files:** modifies `orders/presentation/{order-view,order-view-state,order-products-card,product-picker-dialog,rated-delivery-form,save-changes-outcome,saved-delivery-card,order-review-dialog,order-review-session}.ts(x)`, the clients `orders/presentation/{cancellation-client,order-review-client,wallet-match-client,variant-prices-client,use-catalog-search}.ts`, `app/routes/{order-new,order-detail}.tsx`, `order-discount-texts.ts`. Creates the three dialogs. Pattern: `void-payment-dialog.tsx`.
**Review:** own — totals and discounts that are shown and sent.
**Depends on:** T4, T5.

### T8. Mobile

**Scope:** section 10 complete, except the seller's view by permission.
**Out of scope:** managing promotions; publishing a new build.
**Acceptance criteria:**
1. A sale with a promotion, 10 % on the order and a full payment is saved at the total shown.
2. A discount is given, edited and removed inside **Editar** and goes with the same save.
3. An offline sale refused for its discount returns for review with it marked, and is not retried.
4. A sale saved by the previous version is sent.
5. Losing the free delivery asks before saving, also from the review and the delivery screen.
6. A review with the reason `discounts_removed` shows «Se quitaron los descuentos porque cubrían todo el pedido.».
7. The rows of the payment card and of the delivery screen add up to the total with an order discount.

**Tests:** the five mobile ones.
**Files:** those of section 10. Pattern: `product-picker-sheet.tsx`.
**Review:** own — money and contract between mobile and core.
**Depends on:** T4, T5. The reason of criterion 6 is in the contract since T0.

### T9. Messages and undo

**Scope:** promotions and kept discounts in chat orders; two lines that become one; removal when they cover everything; the doubt and its text on the web; undo; what review and undo answer without the header.
**Out of scope:** the mobile review (T8); the dialogs of the web review (T7).
**Acceptance criteria:**
1. «Quiero un polo» with 20 % active creates the order at S/ 40.00; «¿me haces un descuento?» changes no price.
2. The mentioned price note disappears when the promotion already gives it.
3. Polo S/ 50.00, «Gorra» S/ 20.00 and S/ 30.00 off: the message that removes the polo leaves the «Gorra» at S/ 20.00 without a discount, «Con duda»; undoing it restores the three.
4. In that same order, someone gives S/ 5.00 off after the message: undoing it is refused with `later_change` and the S/ 5.00 stay. A message that removed only a product discount, with the order discount in place and untouched, is undone.
5. A message changes M, with 10 % by hand, to L, with 20 % by hand and already in the order: one line of L remains with both quantities and 20 %. If only M had one, of 30 % on 1 unit, and L had 10 units, the 11 have 30 %. Undoing it restores both lines.
6. A message that would exceed the cap is applied.
7. Undoing a message that would leave the products at zero is not offered.
8. Without the header, that review parses with today's schema.

**Tests:** the unit ones of messages and undo; the header test for review and undo.
**Files:** modifies `orders/domain/{chat-order,message-changes,order-review}.ts`, `orders/domain/reader/decision.ts`, `orders/application/{apply-chat-message,undo-message-changes,load-order-review}.ts`, `orders/infrastructure/message-change-repository.ts` (it stores and reads `discountsBefore`), `orders/presentation/{order-review-json,order-review-routes,order-review-texts,message-undo-routes}.ts`, `message-discount-texts.ts`. Creates `orders/domain/message-discounts.ts`. Pattern: `price_noted` in the same files.
**Review:** own — money, concurrency and contract.
**Depends on:** T4.

### T10. Permissions

**Changed after PR #661 reached main (coordinator):** `discounts.manage` and the guards of «Descuentos» arrive with T1; every other task declares on its new endpoints the permission of PR #661 that today's equivalent endpoint has.

**Scope:** `discounts.manage` and `discounts.unlimited` in the role map; the guard or authority of every surface of the table above; the menu entry; the seller's view on web and mobile («Tu máximo…», lower or remove only).
**Out of scope:** new roles; any change to the calculation or to the cap rule.
**Acceptance criteria:**
1. A seller that opens «Descuentos» gets the no-access page and has no menu entry; a direct call gets `PERMISSION_DENIED`.
2. With a cap of 10 % a seller is refused by the server when creating, editing and reviewing, with the maximum and the other discounts.
3. Without a cap the seller sees no action to give one, lowers the administrator's S/ 30.00 to S/ 20.00, and cannot raise it.
4. The administrator lowers the cap while a seller sells: the save is refused with the new maximum.
5. The two coverage tests of PR #661 pass.
6. No entry point passes a fixed `"unlimited"`.

**Tests:** the last two of core integration.
**Files:** modifies `users/domain/role-permissions.ts`, the routes of T1, the order routes and actions, `order-delivery-routes.ts`, the private menu, the order view, `discount-dialog.tsx`, the mobile sheet and screens. Pattern: `settings.manage` in PR #661.
**Review:** own — permissions.
**Depends on:** T1, T7, T8, T9 and PR #661 in main.

### T11. Join the in-store sale of main

**Added by the coordinator:** the in-store sale and the cash register (PR #672) reached main before this branch.

**Scope:** merge `origin/main` into the branch of this task and resolve its conflicts keeping both behaviors. The in-store sale charges the normal price and holds no discount.
**Out of scope:** discounts in the in-store sale; any other change.
**Acceptance criteria:**
1. An in-store sale of a product in promotion charges its normal price, by quantity included, and stores no discount and no free delivery (product criterion 29): it passes `pricing: "regular"`.
2. If an order of an in-store sale can be edited or corrected afterwards, that edit gives it no automatic promotion and core refuses a manual discount on it; its screens offer none.
3. The cash register, its closing amounts, the sales summary and the documents count what was charged, for in-store sales and for orders with discounts.
4. The permissions of both features hold for the administrator and for the seller, in the role map, the menu and the coverage tests.
5. The migrations of main stay untouched, the one of this branch sorts after them, and a new database and one with main's migrations end with the same schema.

**Tests:** core integration of criteria 1 and 2; the existing ones of both features pass.
**Files:** those of the merge.
**Review:** own — money, permissions and migration.
**Depends on:** T10.

### Final verification

- The 42 criteria of the product with an administrator and a seller; criterion 29 only if the in-store sale is in main.
- The pending manual checks of section 14.
- The product's rules pass to the permanent documents its status line names, and both drafts are deleted.

## 17. Questions decided by the review gate

The founder confirms them in the final pull request.

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| How do discounts reach the invoicing provider and the tax authority? | Net prices: each product is sent at what was charged for it | Design reviewer in round 1, kept on approving round 2 | The total and the tax reconcile to the cent by construction, and no undocumented field is used | Discount fields: v2 documents only the order one, and its amounts exclude tax, which can move the total by a cent |

**What the founder confirms with it:** the electronic document (XML), which the seller can download, and the tax authority's lookup show the reduced price and do not say that there was a discount. The PDF that Yoyos draws, the one sellers and buyers get for boletas, facturas and sales notes, does show each discount.

### Decided unless objected

Routine decisions the founder can still change; the review gate did not object to any:

- Installed apps are recognized by the absence of a header and keep today's shapes; they see reduced prices as normal prices.
- In an installed app, a full payment that includes a delivery that turns out free is refused with today's message.
- In an installed app, a change refused because of the discounts says «No se pudieron guardar los cambios. Inténtalo de nuevo.», without the reason; in its review, «No se pudo guardar la revisión. Inténtalo de nuevo.».
- The notice of losing the free delivery appears after core answers, with its amounts, and not before sending.
- An order keeps one promotion per product line: the one that took off the most when it entered.
- Changing the size of a product on the seller's screens is removing one line and adding another: it keeps the promotion but not the discount given by hand. A seller whose cap is lower than that discount, or who has none, cannot give it back. By chat it keeps both.
- When a message turns two sizes into one line, that line keeps, for all its units, the manual discount that takes off the most of the two. Also when only one had it: 30 % given on 1 unit of M reaches the 10 units of L that were already in the order, so 11 units are charged with 30 % off.
- A message is not undone if someone changed, after it, a discount that undoing would restore. A discount that undoing does not restore never blocks it.
- A manual discount that takes off nothing, or no more than the promotion, is not stored.
- Orders with a delivery set before this feature only win free deliveries for all zones.
- «Descuentos» is not a feature that a business switches on: every business has it.
- Everything waits in the integration branch until PR #661 is in main.

### Question during implementation: a line at S/ 0.00 and installed apps

**Answer:** the line at S/ 0.00 stays (100 % on one product while others charge). **Decided by:** a product reviewer. **Reason:** installed apps can read it: they parse orders with `orderAggregateSchema`, which accepts zero, checked by running the contracts of app builds v9, v10 and `main`; the order list carries no lines. The screen was not opened in an installed app. **Discarded:** leaving always something to charge on each product, which removes the gift inside an order that the product definition allows. `orderItemSchema` must accept zero, because core answers `GET /api/orders/:id` with it.
