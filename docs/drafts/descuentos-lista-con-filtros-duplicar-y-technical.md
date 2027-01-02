# «Descuentos» on the web and the savings line of the checkout: technical design

**Status:** design closed, pending implementation. The architecture review gate approved it in round 1; the founder confirms [its decisions](#17-questions-decided-by-the-review-gate) in the final pull request. 2027-01-02. Based on [descuentos-lista-con-filtros-duplicar-y.md](descuentos-lista-con-filtros-duplicar-y.md), which fixes every behavior and text. Base: `descuentos-lista-con-filtros-duplicar-y` at `f600b6dbf`.

## 1. Technical goal

«Descuentos» filters, counts and pages the discounts of the business in one read, with the orders that used each one. A form can start from an existing discount and saves it as a new one through today's use cases. The sellers' cap is read and written from «Equipo» through a JSON route. The public checkout receives from core what the order saves, for the order and for each delivery choice.

```text
/discounts?search&state&page ─▶ composition/discount-list ─┬─▶ discounts.list (filter, counts, page)
                                                          └─▶ orders.countOrdersByDiscount (ids of the page)
/discounts/<kind>/new?from=<id> ─▶ discounts.find ─▶ form with a copied draft ─▶ savePromotion / saveFreeDelivery (version null)
/team ─▶ SellerCapCard ─▶ GET, PUT /api/discounts/seller-cap ─▶ readSellerCap / saveSellerCap
order ─▶ orderSavings ─┬─▶ public checkout `savings`
                       └─▶ previewOrderTotal ─▶ buyer rate `savings`
```

There is no migration, event, job, permission or mobile change.

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Platforms | Web and core. The mobile app and every contract it parses stay the same. |
| Where filters run | In `listDiscounts`, in memory, over the summaries it already reads whole. The name joins the summary. Reason: the state is derived by `discountState` and never by SQL, and counters and page then come from the same rows. |
| Name search | `foldedText` of `shared/comparable-text.ts` on both sides and `includes`. It ignores case and accents and is the existing helper. `%` and `_` are plain characters. |
| Address of the list | `search`, `state` (`active`, `scheduled`, `off`, `ended`) and `page`. An unknown state or page reads as none or 1. A page beyond the last one shows the last one, as today. |
| «No discounts at all» | `isEmpty` of the page, true only when the business has none. `total` 0 with `isEmpty` false is «no match». |
| Who counts the orders | `orders`, which owns them, in one capability for the ids of the page. `discounts` declares the dependency and never imports `orders`: `orders` already reads discounts, and the import would close a feature cycle. `src/composition/discount-list.ts` connects them. |
| When an order counts for a promotion | A line whose stored promotion has that id, without a stored manual discount, and with `unitPrice` below `regularUnitPrice`. `discountLine` stores a manual discount only when it won, so these three facts say who set the price. No calculation is repeated. |
| Catalog orders not yet confirmed by the buyer | Not counted. They do not exist for the seller (`visibleOrder`), and the count would disagree with Ventas. The repository uses that same exported condition. |
| Index for the count | None. Measured (section 7): about 320 ms for a business with 100,000 orders and 20 promotions on the page, about 190 ms with 20,000. A partial index gained nothing in the large business and about 40 ms in the other, which does not pay for its cost on every sale. Trigger to act: the count of promotions of one business takes more than 500 ms, in the final measurement or in production. The first step is then to read its plan (T1, implementation notes). |
| Failed count | The whole list fails with `PERSISTENCE_UNAVAILABLE`. |
| Duplicate | The `new` page with `?from=<id>`. The loader reads the original with `discounts.find` and the form copies it into its draft. There is no «duplicate» use case, route or stored link to the original: saving is today's creation. |
| Switched-off zones | Refused by `saveFreeDelivery` on every creation, with its own code `ZONES_SWITCHED_OFF`. A blank form never offers a switched-off zone, so the rule needs no «is a duplicate» flag and a client cannot skip it. Editing does not check it. |
| Return to the list | React Router location state `{ from }`, the pattern of «Clientes» (`customerListReturnPath`), moved to a shared helper. It survives a reload; a shared link returns to the first page. |
| Breadcrumb | `handle.crumb` of both form routes, like orders and customers. `FormHeader` loses its back link. |
| Sellers' cap | TanStack Query over `GET` and `PUT /api/discounts/seller-cap`, like the rest of «Equipo». It asks for `discounts.manage`. The use cases and the version check do not change. |
| Card inside `TeamScreen` | The route passes it as a slot. `team` does not import `discounts`. |
| Savings | One pure function in the `orders` domain, `orderSavings`, which adds stored amounts in cents. It never prices anything again. |
| Shape of the savings | `savings: { beforeDelivery, withDelivery }` in the public checkout and `savings` in each buyer rate. The browser chooses which one to show and never adds. |
| A checkout tab opened before the deploy | It parses the buyer's rates strictly and would fail on a new key. Core sends the rate's `savings` only with the existing header `x-order-discounts: 1`, which the new page starts to send. The page's own loader data is not parsed in the browser and needs no header. |
| Quick filter | `QuickToggle` of Ventas moves to `components/ui` unchanged. |
| Deferred | Opening the orders behind a count, and speeding up the count, with the trigger above. Neither carries a risk of loss. |

## 3. Verified current state

Paths are relative to `apps/core` unless they start with `shared/`.

| Piece | Location | State |
| --- | --- | --- |
| List use case | `src/features/discounts/application/list-discounts.ts` | Reads every summary, orders by state, slices 20, then loads the page's details and `countUnreachedProducts` |
| Order and state | `src/features/discounts/domain/discount.ts` `orderDiscounts`; `shared/discounts.ts` `discountState` | Reused |
| Find one | `src/features/discounts/application/find-discount.ts` | Returns the discount and, for a promotion, its products with `sellable`; feeds the duplicate unchanged |
| Saves | `save-promotion.ts`, `save-free-delivery.ts` | `version: null` creates; repeating the same id and content answers the stored one. Unavailable products are already refused. Zones are checked only for existence |
| Zones | `delivery-settings/delivery-options-composition.ts` `readZoneNames` | Returns `{ id, name, enabled }` |
| Cap | `application/seller-cap.ts`; `seller-cap-card.tsx`; `save_cap` intent of `app/routes/discount-list.tsx` | Version check under an advisory lock; written only through the page action |
| List screen | `presentation/discount-list-screen.tsx` | Streams the list with `Await`; `useSwitch` handles the question, toasts, retry and lost answer |
| Forms | `promotion-form.tsx`, `free-delivery-form.tsx`, `form-parts.tsx`, `use-save-discount.ts` | Draft in `useState`; verification of a lost answer; leave guard; always return to the bare list |
| Filters of Ventas | `app/routes/order-list.tsx` `QuickToggle`; `components/ui/filter-bar.tsx` | The toggle is private to the route; the bar is shared |
| Return of Clientes | `src/features/customers/presentation/customer-breadcrumb.ts`; `app/routes/private-layout.tsx` | `{ from }` in location state, accepted only for a list path of the same locale |
| Equipo | `src/features/team/presentation/team-screen.tsx`, `team-routes.ts` | `/api/team` with TanStack Query; `inDoubt` of `app/lib/request.ts` classifies lost answers |
| Stored discounts of an order | `src/features/orders/infrastructure/order-discounts-row.ts`; `OrderItem.discounts`, `regularUnitPrice`; `Order.discount`, `discountAmount`, `freeDelivery`, `deliveryCost` | Everything the count and the savings need |
| Winner of a line | `src/features/orders/domain/order-discounts.ts` `discountLine` | `manual` stored only when it applied; `promotion` also when it lost or does not apply now |
| Checkout view | `src/features/orders/domain/checkout.ts` `checkoutView`; `shared/contracts/order-checkout.ts` `publicCheckoutSchema` | Carries `regularUnitPrice`, `discountAmount`, `deliveryCharge` |
| Total per choice | `order-state-machine.ts` `previewOrderTotal`; `delivery-settings/presentation/quotation-routes.ts` | Core computes `orderTotal` and `deliveryCharge` for each buyer rate |
| Amounts summary | `app/components/checkout-sections.tsx` `CheckoutOrderSummary` | The only summary: buyer, every theme, private design and the appearance preview |
| Success green of a store | `store-theme.css`, `--free` | Used by «Gratis» |
| Use of the contracts by mobile | `publicCheckoutSchema`, `buyerQuotationResponseSchema` | None |

## 4. Gaps this design closes

1. The list has no search, state filter, counters or orders per discount (5.1, 5.2).
2. «No discounts» and «no match» cannot be told apart (5.1).
3. No form starts from another discount, and a creation accepts switched-off zones (5.3, 5.4).
4. Leaving a form always lands on the unfiltered first page (6.3).
5. The cap can only be read and written through the page of «Descuentos» (5.5).
6. Nothing says how much an order saves (5.6).

## 5. Use cases

### 5.1 `listDiscounts` (`discounts`, modified)

```ts
export type DiscountListCriteria = Readonly<{ search: string | null; state: DiscountState | null; page: number }>;

export type DiscountRow = Readonly<{ state: DiscountState; orders: number }> & (
  | Readonly<{ kind: "promotion"; promotion: StoredPromotion; unreachedProducts: number }>
  | Readonly<{ kind: "free_delivery"; freeDelivery: StoredFreeDelivery }>);

export type DiscountPage = Readonly<{
  rows: readonly DiscountRow[]; page: number; pages: number;
  /** What the list holds with the search and the state. */
  total: number;
  /** What it would hold with each state and the same search. */
  counts: Readonly<Record<DiscountState, number>>;
  /** The business has no discount at all. */
  isEmpty: boolean;
}>;

/** Added to ListDiscountsDependencies. An id without orders has no entry. */
countOrders: (ids: Readonly<{ promotionIds: readonly string[]; freeDeliveryIds: readonly string[] }>) =>
  Promise<Result<Readonly<{ promotions: ReadonlyMap<string, number>; freeDeliveries: ReadonlyMap<string, number> }>, DiscountError>>;
```

Access: company context of the page, which already asked for `discounts.manage`. Errors: `PERSISTENCE_UNAVAILABLE`, `INVALID_STORED_DATA`.

1. Read the summaries, now with `name`.
2. Keep those whose name contains the search (`discountsNamed`, pure).
3. Order them with `orderDiscounts`, which gives each its state, and count by state.
4. Keep the chosen state, then clamp the page and slice it.
5. Load the details, the unreached products and the orders of the page's ids. Any failure fails the list.
6. Return the rows with `orders: count ?? 0`.

### 5.2 `countOrdersByDiscount` (`orders`, new)

```ts
export type DiscountUsageInput = Readonly<{ promotionIds: readonly string[]; freeDeliveryIds: readonly string[] }>;
export type DiscountUsage = Readonly<{ promotions: ReadonlyMap<string, number>; freeDeliveries: ReadonlyMap<string, number> }>;
export type DiscountUsageError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

countOrdersByDiscount(input: DiscountUsageInput, access: Readonly<{ companyId: CompanyId }>,
  deps: Readonly<{ readDiscountUsage: (input: DiscountUsageInput, companyId: CompanyId) => Promise<Result<DiscountUsage, DiscountUsageError>> }>)
```

It asks nothing for an empty kind. `readDiscountUsage` is section 7.

### 5.3 Duplicate (no new use case)

1. `GET /discounts/promotions/new?from=<id>` or `/discounts/free-deliveries/new?from=<id>`. The loader checks `discounts.manage` and that `from` is a UUID, and calls `discounts.find(kind, from)`.
2. It answers the page data of a blank form (`promotion: null`, `state: null`, a new `newId`, `today`) plus `copyOf`, the original, with its products.
3. `initialDraft` takes `copyOf` before the blank values: same name, value and products, or minimum and zones; `startsOn: today` and `endsOn: ""`. `initial` is that draft, so an untouched copy is not dirty.
4. Creating sends `version: null` and `newId`, like a blank form. `switchedOff` is false for a new row.
5. An original that is missing, of another company or unreadable throws (404 or 503), and the route's error screen shows «No se pudo cargar el descuento.» with **Reintentar**.

The form's React key includes the original's id, so going from one copy to another starts again.

### 5.4 `saveFreeDelivery` (`discounts`, modified)

`readZoneIds` becomes `readZones: () => Promise<Result<readonly Readonly<{ id: string; enabled: boolean }>[], DiscountError>>`. With `zones.kind === "some"`, after the existence check and only when there is no stored row, a chosen zone that is not enabled is `ZONES_SWITCHED_OFF` with its `zoneIds`. Repeating a creation already stored answers the stored one before reaching this check, so a zone switched off in between does not turn a saved creation into a refusal.

`savePromotion` does not change.

### 5.5 `readSellerCap` and `saveSellerCap` (`discounts`, unchanged)

New route module `discounts/presentation/seller-cap-routes.ts`, mounted at `/api/discounts` after `requireApiCompany`, with `requireApiPermission("discounts.manage")` and `Cache-Control: no-store`.

| Request | Answer |
| --- | --- |
| `GET /api/discounts/seller-cap` | `200 { percent: number \| null, version: number }` |
| `PUT /api/discounts/seller-cap` with `{ percent: number \| null, version: number }` | `200` with the saved cap |
| A body that does not parse, or a percentage that is not valid | `400 INVALID_INPUT` |
| Another version | `409 DISCOUNT_CHANGED` |
| Persistence or stored data | `503 SERVICE_UNAVAILABLE` |

The schemas are web-only and live in `discounts/presentation/seller-cap-schemas.ts`. `DISCOUNT_CHANGED` is added to `apiErrorCodeSchema`. `/api/discounts` joins `isFeatureRequest` in `app.ts`, so broken JSON answers `INVALID_INPUT`. The `save_cap` intent is removed from `listActionSchema`; the cap leaves the loader of `discount-list.tsx`.

### 5.6 `orderSavings` (`orders` domain, new)

```ts
/** What the buyer stops paying, from amounts the order already stores. */
export type OrderSavings = Readonly<{
  /** Product reductions and the order discount. */
  beforeDelivery: Money;
  /** The same plus the cost of the delivery the order has, when it is given for free. */
  withDelivery: Money;
}>;
export function orderSavings(order: SavedOrder): OrderSavings; // `items`, `itemsTotal`, `discounts` and `deliveryCost`
```

`SavedOrder` is declared in the same module and not exported: `checkout.ts` imports `orderSavings`, so taking `CheckoutOrder` from it would close a dependency cycle.

- A line adds `(regularUnitPrice − unitPrice) × quantity`, and 0 without stored discounts. `regularUnitPrice` is already the price the quantity gives.
- The order adds `discounts.order.amount`.
- The delivery adds `deliveryCost` only with `discounts.freeDelivery`. Pickup, a cost of 0 and a delivery paid at destination never have one.
- It adds in whole cents (`bigint`), like `order-discounts.ts`.

`checkoutView` sets `savings` when `withDelivery` is above zero and the order is not cancelled. `previewOrderTotal` receives `savings: Money` (the `beforeDelivery`) and returns `savings: Money`: the same amount, plus the rate's price when it gives the delivery. No charged amount changes.

The view omits `savings` when the order saves nothing, so the quotation route passes `checkout.savings?.beforeDelivery`, or zero in the order's currency without it. A rate that gives the delivery on an order without other savings then carries its whole price as savings. The route omits the rate's `savings` when it is zero.

## 6. Domain and typing

### 6.1 New and modified types

| Type | Why |
| --- | --- |
| `DiscountListCriteria` | The criteria of this list, apart from the errors and fields of a save |
| `ListedDiscount.name` | The search reads it before the details are loaded |
| `DiscountPage.counts`, `.isEmpty`; `DiscountRow.orders` | The data the screen needs; no existing field says it |
| `DiscountUsage` | Counts per id for two kinds whose ids may coincide |
| `DiscountError` `ZONES_SWITCHED_OFF` | Another correction than `ZONES_UNAVAILABLE`, which asks to reload; `409` in `statusOf` |
| `OrderSavings` | Two amounts that exist at once while the buyer chooses; a single one would make the browser subtract |

### 6.2 Summary of the forms

`presentation/discount-summary.ts` is pure and returns only what is complete and valid, from the rules the form already uses (`promotionValue`, `typedNumber`, `isAmount`, `productIdsOf`):

```ts
export type DiscountSummary = Readonly<{
  name: string | null;
  value: Readonly<{ kind: "reduction"; value: DiscountValue } | { kind: "minimum"; amount: Money }> | null;
  reach: Readonly<{ kind: "products" | "zones"; count: number } | { kind: "all_zones" }> | null;
  dates: SummaryDates | null;
}>;
export type SummaryDates =
  | Readonly<{ kind: "from"; start: string }>
  | Readonly<{ kind: "day"; day: string }>
  | Readonly<{ kind: "range"; start: string; end: string; sharesMonth: boolean; showsYear: boolean }>;
```

- `reach` is null with nothing chosen.
- A promotion without an end, or any end before the start, has no `dates`. A free delivery without an end is `from`.
- `showsYear` is true when the years differ. `sharesMonth` needs the same month and year.
- The component turns it into text with i18n templates and `Intl` month names in UTC. The rule of when to show a line is not repeated in JSX.

### 6.3 Return to the list

`src/shared/presentation/list-return.ts` exports `ListReturn = Readonly<{ from: string }>` and `listReturnPath(section: "customers" | "discounts", state: unknown, pathname: string): string`, the body of `customerListReturnPath` with the section as an argument. `customers` calls it, and `customer-breadcrumb.ts` is removed.

| Move | Goes to |
| --- | --- |
| **Cancelar**, the breadcrumb, **Guardar cambios** | `listReturnPath("discounts", location.state, pathname)` |
| Creating, a duplicate included | The bare `listPath` |
| **Recargar** of a creation that turned out stored | That discount, keeping the location state |

Links of the list to a form carry `state={{ from: pathname + search }}`. The save notice travels in the same state object (`notice`), as today.

## 7. Persistence

No schema change. `orders/infrastructure/discount-usage-repository.ts` runs one statement per kind, with `companyId` explicit besides RLS, and validates its rows with Zod (`{ id: uuid, orders: int ≥ 0 }`).

```sql
SELECT i."discounts"->'promotion'->>'id' AS "id", count(DISTINCT i."orderId")::int AS "orders"
FROM "OrderItem" i
JOIN "Order" o ON o."companyId" = i."companyId" AND o."id" = i."orderId"
WHERE i."companyId" = $company AND i."discounts" IS NOT NULL
  AND i."discounts"->>'manual' IS NULL AND i."unitPrice" < i."regularUnitPrice"
  AND i."discounts"->'promotion'->>'id' IN ($ids)
  AND NOT o."cancelled" AND NOT (o."fromCatalog" AND o."checkoutConfirmedAt" IS NULL)
GROUP BY 1;

SELECT o."freeDelivery"->>'id' AS "id", count(*)::int AS "orders"
FROM "Order" o
WHERE o."companyId" = $company AND o."freeDelivery" IS NOT NULL AND o."freeDelivery"->>'id' IN ($ids)
  AND NOT o."cancelled" AND NOT (o."fromCatalog" AND o."checkoutConfirmedAt" IS NULL)
GROUP BY 1;
```

The condition on `fromCatalog` and `checkoutConfirmedAt` is not written again: both statements interpolate `visibleOrder` of `orders/infrastructure/order-visibility.ts`, which Ventas and the sales summaries use. It is expanded here to show the whole query.

Measured while designing, with the real schema, as `core_app` under the forced policy, on 280,000 orders and 840,000 lines of 10 companies; 40 % of the lines held a promotion, and the statements asked for 20 promotions and 15 free deliveries, more than a page holds. Each cell has two runs:

| Business | Promotions, no new index | With a partial index | Free delivery, no new index | With a partial index |
| --- | --- | --- | --- | --- |
| 100,000 orders | 293 and 364 ms | 357 and 321 ms | 35 and 27 ms | 28 and 24 ms |
| 20,000 orders | 190 and 195 ms | 160 and 143 ms | 19 and 17 ms | 17 and 15 ms |

An index on the promotion's id was not chosen by the planner: `->>` is not leakproof, so it cannot be an index condition under the forced policy. The list is streamed, so the page opens with its skeleton while it counts.

## 8. Contracts between applications

No contract with mobile changes. These two are between core and the buyer's page:

| Schema | Change |
| --- | --- |
| `publicCheckoutSchema` (`shared/contracts/order-checkout.ts`) | `savings: z.strictObject({ beforeDelivery, withDelivery }).optional()`, both `checkoutMoneySchema`. Absent without savings and on a cancelled order |
| `buyerDeliveryRateSchema` (`shared/contracts/quotations.ts`) | `savings: ratePriceSchema.optional()` in `buyerRateFields`. Sent only when the request carries `orderDiscountsHeader: 1` |

`requestBuyerDeliveryQuotation` sends the header. In the buyer branch it only adds `savings`: `sellerReadsDiscounts` already requires a seller, so zones and offers stay out of the buyer's answer. No promotion name, reason, author or discount id is added to either schema.

What the page shows, in `CheckoutDeliveryDraft.savings` and a function beside `checkoutTotal`:

| Moment | Amount |
| --- | --- |
| Pending, nothing chosen | `checkout.savings.beforeDelivery` |
| Pending, keeps the saved delivery | `checkout.savings.withDelivery` |
| Pending, store pickup | `checkout.savings.beforeDelivery` |
| Pending, a home or agency rate | `rate.savings`, carried by `AgencyChoice` too |
| Confirmed, paid included | `checkout.savings.withDelivery` |
| Cancelled, zero or absent | No line |

## 9. Cross-feature integration

There are no events. Two connections:

| Capability | Offered by | Used by | Connected in |
| --- | --- | --- | --- |
| `orders.countOrdersByDiscount` | `orders/composition.ts` | `discounts.list(criteria, countOrders)` | `src/composition/discount-list.ts`, which the route calls. It translates `DiscountUsageError` to `DiscountError` |
| `SellerCapCard` | `discounts/presentation` | «Equipo» | `app/routes/team.tsx`, as the `sellerCap` slot of `TeamScreen` |

`TeamScreen` renders the slot after the invitations and outside the block that depends on the people, so each loads and fails alone.

## 10. Web screens

### List

- The title, the counter and **Nuevo descuento** depend on the list, so they resolve with it. The plain title shows while it loads. A failed list keeps the title and **Nuevo descuento**, without counter, search or filters.
- `useSwitch` stays mounted when the filtered list has no rows, so the toast and **Reintentar** of the last row that left are not lost. `listPath?check=1` still verifies a lost answer; the reload uses the current address.
- The filter bar is `FilterBar` with `wrapAction` and the state as a hidden field. The four `QuickFilter` buttons share one `state` value.
- The row menu is the existing `DropdownMenu`. **Apagar** and **Encender** are disabled while a switch is being saved.
- The phone layout is the one of `DataTable`; only the state badge needs alignment to the right.

### Forms

- Cards with a summary in a second column on wide screens. In the document order the summary goes after the cards and before the buttons, so the narrow layout needs no reordering.
- «Tipo de rebaja» uses the existing `ToggleGroup`. Pressing the chosen one keeps it.
- `FormActions` renders only the ended notice when read-only, as today.
- **Exception:** the forms keep their `useState` drafts and do not move to React Hook Form. Reason: this work changes their layout, and their verification of a lost answer reads the draft.

### Cap card

| Situation | Behavior |
| --- | --- |
| Loading | Skeleton. No sentence about the cap |
| Read fails | Its error and **Reintentar** |
| `PUT` answers | The cache takes the answer, the dialog closes and the toast shows |
| Status 0 or any answer other than 502 and 504 | Nothing was saved: the sentence of its code, with the typed text |
| `inDoubt` | The dialog says it is verifying and blocks. `GET` repeats every 3 s with `fetchQuery` and a key of its own until it answers; then the card takes that value and the dialog closes without a toast |
| `DISCOUNT_CHANGED`, **Recargar** | `GET` again; the field and version take the current ones |

### Checkout

One row in the same `dl`, right after the total's, with `data-store-part="savings"`: label at the left and amount in the amounts column. `store-theme.css` gives it `var(--free)` and a size below the total. The sample order of the appearance preview has S/ 5.00 on a product and S/ 8.00 on the order, so its fixture carries `savings` of S/ 13.00 and the seller sees the line there too.

## 11. Transactions and concurrency

- The list reads its parts in separate short transactions, as today. A discount or an order changed between them shows on the next load; no write depends on it.
- Creating a duplicate is a creation: the advisory lock on the new id and the comparison with the stored content make a repeated request create one row. The original is never locked or written.
- The zone check runs inside that transaction. A zone switched off right after it leaves the discount as an edit would.
- The cap keeps its lock and version check. Two administrators: the second gets `DISCOUNT_CHANGED`.
- The savings are derived from the same order read as the total. `expectedTotal` is still the only amount compared on confirmation.

## 12. Code organization

Paths relative to `apps/core`; `D` is `src/features/discounts`, `O` is `src/features/orders`.

| File | Change |
| --- | --- |
| `D/domain/discount.ts` | `name` in `ListedDiscount`, `discountsNamed`, `ZONES_SWITCHED_OFF` |
| `D/application/list-discounts.ts`, `D/infrastructure/discount-repository.ts` `readSummaries` | 5.1 |
| `D/application/save-free-delivery.ts` | 5.4 |
| `D/composition.ts` | `list(criteria, countOrders)`; `readZones` for the save |
| `O/application/count-orders-by-discount.ts`, `O/infrastructure/discount-usage-repository.ts` | New, 5.2 |
| `O/composition.ts` | Exposes `countOrdersByDiscount` |
| `src/composition/discount-list.ts` | New: the list with the orders' capability |
| `D/presentation/discount-list-query.ts` | New: parses and builds the list's address |
| `D/presentation/discount-list-screen.tsx`, `discount-empty-state.tsx` (new) | Section 10 |
| `D/presentation/discount-paths.ts` | `duplicatePath(kind, listPath, id)` |
| `app/components/ui/quick-filter.tsx` | New: `QuickFilterGroup`, `QuickFilter`, out of `order-list.tsx` |
| `D/presentation/seller-cap-routes.ts`, `seller-cap-schemas.ts` | New, 5.5 |
| `D/presentation/seller-cap-card.tsx` | Rewritten on queries, with its dialog |
| `src/app.ts`, `shared/contracts/registration.ts`, `app/routes/team.tsx`, `team-screen.tsx` | Mount, code, slot |
| `D/presentation/discount-summary.ts`, `discount-summary-card.tsx` | New, 6.2 |
| `D/presentation/promotion-form.tsx`, `free-delivery-form.tsx`, `form-parts.tsx`, `use-save-discount.ts`, `discount-model.ts` | Cards, summary, copied draft, return |
| `app/routes/promotion-form.tsx`, `free-delivery-form.tsx` | `from`, `copyOf`, `handle.crumb` |
| `src/shared/presentation/list-return.ts`, `app/routes/private-layout.tsx` | 6.3 |
| `O/domain/order-savings.ts` | New, 5.6 |
| `O/domain/checkout.ts`, `O/domain/order-state-machine.ts` | `savings` in the view and the preview |
| `shared/contracts/order-checkout.ts`, `shared/contracts/quotations.ts` | Section 8 |
| `src/features/delivery-settings/presentation/quotation-routes.ts`, `infrastructure/quotation-api.ts` | `savings` and its header |
| `app/checkout-agency-choices.ts`, `app/components/checkout-delivery-fields.tsx`, `checkout-sections.tsx`, `store-theme.css`, `preview-fixtures.ts` | The line |

**Texts.** Every text goes through i18n in Spanish and Portuguese, in `discount-texts.ts` and, for «Ahorras», the `checkoutCustomer` texts. T1 and T2 both show the value and reach, so both write these lines exactly, and a single copy stays. `percentValue` and `amountValue` exist today and keep their position. `reach` is new and goes right after `amountValue`; in two positions it would be a duplicate key, which the typecheck after the second merge reports:

```ts
percentValue: "{{percent}} % de descuento",        // pt: "{{percent}} % de desconto"
amountValue: "{{amount}} menos por unidad",        // pt: "{{amount}} a menos por unidade"
reach: { products_one: "{{count}} producto", products_other: "{{count}} productos", zones_one: "{{count}} zona", zones_other: "{{count}} zonas", allZones: "Todas las zonas" },
// pt: { products_one: "{{count}} produto", products_other: "{{count}} produtos", zones_one: "{{count}} zona", zones_other: "{{count}} zonas", allZones: "Todas as zonas" }
```

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `unable_to_count_discount_orders` (new) | error | `discount-usage-repository.ts` | `["companyId", "operation", "errorCode", "err"]` |
| `discount_saved`, `discount_switched`, `seller_cap_saved` | info | `D/composition.ts` | Unchanged |
| `unable_to_read_discounts`, `unable_to_save_discount` | error | `D/infrastructure` | Unchanged |

Never logged: names, the search text, amounts, percentages, the cap or the savings. A duplicate needs no event: its products and value are in the database.

## 14. Tests

### Unit, core

`D/application/list-discounts.test.ts` (new) and `D/domain`:

- `test("orders active, scheduled, switched off and ended, the newest first within each")`
- `test("finds «Live de Año Nuevo» by «ano nuevo» and takes % as a plain character")`
- `test("counts each state with the search and whatever state is chosen")`
- `test("the total is what the search and the state leave, and a page past the end shows the last one")`
- `test("no match is not an empty business")`
- `test("fails the list when the orders cannot be counted")`
- `test("shows 0 orders for a discount without an entry")`

`D/application/save-free-delivery.test.ts` (new):

- `test("refuses to create with a switched-off zone and names it")`
- `test("creates for all zones whatever zones were checked before")`
- `test("edits a free delivery that already had a switched-off zone")`
- `test("repeating a stored creation answers it although its zone was switched off since")`

`D/presentation`:

- `test("reads the list's address and ignores an unknown state or page")`
- `test("the summary shows only complete lines, and clearing the percentage removes its line")`
- `test("writes the dates of one day, one month, two months and two years in Spanish and Portuguese")`
- `test("a promotion without an end has no dates line and a free delivery says it has no end")`
- `test("a duplicate starts today without an end, with the same name, value and products")`
- `test("an untouched duplicate leaves without asking and a changed one asks")`
- `test("an unavailable product of a duplicate is marked and stops the creation until it is removed")`
- `test("an ended discount shows its summary, no Cancelar and no save")`
- `test("the menu of an ended discount offers only Ver and Duplicar")`
- `test("the toast stays when the switched row was the last one of the filter")`
- `test("a business without discounts sees two cards and no Nuevo descuento")`
- `test("returns to the filtered page of the list only for a list path of the same locale")`

Cap card:

- `test("never says sellers cannot give discounts while the cap loads")`
- `test("keeps what was typed when 101 is refused or nothing was sent")`
- `test("a cap changed by someone else asks to reload and takes the current one")`
- `test("a lost answer is verified and the card shows what core has, without a success toast")`
- `test("the people show when the cap fails, and the cap shows when the people fail")`

`O/domain/order-savings.test.ts` (new), checkout and quotation:

- `test("two jeans at 120 with 20 % and 12 off the order save 60 before the delivery and 70 with a free one of 10")`
- `test("a promotion and a manual discount that won both count, times the quantity")`
- `test("the price by quantity, pickup, a delivery that costs 0 and one paid at destination save nothing")`
- `test("an additional charge changes the total and not the savings")`
- `test("a cancelled order and one without savings carry no savings")`
- `test("previewing a rate adds its price only when it gives the delivery, and keeps the total it gave before")`
- `test("a rate that gives the delivery saves its price on an order without other savings")`
- `test("the buyer's rates carry savings only for a page that reads them")`
- `test("the public checkout carries no promotion, reason or author next to the savings")`
- `test("the line follows the chosen delivery and is absent at zero")`

### Integration, core

- `test("counts an order once for three products in the same promotion, and not after it is cancelled")`
- `test("does not count a promotion that lost to a manual discount, and counts it when it won on another product")`
- `test("does not count a promotion kept on a line it takes nothing off")`
- `test("counts a free delivery until an edit loses it")`
- `test("does not count a catalog order the buyer has not confirmed")`
- `test("never lists, finds or counts the discounts and orders of another business")`
- `test("duplicating leaves the original as it was and creates one that is on")`
- `test("a duplicate of another business's discount does not open")`
- `test("an administrator reads and saves the cap, a seller is refused, and an old version is a conflict")`
- The permission table of `route-permissions.integration.test.ts` gains the two routes of the cap.
- `test("the checkout of a confirmed order with a free delivery carries the same savings after it is paid")`

### E2E, web

In `tests/e2e/discounts.spec.ts`, by extending the existing journeys:

- `test("an administrator finds an ended campaign, duplicates it and creates it")`
- `test("an administrator changes the sellers' cap in Equipo")`
- `test("a buyer sees what they save before and after confirming")`

### Manual checks

The six views against their mocks, light and dark, phone and computer, in both languages; the savings line in each store theme and in the private design.

## 15. Limits and checks during implementation

- Not changed: `shared/discounts.ts`, what an order stores, what is charged, the mobile app, permissions, the strict shapes installed apps parse.
- The final branch repeats the measurement of section 7 on `tests/support/sales-load-fixture.ts` or an equivalent seed, and the result goes in the pull request. Above 500 ms for the count of promotions of the business with 100,000 orders, its plan is read before choosing a remedy. The partial index `OrderItem (companyId, orderId) WHERE discounts IS NOT NULL` is one candidate and is added only if it measurably helps that business, `CONCURRENTLY` and in its own migration.
- Check that `FilterBar` with `wrapAction` gives the phone layout of the mock with four filters, two per line, without changing Ventas.
- Check that a promotion form opened with `?from=` still answers its `?search=` and `?check=` fetchers, which use `formPath` without the query.
- Check that the theme's `--free` has enough contrast at the size of the line in every theme and in the private design.
- The mocks are in `/home/jorge/.orca/bots/cto-yoyos/memory/mockups/2027-01-01-descuentos/` (`real-*.png`). `maqueta-componentes-reales.tsx` there is a mock-up and not code to copy.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1 (parallel):  T1 List and cap   T2 Forms and duplicate   T3 Savings in the checkout
Merge order:        T2, then T1. T3 at any moment
Then:               final verification on the integration branch
```

T2 merges first because it has no review of its own. T1 then takes the integration branch, adapts the duplicate journey to start from **Terminados** and the menu, keeps a single `reach` in `discount-texts.ts` and runs typecheck and the tests of `discounts` before merging.

| Task | Estimated lines, tests included |
| --- | --- |
| T1 | 1,600 |
| T2 | 1,200 |
| T3 | 700 |

These are estimates. T1 is slightly above the 1,500 of the guide and stays whole because the cap leaves the same page, actions and texts that the list changes. If its diff clearly passes that figure, the cap is the flow to separate into its own task after T1.

Three tasks, and why not fewer: T3 is another area (orders, buyer quotation, checkout) and touches money. T1 and T2 share the `discounts` folder, but together they are about 2,800 lines with tests and gain from running in parallel; the files both modify get separate additions: `D/domain/discount.ts`, `D/composition.ts`, `discount-actions.ts`, `discount-texts.ts`, `discounts.spec.ts` and `docs/discounts.md`. T3 shares with them only `discounts.spec.ts`, where it adds its own journey. No task is a blocker: the contract between T1 and T2 is the address `…/new?from=<id>`, the location state `{ from }` and the lines of texts in section 12.

### T1. Discount list with search, filters and orders, and the cap in «Equipo»

**Scope:** sections 5.1, 5.2, 5.5, 7, 9 and the list and cap parts of 10: criteria, counters, orders per discount, menu with **Duplicar** as a link, empty state, shared quick filter, cap routes and card, removal of the cap from «Descuentos».

**Out of scope:** what the forms do with `?from=` or with the location state; the forms' layout; the checkout.

**Acceptance criteria:** 1 to 3, 5 to 12, 17, 21, 22 and the list part of 27 of the product definition, and:

1. Ventas looks and filters as before with the extracted quick filter.
2. With **Activos** on and one active discount, **Apagar** leaves «No hay descuentos con estos filtros.», the counters 0 and 1 more in **Apagados**, and the toast.
3. A seller gets 403 from both routes of the cap.
4. The links of each row and of **Duplicar** carry `{ from }` with the current search, state and page.
5. The duplicate journey of T2 starts from **Terminados** and the menu.

**Files:** modifies `D/domain/discount.ts`, `D/application/list-discounts.ts`, `D/infrastructure/discount-repository.ts`, `D/composition.ts`, `D/presentation/{discount-list-screen,seller-cap-card,discount-actions,discount-format,discount-paths,discount-texts}`, `O/composition.ts`, `app/routes/{discount-list,order-list,team}.tsx`, `src/features/team/presentation/team-screen.tsx`, `src/app.ts`, `shared/contracts/registration.ts`, `src/composition/route-permissions.integration.test.ts`, `tests/e2e/discounts.spec.ts`, `docs/discounts.md`, `docs/access.md`; creates `O/application/count-orders-by-discount.ts`, `O/infrastructure/discount-usage-repository.ts`, `src/composition/discount-list.ts`, `D/presentation/{discount-list-query.ts,discount-empty-state.tsx,seller-cap-routes.ts,seller-cap-schemas.ts}`, `app/components/ui/quick-filter.tsx`; patterns: `O/infrastructure/sold-variants-repository.ts` (count), `src/features/team/presentation/team-routes.ts` and `invite-dialog.tsx` (cap).

**Tests:** the list, menu, empty state, address and cap titles of section 14, the count and cap integration titles, and the cap E2E.

**Implementation notes:** start the two counts of section 7 together with the page's details and unreached products, and not one after another: none needs another's result. If the count of promotions passes the 500 ms of section 2, read its plan before adding the partial index of section 15: with 40 % of the lines in promotion it hardly helps the large business, where the time goes to looking up the order of each line and to the sort of `count(DISTINCT)`.

**Review:** own — company isolation of the count and a new route with a permission.

**Depends on:** nothing.

### T2. Duplicate, and the forms in cards with their summary

**Scope:** sections 5.3, 5.4, 6.2, 6.3 and the forms part of 10: `?from=`, switched-off zones on creation, cards, summary, toggle, breadcrumb, return to the list.

**Out of scope:** the list, its menu and the cap; changes to `savePromotion`, `discountState` or the product picker.

**Acceptance criteria:** 13 to 16, 18 to 20 and the forms part of 27 of the product definition (14 up to the created row), and:

1. A form opened with `{ from: "/es-PE/discounts?state=ended&page=2" }` returns there with the breadcrumb, **Cancelar** and **Guardar cambios**, also after a reload; creating goes to `/es-PE/discounts`.
2. A state with another path or another site returns to the first page of the list.
3. «Clientes» returns as before.
4. A `from` of another business shows «No se pudo cargar el descuento.» and **Reintentar**.

**Files:** modifies `D/domain/discount.ts` (the error), `D/application/save-free-delivery.ts`, `D/composition.ts` (the zones of the save), `D/presentation/{promotion-form,free-delivery-form,form-parts,use-save-discount,discount-model,discount-actions,discount-texts}`, `app/routes/{promotion-form,free-delivery-form,private-layout}.tsx`, `app/routes/customer-detail.test.ts`, `app/routes/customer-detail.pagination.test.tsx`, `tests/e2e/discounts.spec.ts`, `docs/discounts.md`; creates `D/presentation/{discount-summary.ts,discount-summary-card.tsx}`, `src/shared/presentation/list-return.ts`; removes `src/features/customers/presentation/customer-breadcrumb.ts`; patterns: `customer-breadcrumb.ts` (return), `app/routes/order-new.tsx` (breadcrumb).

**Tests:** the free delivery save, summary, duplicate, ended form and return titles of section 14, the two duplicate integration titles and the duplicate E2E, opened by its address. T1, which merges second, makes that journey start from **Terminados** and the menu.

**Review:** final.

**Depends on:** nothing.

### T3. «Ahorras» in the checkout

**Scope:** sections 5.6, 8 and the checkout part of 10: `orderSavings`, the view, the preview per rate, both schemas, the header, the row in every theme and the appearance preview.

**Out of scope:** any amount that is charged, the payment box, the amounts card, the cart and the catalog.

**Acceptance criteria:** 23 to 26 and the savings part of 27 of the product definition, and:

1. Choosing the free delivery, then pickup, then one paid at destination reads S/ 70.00, S/ 60.00 and S/ 60.00.
2. A quotation without the header has the keys it has today.
3. Every existing test of totals passes with the same amounts.
4. On an order without other savings, choosing a delivery given for free that costs S/ 10.00 reads «Ahorras S/ 10.00».
5. The appearance preview reads «Ahorras S/ 13.00».

**Files:** modifies `O/domain/{checkout,order-state-machine}.ts`, `shared/contracts/{order-checkout,quotations}.ts`, `src/features/delivery-settings/presentation/quotation-routes.ts`, `src/features/delivery-settings/infrastructure/quotation-api.ts`, `app/checkout-agency-choices.ts`, `app/components/{checkout-delivery-fields,checkout-sections}.tsx`, `app/checkout-customer-texts.ts`, `src/features/store-appearance/presentation/{store-theme.css,preview-fixtures.ts}`, `tests/e2e/discounts.spec.ts`, `docs/checkout.md`; creates `O/domain/order-savings.ts`; pattern: `O/domain/order-discounts.ts`.

**Tests:** the savings titles of section 14 at the three levels.

**Review:** own — money and the public contract of the checkout.

**Depends on:** nothing.

### Final verification

On the integration branch, with the three merged: criteria 4 and 14 of the product definition whole, which need T1 and T2 together; the measurement of section 15; the manual checks of section 14 with their screenshots; both drafts promoted into `docs/discounts.md` and `docs/checkout.md` and deleted. The results go in the pull request.

## 17. Questions decided by the review gate

The design raised no questions for the founder. The gate approved it in round 1 without blockers. The founder confirms everything in this section in the final pull request.

Asked by the coordinator and answered by the reviewer:

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| Is the cost of the order count acceptable? | Yes, without an index and with a trigger of 500 ms | Design reviewer | The repeated measurement agrees: 232 to 378 ms with 100,000 orders. The list opens behind its skeleton and is visited now and then | A partial index now, which did not clearly help the large business |
| Can T1 and T2 run in parallel? | Yes. T2 merges first and T1 adapts the duplicate journey | Design reviewer; the coordinator fixed the merge order | Their contract is fixed and the shared edits are mostly separate | Doing them in sequence, which costs more than those merges |
| Does a catalog order the buyer has not confirmed count for a discount? | No | Design reviewer | Same condition as Ventas: until then the seller does not see the order | Counting it, which would show uses nobody can find |

Decided by the writer and accepted by the reviewer without objections:

| Decision | Reason | Discarded |
| --- | --- | --- |
| A switched-off zone is refused on every creation of a free delivery | A blank form never offers one, so only a zone switched off while the form is open is added, and refusing it is also right | A rule only for duplicates, which needs a flag a client could omit |
| A checkout tab already open at the deploy shows no savings for the delivery choices until it reloads | It would reject the answer with a new key; no charged amount changes | Sending the savings always, which would break its delivery choices |
| The appearance preview also shows «Ahorras», S/ 13.00 with its sample order | The seller sees what the buyer will see | Leaving the preview without the line |
