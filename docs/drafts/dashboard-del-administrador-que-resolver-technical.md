# Administrator dashboard on web Inicio: technical design

**Status:** design closed, pending implementation, 2026-12-24; the architecture review gate approved it in round 1 without blockers (the founder confirms it in the final pull request). Based on [dashboard-del-administrador-que-resolver.md](dashboard-del-administrador-que-resolver.md). Base: `dashboard-del-administrador-que-resolver` at `d1d8058c6` (`main` after PR #688).

## 1. Technical goal

The loader of web Inicio reads, for a person with the new permission `dashboard.view`, the figures of their business in one read-only snapshot and sends them with the greeting. Without the permission it reads nothing. Every counter is computed with the same criteria as the list it links to: Ventas gains two filters and Productos a list of variants by stock level. Nothing is written, stored or precomputed.

```text
GET /dashboard ─▶ loader ─ no dashboard.view ─▶ { name, dashboard: null }
                    └ dashboard.view ─▶ readDashboard (one RepeatableRead snapshot)
                         ├ catalog: store currency, catalog published
                         ├ orders: sales of today and yesterday, receivable, order counters
                         └ products: variants sold out and low (or: has any product)
counter ─ link ─▶ /orders?payment=to_review · /orders?dispatch=overdue,today · /products?stock=sold_out · /products?stock=low
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Scope | Core and web only. No change in the mobile app (only a test fixture), the API under `/api`, events, jobs or the database schema. |
| Where it lives | A new feature `apps/core/src/features/dashboard/` owns the intention «read the state of the business». Orders, products and catalog keep owning their figures and are supplied from `apps/core/src/composition/administrator-dashboard.ts`, as `publication-weeks.ts` does. No existing feature can own it without depending on the other two. |
| Permission | `dashboard.view`, only for the administrator, in `role-permissions.ts`. The page stays open to any active person: the loader asks whether the person has the permission and, without it, returns `dashboard: null`. It does not use `requirePagePermission`, which would refuse the seller's own Inicio and log `access_refused` on every visit. |
| Counter equals list | The order counters are `orders.countAggregates` with the criteria derived from the same `OrderListFilters` constant that builds the link. The variant counters and the variant list share one SQL condition. |
| Sales figures | `orders.summarizeSales`, the read behind the assistant's **Resumen de ventas**, with the windows today and yesterday. No second definition of a sale exists. |
| «Ayer» | Window of the calendar day before today, computed by the dashboard. `previousPeriod` of the assistants is not used. |
| Receivable | `orders.summarizeUnpaid` without filters, the read behind the assistant's «por cobrar». |
| Dispatch filter | Translated to the criteria that exist (`deliveryStatus: "pending"` and `scheduled`). No new criterion and no new SQL. |
| Payments to review filter | A new value `to_review` of the `payments` criterion. |
| Variant list | A separate use case and read, not a mode of `listProducts`: the row, its identity and its total are of variants, and `GET /api/products`, which mobile uses, keeps its contract. |
| Search with a stock level | It matches the row: the product's name or that variant's own SKU. Matching the SKU of a sibling would show rows that do not contain what was searched. |
| Order of the variant list | Products newest first, as today's list, and inside each product the saved order of its variants. |
| Consistency | One `RepeatableRead` snapshot with a budget, so the blocks agree with each other. |
| Failure | Any failed read fails the whole dashboard: `{ kind: "unavailable" }` with the greeting, status 200. **Reintentar** revalidates the page. |
| Freshness | Read in the loader on every visit. No cache, no interval, no client query: it is the page's own data ([Frontend · Requests from the browser](../frontend-development.md#requests-from-the-browser)). |
| Currency order | The store currency first, then the others by code, as the assistant's summary. |
| Database | No migration and no new index. `Order_companyId_createdAt_id_key`, `Order_dispatch_queue_idx`, `Payment_companyId_reported_idx` and `Payment_companyId_orderId_covering_idx` exist. |

## 3. Verified current state

Paths under `apps/core/` unless stated.

| Piece | Location | State |
| --- | --- | --- |
| Inicio | `app/routes/dashboard.tsx` | Loader returns the name; greeting with `nav.greeting` and `nav.ready`. Declared `any_active_person` in `src/composition/page-permissions.integration.test.ts` |
| Permissions | `src/features/users/domain/role-permissions.ts` | `adminOnlyPermissions`; `GET /api/me` sends them and clients ignore unknown ones |
| Sales figures | `orders.summarizeSales` (`src/features/orders/composition-sales-summary.ts`, `infrastructure/sales-summary-repository.ts`) | Two windows in one statement: per currency orders, total and received; also `storeHasOrders` (any visible order of any date, cancelled included). Reused as is |
| Average ticket | `averageCents`, `centsOf`, `roundHalfUp` in `src/features/assistants/domain/sales-figures.ts` | Half-up on integer cents. Private to the assistants feature: moves to shared code |
| Receivable | `orders.summarizeUnpaid` (`application/summarize-unpaid-orders.ts`) | Count and balance per currency over the unpaid orders. Reused as is |
| Order criteria | `AggregateCriteria` in `src/features/orders/application/list-order-aggregates.ts`; `aggregatePredicates` in `infrastructure/order-repository.ts` | One set of predicates for the page, the total and `countAggregates`. `scheduled` and `deliveryStatus` exist and the web does not use them; `deliveryStatus: "pending"` already excludes cancelled orders |
| Ventas | `app/routes/order-list.tsx`, `order-list-count.ts`, `src/features/orders/presentation/order-list-filters.ts`, `shared/contracts/orders.ts` | Filters, address, drawer, labels and counting button all derive from `OrderListFilters`. No filter by payment report or dispatch date |
| Productos | `app/routes/product-list.tsx`, `listProducts` in `src/features/products/application/list.ts`, `productRepository.list` | One row per product, search and category. Its `stock` criterion is of the product (`in_stock`, `sold_out`) and only the API uses it |
| Stock levels | `src/features/products/domain/stock-level.ts` | `lowStockThreshold = 3`, `stockLevelOf`. The SQL form is inside `variantConditions` of `infrastructure/product-search-repository.ts` |
| Main warehouse | `mainWarehouseStock` in `infrastructure/warehouse-repository.ts` | The only stock the panel shows. Reused |
| Combinations | `loadAttributesOfVariants` in `infrastructure/variant-combinations.ts` | Values in saved option order. Reused |
| Store currency and catalog state | `catalogStorefront.describe` in `src/features/catalog/composition.ts` | One statement; joins an open snapshot. Reused |
| Budgeted snapshot | `src/shared/infrastructure/budgeted-snapshot.ts` | Reused with a budget of its own |
| Publication card anchor | `catalogPublicationAnchor` in `app/components/store-appearance-editor-actions.ts` | `#catalog-publication`. Reused |
| Day helpers | `shared/orders-date.ts` | `limaCalendarDay`, `limaMidnightUtc`, `nextCalendarDay`. The day before comes from `addDays`, which returns a `DispatchDate` and lives in `src/features/orders/presentation/order-list-filters.ts`, out of reach of another feature: moves to this file |

## 4. Gaps this design closes

1. No permission separates who sees the totals of the business (§5.1, §6).
2. No operation joins the figures of orders, products and catalog for a person (§5.1).
3. Ventas cannot filter by reported payment or by dispatch date (§5.3).
4. Productos cannot list or count variants by stock level (§5.2).
5. The rule of the average ticket is private to the assistants (§6).

## 5. Use cases

### 5.1 `readDashboard` (new, feature `dashboard`)

```ts
export type DashboardAccess = Readonly<{ companyId: CompanyId; userId: UserId }>;
export type DashboardError = Readonly<{ code: "DASHBOARD_UNAVAILABLE"; message: string }>;
type Read<T> = Promise<Result<T, AppError>>;

export type ReadDashboardDependencies = Readonly<{
  clock: () => Date;
  /** Runs every read of one call against one snapshot. */
  snapshot: <T, E extends AppError>(read: () => Promise<Result<T, E>>) => Read<T>;
  describeStore: (access: DashboardAccess) => Read<Readonly<{ currency: Currency; catalogPublished: boolean }>>;
  summarizeSales: (windows: Readonly<{ current: DayWindow; previous: DayWindow }>, access: DashboardAccess) =>
    Read<Readonly<{ current: readonly CurrencySales[]; previous: readonly CurrencySales[]; storeHasOrders: boolean }>>;
  summarizeReceivable: (access: DashboardAccess) => Read<Readonly<{ orders: number; owed: readonly Money[] }>>;
  countOrders: (which: "payments_to_review" | "to_dispatch" | "overdue", today: DispatchDate, access: DashboardAccess) => Read<number>;
  countVariantsByStockLevel: () => Read<Readonly<{ soldOut: number; low: number }>>;
  hasProducts: () => Read<boolean>;
}>;

export async function readDashboard(input: Readonly<Record<string, never>>, access: DashboardAccess, deps: ReadDashboardDependencies): Promise<Result<Dashboard, DashboardError>>
```

Flow, with the clock read once and every read in the snapshot, one after another on its single connection:

1. `today = limaCalendarDay(clock())`. The windows are `[midnight of the day, midnight of the next day)` for today and for `addDays(today, -1)`.
2. Read the store and the sales of both windows.
3. If `storeHasOrders` is false, read `hasProducts` and return `first_steps`.
4. Otherwise read the receivable, the three order counters and the variant counters, apply `summarizeToday` (§6) and return `summary`.
5. The first failed read ends the call with `DASHBOARD_UNAVAILABLE`. It never returns a partial result or a zero for a failed read.

Wiring in `src/composition/administrator-dashboard.ts`:

| Dependency | Supplied by |
| --- | --- |
| `snapshot` | `budgetedSnapshot(dashboardReadBudget, onFailure)` (§11) |
| `describeStore` | `catalogStorefront.describe`; published when `catalog.kind === "published"` |
| `summarizeSales`, `summarizeReceivable` | `orders.summarizeSales`; `orders.summarizeUnpaid({ page: 1, customer: { kind: "all" } })` |
| `countOrders` | `orders.countAggregates(orderListCriteria(pendingOrderFilters[which], today), access)` |
| `countVariantsByStockLevel` | `productStockLevels.count` (§5.2) |
| `hasProducts` | `productEditing.list({ pageSize: 1 })`, total above 0 |

### 5.2 Variants by stock level (new, feature `products`)

```ts
export type RestockLevel = Exclude<StockLevel, "available">;                    // "sold_out" | "low"
export type ListVariantsByStockLevelInput = Readonly<{ level: RestockLevel; search?: string; categoryId?: CategoryId; page?: number; pageSize?: number }>;
export type VariantStockItem = Readonly<{ id: VariantId; productId: ProductId; productName: string; hidden: boolean; values: readonly string[];
  categories: readonly string[]; sku: string | null; salePrice: Money; stock: number }>;
export type VariantStockPage = Readonly<{ items: readonly VariantStockItem[]; page: number; pageSize: number; total: number }>;

listVariantsByStockLevel(input, deps): Promise<Result<VariantStockPage, ListError>>
countVariantsByStockLevel(deps): Promise<Result<Readonly<{ soldOut: number; low: number }>, ProductReadError>>
```

- `listVariantsByStockLevel` applies the page, page size and search rules of `listProducts`. The validation that `listProducts` holds inline becomes a function both call; its issues and codes do not change. The company comes from the tenant context, like every product read.
- `VariantStockItem` is a new type because `ProductListItem` aggregates the variants of a product and has no variant identity. It carries no purchase price: a seller reads this list.
- Both are exposed as `productStockLevels.{list, count}` in `product-editing.ts`.

### 5.3 Existing operations that change

| Operation | Change |
| --- | --- |
| `listOrderAggregates`, `countOrderAggregates` | `paymentStates` gains `"to_review"`. The signature and the other criteria do not change |
| `orderListCriteria` | Translates `dispatch`: `overdue` alone is `scheduled: through yesterday`; `today` alone is `between today and today`; both are `through today`. Each adds `deliveryStatus: "pending"` |
| Loader of `order-list.tsx`, `order-list-count.ts` | No change of their own: they parse the address and pass the criteria |
| Loader of `product-list.tsx` | With `stock` in the address it calls `productStockLevels.list`; without it, `productEditing.list` as today |
| Loader of `dashboard.tsx` | With `dashboard.view` it calls the composed `readDashboard` and builds the links |

## 6. Domain and typing

`features/dashboard/domain/dashboard.ts`:

```ts
/** What the dashboard reads of the sales of one currency; the orders feature decides what a sale is. */
export type CurrencySales = Readonly<{ currency: Currency; orders: number; total: Money; received: Money }>;
export type Today = Readonly<{
  sold: readonly Money[]; soldYesterday: readonly Money[]; received: readonly Money[];   // never empty: without sales, zero in the store currency
  orders: number;
  averageTicket: readonly Money[];                                                       // empty without sales
  receivable: Readonly<{ orders: number; owed: readonly Money[] }>;                      // `owed` never empty; `orders` 0 when nothing is owed
}>;
export type Dashboard =
  | Readonly<{ kind: "first_steps"; hasProducts: boolean; catalogPublished: boolean }>
  | Readonly<{ kind: "summary"; pending: Readonly<{ paymentsToReview: number; toDispatch: number; overdue: number; soldOut: number; lowStock: number }>; today: Today }>;

export function summarizeToday(input: Readonly<{ storeCurrency: Currency; current: readonly CurrencySales[]; previous: readonly CurrencySales[];
  receivable: Readonly<{ orders: number; owed: readonly Money[] }> }>): Today;
```

- `summarizeToday` leaves out currencies without orders (a currency with only cancelled orders comes with `orders: 0`), sorts the store currency first and never adds two currencies. `orders` is the sum of the orders of every currency. The average of each currency is `averageCents(centsOf(total), orders)`.
- `Dashboard` is a union so that first steps never travel with figures. `CurrencySales` exists because the domain cannot import `SalesFigures`, a type of the application layer of orders; the latter is assignable to it.
- `DayWindow` is `Readonly<{ from: Date; before: Date }>`, structurally `SalesWindow`, declared in the use case.

| Change | Reason |
| --- | --- |
| `centsOf`, `roundHalfUp` and `averageCents` move from `assistants/domain/sales-figures.ts` to `src/shared/domain/cents.ts`, with their tests | Two features need the same rounding and neither may import the other's rules. The assistants keep shares, comparisons and texts |
| `addDays(day, days)` moves unchanged from `order-list-filters.ts` to `shared/orders-date.ts` | The dashboard, the dispatch filter and the «Ayer» of the date filter get the day before in one way, `addDays(today, -1)`. No other helper is added |
| `"dashboard.view"` in `adminOnlyPermissions` | The guard asks for a permission, never for the role |
| `orderListPaymentOptions` gains `"to_review"`; new `orderListDispatchOptions = ["overdue", "today"]` and `dispatch` in `orderListFiltersSchema` | Used by the web only; the file is shared, but mobile imports none of them |
| `drawerGroups` gains `"dispatch"`, after `"delivery"` | Label, removal, address and counting button derive from it |
| `pendingOrderFilters` in `order-list-filters.ts`: `payments_to_review`, `to_dispatch`, `overdue` and `receivable` as `OrderListFilters` | One constant gives the criteria of the counter and the address of its link |

Existing names tied to one place, `limaCalendarDay` and `limaMidnightUtc`, are used as they are. The new code calls the values `today` and `yesterday` and names no country. See §15.

## 7. Persistence

No table, column, index or migration.

**Payments to review**, a new entry of `paymentPredicates` in `order-repository.ts`. The criterion already adds `o.cancelled = false`:

```sql
o.id IN (SELECT p."orderId" FROM "Payment" p WHERE p."companyId" = <company> AND p.status = 'reported')
```

The subquery does not depend on the order, so it is read once through `Payment_companyId_reported_idx` also when it is combined with other payment options by OR. An order with two reports counts once. Because it needs the company, `paymentPredicates` becomes a function of `companyId`.

**Variants by level**, new file `infrastructure/variant-stock-levels.ts`:

- `atStockLevel(level)` in `infrastructure/stock-level-condition.ts` is the SQL form of `stockLevelOf` over the alias `s`: `s.quantity = 0`, or `s.quantity BETWEEN 1 AND lowStockThreshold`. `variantConditions` of `product-search-repository.ts` uses it too, so the assistant's search, the list and the counters cannot drift.
- The common condition is: variant of the company, `status = 'active'`, stock of the main warehouse at the level. It does not look at `Product.hidden`.
- List: one statement returns the ids of the page and the total, ordered by `Product.createdAt DESC`, `Product.id`, the positions of the variant's values in option order, and `ProductVariant.id`. A second one reads the rows of the page, and `loadAttributesOfVariants` their values. The three run in `withinReadSnapshot`, as `productRepository.list`.
- Search escapes the wildcards as `listPredicates` does and matches `p.name ILIKE` or `v.sku ILIKE`.
- Count: one statement with one `count(*) FILTER` per level.
- Rows are parsed with Zod; an unknown currency or an unsafe number is `INVALID_STORED_DATA`, never an empty list.

Every statement filters by `companyId` explicitly, in addition to row-level security.

## 8. Contracts between applications

None changes between core and mobile. `GET /api/me` includes `dashboard.view` for administrators and the installed app ignores it; the test fixture that copies the answer of core for each role, `apps/mobile/src/features/users/application/permissions.fixture.ts`, gains it. `GET /api/orders` and `GET /api/products` keep their parameters: `to_review` and `dispatch` exist only in the address of the web list.

Addresses of the web lists:

| Page | Parameter | Values | Invalid value |
| --- | --- | --- | --- |
| `/orders` | `payment` | gains `to_review`, combinable with the current ones | 400, as today |
| `/orders` | `dispatch` | `overdue`, `today`, or both separated by a comma | 400 |
| `/products` | `stock` | `sold_out` or `low`; absent is «Todos» | 400, «Búsqueda no válida», as an invalid page |

Loader of Inicio: `{ name, dashboard: null | { kind: "unavailable" } | (Dashboard & { links }) }`. `links` holds the localized addresses of the current kind, built on the server with `companyPath`, `orderListQuery(pendingOrderFilters[…])` and `catalogPublicationAnchor`. A person without the permission receives `dashboard: null` and no link.

## 9. Events and cross-feature integration

No event or job. `features/dashboard` imports no other feature: the reads arrive through `deps` from `src/composition/administrator-dashboard.ts`. The feature dependencies stay acyclic. When a business has several warehouses (6jFQPqm6r28whQM3), only the stock condition of products changes. The month (6hwpJQRxPRR3rfVV) adds its own read and a field to `summary`.

## 10. Web screens

| File | Change |
| --- | --- |
| `app/routes/dashboard.tsx` | Loader of §8. The greeting as today and, under it, `DashboardView` when `dashboard` is not `null` |
| `src/features/dashboard/presentation/dashboard-view.tsx` | Chooses between blocks, first steps and the failure message |
| `src/features/dashboard/presentation/pending-block.tsx` | «Por resolver hoy»: one `Link` per counter above zero, the late mark inside the same link and in words; the empty text with all at zero |
| `src/features/dashboard/presentation/today-block.tsx` | «Hoy»: figures with one line per currency (`formatCurrency`). «Por cobrar» is a link only with orders owed. The average is not drawn when empty |
| `src/features/dashboard/presentation/first-steps.tsx` | Three links; a done step adds the check and «Listo». «Registra una venta» is never done here, because the first order replaces the block |
| `app/routes/order-list.tsx` | `to_review` in «Pago» and the group «Fecha de despacho» in the drawer; `Draft`, `draftOf`, `optionKeys` and `multi` take the new group |
| `app/routes/product-list.tsx` | «Stock» selector (`Select` of the design system) next to «Categoría»; choosing either keeps the other and the typed search. With a level, the variant columns and the empty texts by level. Paging keeps the level |
| `app/locales.ts` | `dashboard`, and additions to `orderList` and `products`, in Spanish and Portuguese, with `_one` and `_other` where there is a number. Every text comes from the product's table |

- **Reintentar** calls `useRevalidator().revalidate()` and is disabled while the state is `loading`.
- Blocks are sections with their heading; counters and steps are lists. Every link has the touch target of the panel (`min-h-touch` on narrow screens). One column under the `sm` width, without horizontal scrolling at 360 px.
- A failed read is not an error page: the menu and the greeting stay.

## 11. Transactions and concurrency

There are no writes and no locks. The snapshot is `RepeatableRead`, read by one connection.

`dashboardReadBudget`, declared in `src/composition/administrator-dashboard.ts`, initial values, adjustable: `maxWait` 1,000 ms, `statementTimeoutMs` 1,000, `maxStatements` 9, `timeout` 10,000 ms. The nine statements are the two of the snapshot (tenant with timeouts, JIT off), store, sales, receivable, three order counters and variant counters; first steps issue fewer. `maxStatements × statementTimeoutMs + maxWait ≤ timeout`, the rule of every budget, so the limit of a statement fires before the timer of the transaction.

An open dashboard holds one of the ten connections of the pool for tens of milliseconds. It does not use the assistant's sales slots: those protect the pool from reads of up to 366 days, and this one reads two days.

Something that changes between opening Inicio and opening a list is accepted by the product: the list shows the current state.

## 12. Code organization

```text
apps/core/src/features/dashboard/
├── domain/dashboard.ts                    # Dashboard, Today, summarizeToday
├── application/read-dashboard.ts          # use case and its dependencies
└── presentation/                          # dashboard-view, pending-block, today-block, first-steps
apps/core/src/composition/administrator-dashboard.ts   # adapters, budget, failure log
apps/core/src/shared/domain/cents.ts                   # centsOf, roundHalfUp, averageCents
apps/core/src/features/products/
├── application/list-variants-by-stock-level.ts
└── infrastructure/{variant-stock-levels,stock-level-condition}.ts
```

The feature has no `infrastructure/` and no `composition.ts`: it owns no data, and its wiring crosses three features. Presentation receives data and links as props and imports no composition, so no server code reaches the browser.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `dashboard_read_failed` | error | `administrator-dashboard.ts`, `onFailure` of the snapshot: a failure thrown through it (timeout, connection) | `["companyId", "errorCode", "durationMs", "err"]` |
| `variant_stock_read_failed` | error | `variant-stock-levels.ts` | `["companyId", "operation", "errorCode", "err"]`, with `operation` `list` or `count` |

The reused reads keep their own events (`unable_to_summarize_sales`, `unable_to_summarize_unpaid_orders`, `unable_to_count_order_aggregates`, `unable_to_read_catalog`, `product_list_persistence_failed`). A read that logs and returns its failure is not logged again by the dashboard. Success has no event: the request log already gives route, status and duration. Amounts, counters, names and searched text are never logged.

## 14. Tests

**Unit**

`src/shared/domain/cents.test.ts` (moved): the current cases of `averageCents`, `centsOf` and `roundHalfUp`.

`shared/orders-date.spec.mjs`:
- `test("one day before the 1st of a month is the last day of the previous month")`

`features/dashboard/domain/dashboard.test.ts`:
- `test("a day without sales shows zero sold and received in the store currency and no average ticket")`
- `test("sales in two currencies give one amount per currency, the store currency first, and a single number of orders")`
- `test("the average ticket divides each currency by its own orders and rounds half up to the cent")`
- `test("a currency with only cancelled orders today gives no line")`
- `test("nothing owed gives zero in the store currency and no orders")`

`features/dashboard/application/read-dashboard.test.ts`:
- `test("on 01/12/2026 it compares with the whole 30/11/2026")`
- `test("at 23:30 in Lima today is still that day although it is the next one in UTC")`
- `test("a business without orders gets first steps with what it already did and no figures")`
- `test("a business whose only order is cancelled gets the dashboard")`
- `test("any failed read answers unavailable and never a zero or first steps")`

`features/dashboard/presentation/dashboard-view.test.tsx`:
- `test("each counter above zero is one link with its number and text, and the late mark is inside the dispatch link")`
- `test("a counter at zero is not shown, and all at zero says there is nothing to resolve")`
- `test("one payment, one order and one variant read in singular, in Spanish and Portuguese")`
- `test("the receivable shows its orders and links to Ventas, and at zero shows neither")`
- `test("first steps mark as done the product and the published catalog and keep their links")`
- `test("a failed read shows the message with Reintentar, which reads again")`

`features/users/domain/role-permissions.test.ts`:
- `test("only the administrator holds dashboard.view")`

`features/orders/presentation/order-list-filters.test.ts`:
- `test("the payment to review and the dispatch options survive a round trip through the address and paging")`
- `test("Atrasado, Para hoy and both read pending orders through yesterday, of today and through today")`
- `test("an unknown dispatch option is an invalid filter")`

`app/routes/order-list.test.ts`:
- `test("the applied dispatch filter shows its label in both languages and its X removes only it")`

`features/products/application/list-variants-by-stock-level.test.ts`:
- `test("trims the search, defaults to page 1 of 20 and refuses an invalid page with the issues of the product list")`

`app/routes/product-list.test.ts` and `.test.tsx`:
- `test("a stock level in the address lists variants, and without it the list is one row per product")`
- `test("an unknown stock level is an invalid search")`
- `test("changing the category keeps the stock level and the typed search, and paging keeps the three")`
- `test("a variant row shows product and combination, its own SKU, price and stock, and links to the product")`
- `test("a variant of a hidden product keeps the Oculto mark")`
- `test("without results the text names the level, or the filters when there is a search or a category")`

**Integration**

`features/orders/infrastructure/order-repository.integration.test.ts`:
- `test("payment to review returns once an order with two reports, includes a fully paid one and leaves out a cancelled one")`
- `test("payment to review combined with Sin pago returns the orders of either")`
- `test("the dispatch filter returns the same orders as the assistant's dispatch list, without shipped, undated or future ones")`

`features/products/infrastructure/variant-stock-levels.integration.test.ts`:
- `test("a product with S 0, M 2, L 10 and a deactivated XL 0 gives S as sold out and M as low, in the list and in the counters")`
- `test("3 units is low and 4 is not")`
- `test("variants of a hidden product count and are listed")`
- `test("search matches the product name or the variant's own SKU, and category and level narrow it")`
- `test("pages follow the newest product and the saved variant order without repeating or missing a variant")`
- `test("another company's variants are neither listed nor counted")`

`composition/administrator-dashboard.integration.test.ts`:
- `test("today's sold, received, orders and average equal the assistant's summary for the date with a discounted order, an in-store sale and a partial payment")`
- `test("every counter equals the total of the list its link opens")`
- `test("an order created and cancelled today is in no figure")`
- `test("an unpaid order from two months ago is in the receivable and not in today's figures")`
- `test("an unconfirmed catalog order neither counts nor ends first steps")`
- `test("two businesses with data never see each other's figures")`
- `test("a seller's Inicio answers without dashboard data and reads none, and an administrator's with it")`
- `test("a statement over its limit answers unavailable and logs dashboard_read_failed once without amounts")`
- `test("the budget holds for the statements of both paths")`

`composition/page-permissions.integration.test.ts`: Inicio stays `any_active_person`.

`composition/administrator-dashboard-load.integration.test.ts`, on request with `SALES_LOAD=1` over `seedStore`:
- `test("with 10,000 orders and 3,000 products of 4 variants the dashboard is read in under one second")`

`seedStore` leaves every order without a scheduled date and few variants at 0 to 3 units, so the counters would measure almost nothing. After seeding, the test gives half of the pending orders a scheduled date (some before today, some today, some later) and leaves a third of the variants at 0 and another third between 1 and 3 units. Some orders fall today and some yesterday. Before measuring, it checks that every counter and both days of sales are above zero. `seedStore` does not change.

**Web E2E**, `tests/e2e/dashboard.spec.ts`:
- `test("the administrator goes from first steps to the dashboard, opens the payments to review from its counter and sees one less after reviewing one")`

**Pending manual checks:** the page at 360 px in both languages and in light and dark; keyboard and screen reader over the counters.

## 15. Limits and checks during implementation

- Pending orders without a scheduled date are in no counter. The product flags it as a risk; the design adds nothing for them.
- Deferred: Productos draws one link per page, so a level with thousands of variants draws hundreds of links. It is the existing pattern of the list and an extreme case.
- No cache. If the load test does not hold, the statement that fails it is corrected before considering one.
- `limaCalendarDay`, `limaMidnightUtc` and `salesTimeZone` fix one time zone in general code, against «Country Modules» of `docs/architecture.md`. Every sales read already depends on them. Taking the zone from the company's country is a task of its own, proposed here and not included.
- Check with `EXPLAIN` that the payments counter uses `Payment_companyId_reported_idx` and that the dispatch counter does not need more than a scan of the company's orders. The delivery state travels as a parameter, so a generic plan may skip the partial index `Order_dispatch_queue_idx`; at 10,000 orders either plan fits the budget.
- Check with `EXPLAIN` the variant list with 12,000 variants at the level: the saved order is computed for every matching variant before cutting the page.
- Check that the existing E2E suites that open or reach Inicio (`auth`, `navigation`, `theme`, `orders`, `products-create`, `products-edit`, `discounts`, `delivery-settings`, `in-store-sale`, `store-appearance-preview`, `team-invitations`) do not find by text or link name something the dashboard now repeats.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1: T1 (filters of Ventas and Productos)
Wave 2: T2 (dashboard) after T1
```

2 tasks. Not one: together they are about 1,900 lines with tests, over the 1,500 limit, and they are two flows, because the filters are useful without the dashboard. Not three: Ventas needs about 300 lines, too few for a task of its own, and splitting it from Productos would only shorten wave 1. They do not run in parallel because every counter of T2 is a read of T1.

### T1. Filter Ventas by payment to review and dispatch date, and Productos by stock level

**Scope:** §5.2 and §5.3 except the loader of Inicio; the contract options, `drawerGroups` and the move of `addDays` of §6; §7; both lists of §10 with their texts; the event `variant_stock_read_failed`. About 950 lines.

**Out of scope:** Inicio, the permission, the move of the cents rules, the API and mobile, rows and quick toggles of Ventas.

**Acceptance criteria:**
1. Three orders have a reported payment, one with two reports and one already paid, and a fourth, cancelled, has another: «Pago por revisar» lists 3, the title says 3 and the button of the drawer says «Ver 3 ventas».
2. With today 24/12/2026 and pending orders scheduled for 22/12, 24/12 and 26/12, one without a date and one shipped of 22/12: «Atrasado» lists 1, «Para hoy» 1 and both 2.
3. `/orders?dispatch=overdue,today` shows the label «Atrasado, Para hoy»; removing it keeps the other filters.
4. A product has S = 0, M = 2, L = 10 and a deactivated XL = 0: «Agotado» shows one row, «… · S», and «Stock bajo» one, «… · M»; `productStockLevels.count` answers 1 and 1.
5. With «Stock bajo», a category and a search, page 2 keeps the three; «Todos» returns to one row per product.
6. A seller uses both filters and receives no purchase price.
7. `GET /api/products` and `GET /api/orders` answer the same as before.

**Tests:** those of §14 for `shared/orders-date`, `order-list-filters`, `order-list`, `list-variants-by-stock-level`, `product-list`, `order-repository` and `variant-stock-levels`.

**Files:** modifies `shared/contracts/orders.ts`, `shared/orders-date.ts`, `apps/core/app/locales.ts`, `apps/core/app/routes/{order-list,product-list}.tsx`, `apps/core/src/features/orders/application/list-order-aggregates.ts`, `apps/core/src/features/orders/infrastructure/order-repository.ts`, `apps/core/src/features/orders/presentation/order-list-filters.ts`, `apps/core/src/features/products/application/list.ts`, `apps/core/src/features/products/product-editing.ts`, `apps/core/src/features/products/infrastructure/product-search-repository.ts`; creates `apps/core/src/features/products/application/list-variants-by-stock-level.ts`, `apps/core/src/features/products/infrastructure/{variant-stock-levels,stock-level-condition}.ts` and their tests. Pattern to follow: the `list` of `apps/core/src/features/products/infrastructure/repository.ts` for the read, and the group `delivery` of `order-list.tsx` for the drawer.

**Implementation notes** (architecture gate, performance): in the list by stock level, compute the saved order of the variants in one grouped join over the matching ones, as `matchingVariantsSql` of `product-search-repository.ts` does, not in a subquery per variant. Measured with 12,000 variants at the level: 49 ms against 137 ms.

**Review:** own — new SQL over payments and stock under company isolation.

**Depends on:** nothing.

### T2. Show the administrator what to resolve and how today goes on Inicio

**Scope:** §5.1, the permission, the domain, `pendingOrderFilters` and the move of the cents rules of §6, the loader of §8, the dashboard screens and texts of §10, §11 and the event `dashboard_read_failed`. About 950 lines.

**Out of scope:** changing the reads of T1 or the definitions of sales and receivable; the month, a selector of branches, any refresh while open.

**Acceptance criteria:**
1. An administrator with orders sees both blocks. A seller of the same business sees today's Inicio, and the answer of the loader to them has `dashboard: null`.
2. With the data of the criteria 1, 2 and 4 of T1: «3 pagos por revisar», «2 pedidos por despachar» with «1 atrasado», «1 variante agotada» and «1 variante con stock bajo», and each link opens a list with that total.
3. Today order #1001 for S/ 120.00 is paid, #1002 for S/ 80.00 is unpaid and #1003 for S/ 50.00 is cancelled: «Vendido» S/ 200.00, «Recibido» S/ 120.00, «Pedidos» 2, «Ticket promedio» S/ 100.00.
4. An order of 23:30 in Lima on 24/12 counts on 24/12, and on 25/12 in «Ayer». On 01/12/2026 «Ayer» is 30/11/2026.
5. Orders in soles and dollars show one amount per currency and one number of orders.
6. Without orders and with one product: «Primeros pasos» with «Crea un producto» done. After the first sale, the dashboard.
7. A read fails: the greeting, «No pudimos cargar el resumen de tu negocio.» and **Reintentar**, without zeros or first steps, and the menu works.
8. Two businesses never see each other's figures.
9. With 10,000 orders the dashboard is read in under one second.
10. At 360 px everything is read and tapped without horizontal scrolling, in Spanish and Portuguese.

**Tests:** those of §14 for `cents`, `features/dashboard`, `role-permissions`, `administrator-dashboard`, its load test and `dashboard.spec.ts`.

**Files:** modifies `apps/core/app/routes/dashboard.tsx`, `apps/core/app/locales.ts`, `apps/core/src/features/users/domain/role-permissions.ts` and its test, `apps/core/src/features/orders/presentation/order-list-filters.ts` (`pendingOrderFilters`), `apps/core/src/features/assistants/domain/{sales-figures,sales-projection,product-sales-projection}.ts` and `sales-figures.test.ts` (the move only), `apps/mobile/src/features/users/application/permissions.fixture.ts` (`dashboard.view` in `adminPermissions`, test fixture only); creates `apps/core/src/features/dashboard/**`, `apps/core/src/composition/administrator-dashboard.ts`, `apps/core/src/shared/domain/cents.ts`, `apps/core/tests/e2e/dashboard.spec.ts` and their tests. Pattern to follow: `apps/core/src/composition/assistant-sales-summary-capabilities.ts` for the wiring in one snapshot, and `product-list.tsx` for the loader that sends less to who lacks a permission.

**Review:** own — sales totals and a new permission.

**Depends on:** T1.

### Final verification

The acceptance criteria of the product draft on the integration branch, the load test with its measured time, and the manual checks of §14. The results go in the pull request description. On merge, the rules of both drafts move to a new `docs/dashboard.md`, to «Filters drawer» of `docs/orders.md`, to the list of `docs/products.md` and to the permission table of `docs/access.md`.

## 17. Questions decided by the review gate

The design left no questions and the gate raised none, so there are no answers to confirm. The gate had no objections to the decided list. Its suggestions were decided by the coordinator:

| Suggestion | Decision | Reason | Discarded |
| --- | --- | --- | --- |
| One way to compute the day before | Accepted: `addDays` moves to `shared/orders-date.ts` | It exists and returns the `DispatchDate` the filter needs | A new `previousCalendarDay`, a second way to compute the same day |
| Load test with scheduled dates and variants at 0 to 3 units | Accepted (§14) | Without them the counters are measured over almost no rows | Measuring over `seedStore` as it is |
| Six more E2E suites that reach Inicio | Accepted (§15) | They run the same risk of repeated texts and link names | Checking only the five first listed |
| `dashboard.view` in the mobile permissions fixture | Accepted (T2) | The fixture says it is what core answers | Leaving it out of date |
| Fewer page links with thousands of variants | Not accepted, deferred (§15) | It is the existing pattern of the list and an extreme case | Changing the paging of Productos in this task |
