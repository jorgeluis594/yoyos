# Branches and warehouses: technical design

**Status:** design closed, pending implementation. The review gate approved it on 2026-12-24; its answers, which the founder confirms in the final pull request, are in [§17](#17-questions-decided-by-the-review-gate). Based on [sucursales-y-almacenes-ventas-caja-stock.md](sucursales-y-almacenes-ventas-caja-stock.md). Base: `sucursales-y-almacenes-ventas-caja-stock` at `93ab1b733`.

## 1. Technical goal

Every order belongs to one branch and, once its stock is deducted, records the warehouse the units left. Every stock read and write names its warehouses instead of assuming the main one. Each branch has its own register. Core decides, on every request, in which branches a person sells and which warehouses they see, from their permissions, their assignments and the business feature `branches_and_warehouses`. With the feature off, that decision always answers the main branch and its warehouse, so the rest of the code has a single path.

```text
Branch ──(warehouseId)──▶ Warehouse ◀── WarehouseStock ── ProductVariant
  ▲   ▲                       ▲   ▲
  │   └── CashRegister ◀─ RegisterShift ◀─ Order.registerShiftId
  │                           │   └── Order.stockWarehouseId   (set by the first deduction)
  └── Order.branchId (fixed)  └── WarehouseAssignment ── user (warehouse_keeper)
  └── BranchAssignment ── user (seller)
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Feature key | `branches_and_warehouses`, declared like `in_store_sales`. It is switched on for a business only when every task is merged; the command does not enforce it. |
| Where the concept lives | New feature `branches` owns `Branch`, both assignments and the rules on where a person sells and which warehouses they see. `products` keeps `Warehouse`, `WarehouseStock` and movements. `orders` and `cash-register` store a `branchId` and never read an assignment. |
| Feature off | Handled in two places only: `loadWorkplaces` (TypeScript, requests with a person) and the view `BranchStockWarehouse` (SQL, orders and jobs). No use case asks whether the feature is on. |
| Main warehouse | It stops being a property of a warehouse: it is the warehouse the main branch uses. `Warehouse.isMain` and `CashRegister.isMain` are dropped. Keeping them would leave two different «mains» once the main branch changes warehouse. |
| Warehouse of an order | `Order.stockWarehouseId` when deducted; otherwise the view's warehouse for its branch. It is computed on read, so changing a branch's warehouse rewrites no order. |
| Stock scope | Every stock read receives a `StockScope`, the list of warehouses whose quantities are added. «Total», «one warehouse» and «those of the almacenero» are the same query. |
| Missing stock row | Reads as 0. The stock engine creates it under its own lock when a movement needs it. A new warehouse therefore writes no stock rows, and a variant and a warehouse created at the same time need no coordination. |
| Assignments | Explicit rows. Existing sellers receive the main branch in the migration, and new ones when they join. Zero rows means «not assigned» and is never read as «main branch». |
| Who has every branch | The permission `branches.manage` (administrator). Who sees every warehouse's stock: `orders.view`. Nobody else compares a role. |
| New role | `warehouse_keeper`, with `products.view` and `stock.adjust`. Typed counts stay under `products.manage`, so it cannot type one. |
| How a request names its place | An optional `branchId` or `warehouseId`. Absent means «the only one the person has»; with none or several it is refused. The installed app never sends it, so no version check decides a write. |
| How an installed app is told apart | By the missing header `x-branches: 1`, as with `x-order-discounts` today. The web and the new app always send it ([§8](#8-contracts-between-applications)). It decides only the shape of answers and which error code an unnamed place gets. |
| Refusal for an installed app | `400 INVALID_INPUT`, which it already treats as final for sales, adjustments and products. |
| Branch on the device | Web: a cookie per account, so loaders read it and no screen starts in the wrong branch. Mobile: `expo-secure-store`, as the printer preference. Core validates the branch every time. |
| Invitations | Two UUID arrays on `TeamInvitation`. An invitation is short-lived and a branch is never deleted, so a join table adds nothing; the foreign key is checked when the person joins. |
| Limits (initial, adjustable) | 20 branches and 20 warehouses per business, in one constant. |
| Installed app and the role | `GET /api/invitations` answers `seller` for `warehouse_keeper` unless the header is present. |
| Assistant parameters | `sucursal` and `almacen` are always in the tool schemas, described as «solo si la tienda usa sucursales»; with the feature off, sending one is answered as invalid input. Schemas that change per business would need a new tool listing on each switch. |

## 3. Verified current state

| Piece | Location (under `apps/core` unless stated) | State |
| --- | --- | --- |
| `Warehouse`, `WarehouseStock` | `prisma/schema.prisma` | One main warehouse per company (`Warehouse_companyId_main_key`). Primary key of stock is `(warehouseId, variantId)` |
| `StockMovement` | same | Already carries `warehouseId`; no index starts with it |
| Stock engine | `src/features/products/application/apply-stock-movements.ts`, `stock-writer.ts`, `infrastructure/stock-movements.ts` | The only writer, enforced by a static test. `lockRows` looks up the main warehouse in the lock statement. A missing row is `short` |
| Main-warehouse reads | `products/infrastructure/`: `{warehouse,catalog-products,product-search,product-sales}-repository.ts`, `repository.ts`, `order-stock.ts`, `stock-variant-search.ts`, `product-seed.ts` | Use `mainWarehouseStock` or `warehouse: { isMain: true }` |
| Due and fitting orders | `orders/infrastructure/order-repository.ts` (`undeductedDueAndFit`, `pendingDueAndFit`) and the SQL function `list_companies_with_overdue_stock_deductions()` | The same rule written in both, each joined to the main warehouse |
| Deduction, waiting, restoration | `orders/application/deduct-due-stock.ts`, `products/application/restore-cancelled-order-stock.ts` | The event `product_stock_increased` carries `companyId` and `variantIds` |
| Recovery job | `orders/application/recover-due-stock-deductions.ts` | Runs each minute; this gives the «about a minute» of the product definition |
| Stock due of an order | `orders/application/describe-order-stock-due.ts`, `list-dispatch-queue.ts` | One stock read by variant for all orders |
| Order creation | `orders/composition.ts` (`createConfiguredOrder`), `create-order.ts`, `create-complete-order.ts`, `register-immediate-sale.ts`, `create-catalog-order.ts`, `apply-chat-message.ts` | No branch |
| Register | `src/features/cash-register/` | `ensureMainRegister`; one open shift per register by partial unique index |
| In-store sale and ticket | `src/features/in-store-sales/` | `shiftId` in the charge request; `people()` lists every active person |
| Access | `src/features/users/domain/role-permissions.ts`, `application/load-user-access.ts` | Roles `admin` and `seller`. `/api/me` sends open lists of permissions and features |
| Team | `src/features/team/`, `shared/contracts/team.ts`, `shared/contracts/invitations.ts` | Changes serialize on the company row. The invitation contract has a closed role enum |
| Company creation | `company_created` → `createMainWarehouse` (`src/composition/event-handlers.ts`) | Creates only the warehouse, after commit |
| Answers with an order | `orders/presentation/order-json.ts`; `orderAggregateSchema` is a strict object | An installed app rejects an unknown field; `discounts` is sent only with its header |
| Mobile queue of unsent sales | `apps/mobile/src/features/orders/infrastructure/pending-order-confirmation.ts`, `application/order-operations.ts` | Stores the whole `completeOrderSchema`; `INVALID_INPUT` with HTTP 400 is final |
| Mobile counts | `shared/product-variants.ts`, `variant-row-editor.tsx` | Send `stock` only when it differs from the figure loaded, so a price-only edit carries none |
| `docs/drafts/dashboard-del-administrador-que-resolver-technical.md` | Branch `dashboard-del-administrador-que-resolver` (design only) | Will read `mainWarehouseStock`, which this design removes ([§15](#15-limits-and-checks-during-implementation)) |

## 4. Gaps this design closes

1. An order does not record where it was sold or which warehouse its units left (§7, §11).
2. Stock reads and writes can only mean the main warehouse (§5.3, §6).
3. Waiting orders are matched by variant, whatever the warehouse (§9).
4. There is one register per business (§5.4).
5. Nothing says where a person may sell or adjust, and there is no role limited to stock (§5.1, §6).
6. Branches and warehouses cannot be managed (§5.2).
7. An installed app cannot be told that a sale needs a branch (§8).
8. The mobile app does not know the person's branches (§10).

## 5. Use cases

All return `Result`; `PERSISTENCE_UNAVAILABLE` and `INVALID_STORED_DATA` are possible in every one and are not repeated.

### 5.1 Where a person works (`branches`)

**`loadWorkplaces(access, deps): Result<Workplaces>`**

- `access`: `{ companyId, userId, permissions, features }`, already loaded for the request.
- `deps.readPlaces(companyId, userId)`: branches with their warehouse, warehouses, and the ids assigned to the person, in one statement.
- Flow: read; if the feature is off, keep only the main branch and its warehouse; compute `sellsIn` and `warehouses` ([§6](#6-domain-and-typing)). A company without a main branch answers `INVALID_STORED_DATA` and logs `main_branch_missing`.

Pure rules over `Workplaces`, used by every entry point:

| Function | Result |
| --- | --- |
| `saleBranch(named, workplaces)` | Feature off: the main branch, whatever was named, if the person sells. On: the named one if it is in `sellsIn`, else `BRANCH_NOT_ALLOWED`; none named: the only one, else `BRANCH_REQUIRED` |
| `adjustableWarehouse(named, workplaces)` | The same with `warehouses`: `WAREHOUSE_NOT_ALLOWED`, `WAREHOUSE_REQUIRED` |
| `productStockScope(named, workplaces, client)` | Reads of products, variants and movements. Feature off: the main branch's warehouse, whatever was named, if it is in `warehouses`; otherwise empty. On: the named one if it is in `warehouses`, else `WAREHOUSE_NOT_ALLOWED`; none named: all of `warehouses`. `client` is `"current"` or `"installed"`, decided by the header ([§8](#8-contracts-between-applications)): for `"installed"`, a seller with one branch gets that branch's warehouse |
| `saleStockScope(named, workplaces)` | Reads of a sale. The warehouse of the branch `saleBranch` allows, with its `BRANCH_NOT_ALLOWED`; none named and several: `warehouses` |

A branch or warehouse that does not exist, belongs to another company or is not the person's gets the same `…_NOT_ALLOWED`, when reading and when writing, so the answer reveals nothing. `products.view` alone never decides whose stock is shown: every API route and page loader that shows stock to a person builds its `StockScope` with one of these functions, and `products` offers no read without a scope.

**`mainBranch(companyId)`** serves the catalog, WhatsApp and jobs, which have no person: main branch and its warehouse.

### 5.2 Managing branches, warehouses and people

| Use case | Input | Errors | Flow |
| --- | --- | --- | --- |
| `createBranch` (`branches`) | `{ id, name, address, phone, warehouseId }` | `NAME_TAKEN`, `LIMIT_REACHED`, `WAREHOUSE_NOT_FOUND`, `INVALID_INPUT` | Lock company; an existing `id` answers the stored branch without changes; count; insert |
| `updateBranch` (`branches`) | `{ branchId, name, address, phone, warehouseId? }` | the same and `BRANCH_NOT_FOUND` | Lock company; without `warehouseId` (sent only when the person changed it) keep the current one; update; log whether the warehouse changed |
| `createWarehouse`, `renameWarehouse` (`products`) | `{ id, name }` | `NAME_TAKEN`, `LIMIT_REACHED`, `WAREHOUSE_NOT_FOUND` | As above |
| `listPlaces` (`branches`) | — | — | Branches; warehouses with the branches that use them, `hasMovements` and `hasStock` |
| `changeMemberAccess` (`team`, replaces `changeMemberRole`) | `{ memberId, role, branchIds, warehouseIds }` | today's, `PLACES_REQUIRED`, `PLACE_NOT_FOUND` | In today's transaction: save the role and replace the assignments. Assistant connections end only when the role changes, as today |
| `invitePerson` | adds `branchIds`, `warehouseIds` | `PLACES_REQUIRED`, `PLACE_NOT_FOUND` | Stores them on the invitation |
| `joinCompany` | — | — | Inserts the assignments in the join transaction; a seller without any gets the main branch |

Rules of `changeMemberAccess` and `invitePerson`:

- A seller needs at least one branch and an almacenero at least one warehouse. The rows of the other kind are deleted; an administrator keeps none.
- With the feature off, places are not asked: a seller keeps the ones stored or receives the main branch, and `warehouse_keeper` is accepted only for a person who already has it (`INVALID_INPUT` otherwise).
- Deactivating and reactivating does not touch assignments.

`createMainPlaces` replaces `createMainWarehouse` in the `company_created` handler, whose queue id does not change. It inserts the warehouse and the branch in one transaction. On a repeated event the first unique violation can be the warehouse's name or the main branch, so any of them rolls back and reads the main branch: if it exists the event is done, otherwise the failure is retried. `scripts/seed.ts` calls the same use case.

### 5.3 Stock (`products`)

| Existing | Change |
| --- | --- |
| `applyStockMovements(moves, deps, options)` | First parameter `warehouseId`. `lockStock` receives it and no longer looks up the main one |
| `lockVariantStock`, `deductStockBulk`, `restoreStockBulk` | Receive `warehouseId` |
| `recordStockAdjustment` | Input gains `warehouseId`; the event it publishes carries it. The product total kept in the safe range is the sum over all warehouses |
| `setVariantStock`, `saveProduct`, `updateVariant`, `createProduct` | Counts and initial stock carry `warehouseId`. It is resolved only when the request holds a `stock` or an `initialStock` above 0; otherwise no warehouse is needed |
| `deleteVariant` and deletions inside `saveProduct` | Lock the variant's rows in every warehouse; any units answer `VARIANT_HAS_STOCK` with `where` ([§8](#8-contracts-between-applications)) |
| `listProducts`, detail, `searchSaleCatalog`, `searchSaleVariants`, `findVariantByCode`, `findSellableVariantStock`, catalog and assistant reads | Receive a `StockScope` |
| `listStockMovements` | Receives the `StockScope` of `productStockScope`, always applied: a filter by a warehouse that is not the person's is refused, not emptied. Each row has its warehouse |
| New `readStockByWarehouse(productId, scope)` | Units of each variant in each warehouse of the scope, for «Stock por almacén» |

### 5.4 Orders, register and in-store sale

| Existing | Change |
| --- | --- |
| `createOrder`, `createCompleteOrder`, `registerImmediateSale` | Input gains `place: SalePlace`; the dependency `resolveSaleBranch(place, access)` runs inside the transaction, before any write, and the order stores the branch |
| `createCatalogOrder`, `applyChatMessage` | `place: { kind: "main" }`, whoever works on the order |
| `deductDueOrderStock`, `adjustDeductedOrder`, `fulfillOrder` | Use `StockOrder.warehouseId`; the first deduction stores it |
| `serveWaitingOrders` | Serves only orders whose warehouse is the event's. One read again under the lock with another warehouse is left out |
| `restoreCancelledOrderStock` | Restores into `stockWarehouseId` |
| `describeOrderStockDue`, `listDispatchQueue` | Read stock per warehouse, one statement for all orders |
| `openRegister` | Input gains `branchId`; `ensureMainRegister` becomes `ensureBranchRegister` |
| `readRegister`, `findOpenShift` | Receive the branch |
| `recordExpense`, `voidExpense`, `closeRegister` | After locking the shift, its branch must be in `sellsIn`: `BRANCH_NOT_ALLOWED` |
| `listShifts` | Optional `branchId`; each row has its branch. With the feature off, only the main branch's |
| `chargeInStoreSale` | The branch is the one of the locked shift, never a field of the request. New errors `BRANCH_NOT_ALLOWED` (the person) and `SELLER_NOT_IN_BRANCH` (the «Vendedor»). With the feature off, a shift of another branch is `REGISTER_CLOSED`, which makes the screen read the main register. When stock is short, the units shown after the rollback (`findSellableVariantStock`) are those of the shift's branch warehouse |
| `inStoreSales.people` | People who sell in the branch: those whose role has every branch, plus its assigned sellers |
| `drawOrderTicket` | Dependency `findTicketBranch(orderId)`: name, address and phone, or `null` with the feature off |
| List of orders (`/mixed` and web) | Filter `branchIds` |
| Sales summary, best sellers, unsold products | Optional `branchId` as one more condition on the order. The branch is resolved before opening the sales snapshot, so `maxStatements` does not change |

## 6. Domain and typing

```ts
// branches/domain/branch.ts
export type BranchId = string & { readonly __brand: "BranchId" };
export type Branch = Readonly<{ id: BranchId; name: PlaceName; address: string | null; phone: string | null; isMain: boolean;
  warehouse: Readonly<{ id: WarehouseId; name: string }> }>;

// branches/domain/workplaces.ts
export type Workplaces = Readonly<{
  enabled: boolean;
  main: Branch;
  branches: readonly Branch[];            // those the person can see; empty for the almacenero
  sellsIn: readonly Branch[];             // branches.manage: all; orders.sell: the assigned ones; otherwise none
  warehouses: readonly WarehouseRef[];    // orders.view: all; otherwise the assigned ones
}>;

// orders/application/create-order.ts
export type SalePlace =
  | Readonly<{ kind: "main" }>                                   // catalog and WhatsApp
  | Readonly<{ kind: "person"; branchId: BranchId | null }>      // «Nueva venta», web and mobile
  | Readonly<{ kind: "register"; branchId: BranchId }>;          // in-store sale, from the locked shift

// products/domain/warehouse.ts
export type StockScope = readonly WarehouseId[];                 // quantities are added; empty reads as 0
```

- `PlaceName`: 1 to 60 characters after trimming, with a parser. Names are compared with `comparableText` (`shared/comparable-text.ts`), which already ignores case, accents and spaces.
- `SalePlace` is a union because the three origins decide the branch in different ways. A missing branch cannot be confused with «main».
- `OrderAggregate` gains `branchId` and `stockWarehouseId: WarehouseId | null`; `StockOrder` gains `warehouseId`, the resolved one.
- `ProductStockIncreased` gains `warehouseId`.
- `Role` gains `warehouse_keeper`; `Permission` gains `branches.manage`, only for `admin`.

| Layer | Types and authority |
| --- | --- |
| Request | Optional UUIDs, validated by Zod |
| `branches` | Turns them into a branch or warehouse the person may use |
| `orders`, `products`, `cash-register` | Receive branded ids already authorized; they check no assignment |
| Clients | Show the names core sends; they decide no permission |

## 7. Persistence

| Table | Change |
| --- | --- |
| `Branch` (new) | `id`, `companyId`, `name` varchar(60), `nameKey`, `address` varchar(200) null, `phone` varchar(30) null, `warehouseId`, `isMain`, `createdAt`. Unique `(companyId, id)`, `(companyId, nameKey)`, and `(companyId) WHERE isMain`. Foreign key `(companyId, warehouseId)`, `RESTRICT` |
| `BranchAssignment` (new) | Primary key `(companyId, userId, branchId)`; composite foreign keys to `user` and `Branch` |
| `WarehouseAssignment` (new) | Primary key `(companyId, userId, warehouseId)`; the same |
| `Warehouse` | `nameKey` with unique `(companyId, nameKey)`; drops `isMain` |
| `CashRegister` | `branchId` with unique `(companyId, branchId)`; drops `isMain` |
| `Order` | `branchId` not null; `stockWarehouseId` null; `CHECK (NOT "stockDeducted" OR "stockWarehouseId" IS NOT NULL)`; composite foreign keys |
| `TeamInvitation` | `branchIds uuid[]` and `warehouseIds uuid[]`, not null, default `{}` |
| `StockMovement` | Index `(companyId, warehouseId, position DESC)` |
| `Order` index | `(companyId, branchId, createdAt DESC, id)`, for the list filter and the figures per branch |
| `CompanyRole` | Value `warehouse_keeper` |

The three new tables have the `companyId` default, `ENABLE` and `FORCE ROW LEVEL SECURITY` and the company policy, in the transaction that creates them.

**View `BranchStockWarehouse(companyId, branchId, warehouseId)`**: the warehouse each branch's sales use now, which is its own with the feature on and the main branch's with it off. It is the only SQL that knows the feature.

```sql
CREATE VIEW "BranchStockWarehouse" WITH (security_invoker = true) AS
SELECT b."companyId", b.id AS "branchId",
  CASE WHEN EXISTS (SELECT 1 FROM "BusinessFeature" f WHERE f."companyId" = b."companyId" AND f.feature = 'branches_and_warehouses')
    THEN b."warehouseId" ELSE m."warehouseId" END AS "warehouseId"
FROM "Branch" b JOIN "Branch" m ON m."companyId" = b."companyId" AND m."isMain";
```

- `security_invoker` keeps the tenant policies for `core_app`; without it the view would read as its owner and cross companies.
- `scripts/provision-role.sql` revokes everything and grants again only on `pg_tables`, which has no views. It gains an explicit `GRANT SELECT` on this one.
- `undeductedDueAndFit`, `pendingDueAndFit`, `loadStockOrders` and the definer function join stock with `CASE WHEN o."stockDeducted" THEN o."stockWarehouseId" ELSE <view>."warehouseId" END`. A missing row counts as 0, as they already do.

**Migrations**, all generated with the Prisma CLI. There are no customers in production, so they are kept simple: constraints are added directly, under the usual `lock_timeout` and `statement_timeout`, without a separate validation. `SET NOT NULL` and the `CHECK` are what verify the backfill.

| Task | Migration | Content |
| --- | --- | --- |
| T1 | `add_warehouse_keeper_role` | Only `ALTER TYPE … ADD VALUE`: the value cannot be used in the transaction that adds it |
| T1 | `add_branches` | Fails closed without a role that bypasses RLS. Creates the three tables and their policies and the invitation columns. Gives every company its warehouse if missing and a main branch «Principal» on it. Backfills `Warehouse.nameKey`, `CashRegister.branchId`, `Order.branchId` and one `BranchAssignment` per seller. Drops `CashRegister.isMain`; gives `Warehouse.isMain` the default `false` until T2 drops it |
| T1 | `index_orders_by_branch` | `Order (companyId, branchId, createdAt DESC, id)`, `CONCURRENTLY`, alone in its file |
| T2 | `move_stock_to_branch_warehouses` | Creates the view; adds `Order.stockWarehouseId`, backfilled with the main warehouse on deducted orders, and its `CHECK`; replaces the definer function; drops `Warehouse.isMain` |
| T2 | `index_stock_movements_by_warehouse` | `CONCURRENTLY`, alone in its file |

**Deploy window.** Everything ships in one release. The migrations run before the old version is replaced, and until then the old version fails in these places:

| Reason | What fails in the old version |
| --- | --- |
| `Warehouse.isMain` is gone | Product list and page, public catalog, variant pickers and scan, stock counts and adjustments, stock deductions, returns and their recovery |
| `CashRegister.isMain` is gone | Opening and reading the register, and with it the in-store sale |
| `Order.branchId` is required | Recording any order |
| The old code does not know the assignments | A seller who joins a team in those seconds is left without a branch |

The first three are errors, not wrong data, because each statement fails whole, and they end when the new version replaces the old one. The last one gives no error and does not end by itself: that seller cannot sell until an administrator saves their access in «Equipo», which gives them the main branch or the ones chosen. The app keeps its sales and sends them again; WhatsApp messages, cancellations and deductions are retried by their jobs; on the web, the buyer or the seller repeats. Deploying outside selling hours makes the window harder to notice.

Rows read are validated with Zod, as in the neighbouring repositories.

## 8. Contracts between applications

New `shared/contracts/branches.ts`: `branchesHeader = "x-branches"`, `maxBranches`, `maxWarehouses`, and

```ts
// GET /api/workplaces, any active person
export const workplacesResponseSchema = z.object({
  enabled: z.boolean(),
  branches: z.array(z.object({ id: z.uuid(), name: z.string(), isMain: z.boolean(), sellsHere: z.boolean(),
    warehouse: z.object({ id: z.uuid(), name: z.string() }) })),
  warehouses: z.array(z.object({ id: z.uuid(), name: z.string() })),
});
export const orderPlaceSchema = z.strictObject({ branch: z.object({ id: z.uuid(), name: z.string() }),
  warehouse: z.object({ id: z.uuid(), name: z.string() }).nullable() });   // null when the order is cancelled
```

| Contract | Change |
| --- | --- |
| `completeOrderSchema`, `createOrderSchema`, `pendingOrderSchema` | Optional `branchId` |
| `orderAggregateSchema` | Optional `place`, sent only with the header and the feature on. `stockDue` does not change: clients join it with `place.warehouse.name` to write «Esperando stock en el almacén …» |
| `GET /api/orders/catalog` | Optional `branchId` (the branch of a new sale) or `orderId` (the warehouse of that order, for anyone with `orders.view`; `404 ORDER_NOT_FOUND`), never both (`400 INVALID_INPUT`) |
| `GET /api/orders/mixed` | Optional `branchIds`, comma separated, because the route refuses a repeated parameter |
| `orderApiErrorSchema` | `BRANCH_NOT_ALLOWED`, `BRANCH_REQUIRED` |
| Product create, save and variant patch | Optional `warehouseId` |
| `GET /api/products/:id` | Optional `warehouseId`: whose units `stock` shows and a count replaces |
| `GET /api/products/:id/stock` (new, `products.view`) | `{ warehouses, variants: [{ variantId, units: [{ warehouseId, quantity }] }] }` |
| `VARIANT_HAS_STOCK` | Optional `where`: `{ kind: "named", warehouses: [{ name, quantity }] }` or `{ kind: "hidden" }` (feature off and units elsewhere), only with the header |
| `POST /api/stock/adjustments` | Optional `warehouseId` |
| `GET /api/stock/movements`, `GET /api/stock/variants` | Optional `warehouseId`; each movement has an optional `warehouse` |
| `GET /api/invitations` | Role `warehouse_keeper` only with the header; otherwise `seller` |
| `team.ts` (web only) | Role `warehouse_keeper`, `branchIds` and `warehouseIds` on members, invitations and requests |

| Situation | With the header | Without it (installed app) |
| --- | --- | --- |
| No place named, person with one | Used | Used |
| No place named, none or several | `400 BRANCH_REQUIRED` or `WAREHOUSE_REQUIRED` | `400 INVALID_INPUT` |
| Named place not allowed, when writing or reading | `409 BRANCH_NOT_ALLOWED` or `WAREHOUSE_NOT_ALLOWED` | Cannot happen |

**Who sends the header.** Core takes a request without it for an installed app, so each client sets it in one place and no screen adds it by hand:

| Client | Where it is set | Task |
| --- | --- | --- |
| Web, requests from the browser | `send` in `apps/core/app/lib/request.ts`, which every `requestJson` and `requestFile` goes through: variant picker, adjustments, catalog search, order review and cancellation | T1 |
| Web, page loaders and forms | No header: they run in core and call the use cases directly, always as a client that knows branches (`client: "current"`) | T4, T5 |
| New app | `apps/mobile/src/shared/infrastructure/api-client.ts` | T3 |

The web calls that use `fetch` directly (access, joining, the buyer's payment, quotations, the catalog cart) receive no place and do not need it. A new web call to a route that names places uses `requestJson`. The header never grants anything: permissions and assignments are checked the same with or without it.

The refusal of a place is not `PERMISSION_DENIED`: that code makes the app show the role notice and reload the access.

Core is deployed before the app, so the new app never meets a core that rejects `branchId` as an unknown field.

## 9. Events and cross-feature integration

| Event or capability | Change |
| --- | --- |
| `product_stock_increased` (in transaction) | Gains `warehouseId`. Published by adjustments, cancellations and edits that return units |
| `company_created` | Its handler also creates the main branch |
| `order_cancelled` | Unchanged; the handler reads `stockWarehouseId` from the locked order |
| Recovery job | Unchanged code; its two queries read the warehouse in use |
| `branches` → others | `loadWorkplaces`, `mainBranch`, `listBranchPeople`, `findTicketBranch`, injected through each `composition.ts` |
| `products` → `branches` | `createWarehouse`, `renameWarehouse`, `listWarehouses`. `products` never imports `branches` |

| Failure window | What happens | Effect for the user |
| --- | --- | --- |
| Company created, handler not run yet | No main branch: recording a sale answers `INVALID_STORED_DATA`, logged | The event retries; same window as the main warehouse today |
| A branch changes warehouse | No event. Its due orders that fit are found by the next recovery pass | Deducted within about a minute |
| The feature is switched | The same | The same |
| Serving waiting orders fails after an adjustment | Contained by its savepoint, as today | Deducted by the recovery job |

## 10. Mobile

| File (under `apps/mobile/src`) | Change |
| --- | --- |
| `shared/infrastructure/api-client.ts` (T3) | Sends `x-branches: 1` in every request |
| `features/branches/` (new) | `infrastructure/workplaces-api.ts`, `infrastructure/selected-branch.ts` (secure store, key by account), `presentation/use-workplaces.ts`, `presentation/sale-branch-line.tsx`, `presentation/place-sheet.tsx` |
| `features/orders/application/order-operations.ts` | The two new codes are final; the draft and the review of a kept sale carry `branchId` |
| `features/orders/infrastructure/order-api.ts` | `branchId` in the catalog search and `branchIds` in the list |
| `features/orders/presentation/new-order-screen.tsx`, `product-picker-sheet.tsx`, `unsent-sales.tsx` | Branch line, choice, stock of the branch, «Sucursal» in the review, texts of the refusals |
| `features/orders/presentation/order-stock.ts`, `order-detail-*` | Texts with the branch and warehouse of `place` |
| `features/orders/presentation/order-history-screen.tsx` | Branch filter |
| `features/products/` | «Stock por almacén», warehouse of a count and of initial stock, warehouse in adjustment, history and filters |
| `components/app-tabs.tsx`, home | Pedidos, WhatsApp and the orders of Inicio only with `orders.view` |
| `features/users/`: `invitations-screen.tsx`, `invitations-api.ts` (T3) | Role Almacenero |

The local queue needs no migration: `branchId` is an optional field of the stored request.

| Situation | Decision |
| --- | --- |
| Kept sale with `branchId`, branch lost | `BRANCH_NOT_ALLOWED`: rejected, not retried; reviewed with another branch and the same id |
| Kept sale without `branchId` (older app), one branch | Recorded in it |
| The same with several | `BRANCH_REQUIRED`: rejected; the review asks for the branch |
| Kept sale and feature off when it arrives | Recorded in the main branch |
| Workplaces cannot be read | The sale does not start; **Reintentar** |
| Remembered branch no longer in `sellsHere` | Forgotten; asked again if there are several |

## 11. Transactions and concurrency

**Lock order**, unchanged and extended: company (management only) → register shift → order → stock rows of one warehouse by `variantId`. No transaction locks stock of two warehouses, except deleting a variant, which locks its rows by `warehouseId`.

**Stock engine for one warehouse:**

1. In `wait` mode, insert with quantity 0 the missing rows of existing variants, ordered by `variantId`, `ON CONFLICT DO NOTHING`. The transaction holds no stock lock yet from this call, so two of them cannot wait on each other in a cycle.
2. Lock the rows `FOR UPDATE` in `variantId` order, plan, and write counts and movements.
3. In `skip_locked` mode (recovery) no row is created: a missing one is 0 and the order does not fit.

A variant created with initial stock keeps its current path: its row and movement are inserted together in the chosen warehouse, and no row in the others.

**Deduction:** the order is locked, its warehouse resolved once, stock deducted there and `stockWarehouseId` stored with `stockDeducted`, all in one transaction. The branch row is not locked: a deduction that commits after a concurrent change of warehouse is the same as one done just before it, and the order says which warehouse it used.

**Two operations at once:**

| Case | Result |
| --- | --- |
| Two branches sharing a warehouse sell the last unit | The second waits on the stock row and is short: an in-store sale is refused, an order waits |
| Two people open the register of the same branch | The unique index leaves one shift; the other answers `SHIFT_ALREADY_OPEN` |
| First opening of a branch, twice | `ensureBranchRegister` inserts with `ON CONFLICT DO NOTHING` and reads the winner |
| An administrator removes a branch while its seller charges | The assignment is read inside the charging transaction. If the removal committed first, nothing is recorded; if not, the sale happened before it |
| Two branches created with the same name, or number 21 | The company lock serializes them; the unique index backs the name |
| Variant deleted while an adjustment adds units in another warehouse | The deletion waits on the foreign key and then fails; a violation of the `WarehouseStock` key answers `VARIANT_HAS_STOCK`, not `VARIANT_HAS_ORDERS` |

**Duplicates:** branches and warehouses use an id created by the client, so repeating returns the stored one. Orders, shifts, expenses and adjustments keep their current policy.

## 12. Code organization

```text
apps/core/src/features/branches/
├── domain/{branch,workplaces}.ts
├── application/{load-workplaces,save-branch,list-places,create-main-places}.ts
├── infrastructure/{branch-repository,workplaces-repository,assignment-repository}.ts
├── presentation/{workplaces-routes.ts,branches-routes.ts,branches-screen.tsx,branch-dialog.tsx,warehouse-dialog.tsx,sale-branch.tsx,selected-branch-cookie.ts}
└── composition.ts
apps/core/app/routes/branches.tsx                     «Sucursales», public and localized
apps/core/src/shared/presentation/reads-branches.ts   beside reads-discounts.ts
```

- `products/infrastructure/warehouse-repository.ts`: `mainWarehouseStock` is replaced by `stockIn(scope)`, a lateral sum over the index `(companyId, variantId)`.
- `orders/infrastructure/order-place-repository.ts` (new, T2): branch and warehouse, with names, of some orders in one statement. T2 uses it for the stock due, T4 for the answers and T6 for the assistant's readiness. Every route that answers an order goes through one helper that adds `place` when the client reads it.
- `team` receives `replaceAssignments` from `branches` by injection.
- The static test on stock writes keeps its list; a second one fails if code outside `branches` reads an assignment table.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `branch_saved` | info | `branches/composition.ts` | `["companyId","userId","branchId","created","warehouseChanged"]` |
| `warehouse_saved` | info | `products` | `["companyId","userId","warehouseId","created"]` |
| `member_places_changed` | info | `team/composition.ts` | `["companyId","userId","memberId","branchCount","warehouseCount"]` |
| `place_refused` | info | Entry points of sale, register, adjustment and product | `["companyId","userId","operation","reason","readsBranches"]`; `reason`: `not_allowed`, `required` |
| `main_branch_missing` | error | `branches`; replaces `main_warehouse_missing` | `["companyId","stage"]` |
| `order_stock_deducted`, `order_stock_waiting`, `order_stock_adjusted`, `waiting_orders_served`, `stock_adjustment_recorded`, `stock_movement_write_failed` | as today | as today | add `"warehouseId"` |
| `register_opened`, `register_closed` | info | `cash-register/composition.ts` | add `"branchId"` |

Names, addresses, phones, amounts, quantities and notes are never logged. `place_refused` with `readsBranches: false` tells how many people are still held back by an old app.

## 14. Tests

**Unit (core)**

- `test("a seller sells only in the assigned branches and an administrator in all")`
- `test("with the feature off everyone who sells does it in the main branch, whatever branch is named")`
- `test("an unnamed branch is the only one, and is required when there are none or several")`
- `test("an unknown branch and one of somebody else get the same refusal")`
- `test("an almacenero sees and adjusts only the assigned warehouses")`
- `test("with the feature off an almacenero keeps the main warehouse only when it is assigned")`
- `test("an installed app reads the branch's stock with one branch and the total with several")`
- `test("naming a warehouse that is not the person's is refused when reading products, variants and movements")`
- `test("with the feature off a named warehouse reads the main one")`
- `test("a repeated company event finds the main places and succeeds")`
- `test("the short lines of a refused charge show the units of the shift's branch")`
- `test("every web request to core says that it knows branches")`
- `test("the web starts in the remembered branch and asks again when it was lost")`
- `test("moving the main branch to a warehouse without stock warns that the catalog shows sold out")`
- `test("saving a seller without branches or an almacenero without warehouses is refused")`
- `test("saving a member's places without changing the role keeps the assistant connections")`
- `test("an order deducted from one warehouse returns and adds units there after its branch moves")`
- `test("a restock serves only the orders of its warehouse")`
- `test("a product saved without touching stock needs no warehouse")`
- `test("the ticket omits the empty lines of the branch")`
- `test("charging refuses a seller who does not sell in the register's branch")`
- `test("the review of a refused sale keeps its identity with the new branch")`

**Core integration**

- `test("the migration gives every company a main branch, its orders, register and sellers")`
- `test("branches, assignments and places of another company are not found")`
- `test("the warehouse view answers only the company of the context")`
- `test("the application role reads the warehouse view after provisioning")`
- `test("two branches sharing a warehouse cannot sell the same unit")`
- `test("a movement creates the missing stock row of an existing variant once")`
- `test("a waiting order is deducted from the new warehouse after its branch changes")`
- `test("a waiting order uses the main warehouse after the feature is switched off")`
- `test("the companies with overdue deductions are found by the warehouse each order uses")`
- `test("an almacenero cannot read the stock or the movements of another warehouse through any product or stock route")`
- `test("an almacenero without the header adjusts the only warehouse assigned and is refused orders")`
- `test("subtracting in one warehouse and adding in another never raises the product's total")`
- `test("the open shift and the stock of a branch return when the feature is switched on again")`
- `test("movements add up to the stock of every variant in every warehouse")`
- `test("deleting a variant names the warehouses that still hold units")`
- `test("each branch has its own open shift")`
- `test("a seller cannot charge, open, spend or close in another branch")`
- `test("creating a branch twice with one id leaves one")`
- `test("branch 21 is refused")`
- `test("a sale without a branch from a person with several is refused as invalid input and records nothing")`
- `test("an order answered without the header has no place")`
- `test("an almacenero invitation reads as seller without the header")`
- `test("the sales summary of the branches adds up to the whole business")`
- `test("every private route declares its permission")` (existing table, new rows)

**Mobile**

- `test("a new sale asks for the branch once and remembers it for the account")`
- `test("a kept sale whose branch was lost waits as not saved with its reason")`
- `test("a sale kept by an older app asks for the branch when reviewed")`
- `test("a waiting order names its warehouse")`
- `test("an adjustment keeps its rows when the warehouse changes")`
- `test("the stock by warehouse that fails to load shows a retry and no zero")`
- `test("without orders.view the tabs are Inicio and Productos")`
- `test("an almacenero invitation shows its own role")`

**Web E2E (happy path)**

- `test("an administrator creates a warehouse and a branch and assigns a seller")`
- `test("a seller opens the register of the branch, charges and sees its stock go down")`
- `test("an almacenero adjusts the stock of the assigned warehouse")`

**Pending manual checks:** the previous release of the Android app against the new core, for criteria 18, 19, 22, 23, 28 and 29 of the product definition; the printed ticket with the lines of the branch.

## 15. Limits and checks during implementation

- Out, with real risk: the voucher keeps the business's fiscal address and establishment code; a delivered sale recorded in the wrong branch has only a partial correction. Out, with minor risk: a branch that closes stays in the lists. None has a Todoist task.
- Check that `security_invoker` behaves as designed in both directions: `core_app` filtered by RLS, and the definer function, whose owner bypasses it, seeing every company.
- Check with `EXPLAIN` that the due-and-fit queries keep `Order_undeducted_pending_idx` after joining the view, and that the product list keeps its time with 20 warehouses.
- Check that the total over warehouses stays inside the safe integer range where it is parsed.
- The dashboard (6hwh27JQcWXwGvq3) will import `mainWarehouseStock`. Whoever merges second replaces it with `stockIn(scope)` over the person's warehouses. As the export disappears, the conflict is a compile error and not a wrong figure.
- Integration tests that insert orders directly need a main branch. One helper in `apps/core/tests/support/` creates the company's main warehouse and branch; T1 changes the tests mechanically, and T2 adds the warehouse of the deducted ones.
- On merge, the still-valid rules move to `docs/branches.md` (new), `products.md`, `orders.md`, `cash-register.md`, `access.md` and `assistants.md`, and both drafts are deleted.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1   T1 main branch and places
Wave 2   T2 stock per warehouse, inside core │ T3 management and team
Wave 3   T4 sell and charge in a branch (web) │ T5 stock per warehouse (web) │ T6 assistant     (all after T2)
Wave 4   T7 mobile sales (after T3, T4) │ T8 mobile stock and Almacenero (after T3, T5)
```

| Task | Expected lines, code and tests |
| --- | --- |
| T1 | 1,000 |
| T2 | 1,500 |
| T3 | 1,500 |
| T4 | 1,500 |
| T5 | 1,400 |
| T6 | 900 |
| T7 | 1,200 |
| T8 | 1,000 |

The figures are estimates made from the files each task names, not measurements. They leave out mechanical edits: test data that now needs a main branch (T1) and calls that gain a warehouse (T2).

Eight tasks. Why not fewer:

- T1 holds only what T2 and T3 both need, so they run in parallel. Joined with either, it would reach 2,500 lines.
- T2 is one task because the signature of the stock engine reaches products and orders at once.
- T4, T5 and T6 work mainly in different folders (`orders`, `cash-register` and `in-store-sales`; `products`; `assistants`), and any two pass 2,000 lines.
- T7 and T8 are in different mobile folders and together reach 2,200.

If a task in progress goes clearly past its figure, its worker reports it instead of cutting tests. T4 has a natural cut: the register and the in-store sale on one side, the orders on the other.

Files edited by tasks that can be open at the same time, where small conflicts are expected at each merge. T4, T5 and T6 need only T2, so they may start while T3 is still open:

| File | Tasks |
| --- | --- |
| `app/locales.ts`, one file with every web text | T3, T4, T5 |
| `products/composition.ts` | T2, T3, T5 |
| `products/infrastructure/warehouse-repository.ts` | T2, T3 |
| `app/routes/private-layout.tsx`, `src/composition/route-permissions.integration.test.ts` | T3, T5 |
| `orders/composition.ts` | T4, T6 |

The conflicts are of text, not of behavior: whoever merges second brings the integration branch in and resolves them. Merging T3 before T4 and T5 avoids most of them, but they do not wait for it. T3 adds no migration and creates warehouses without naming `isMain`, so it compiles before and after T2 drops the column. Mobile texts are per feature, so T7 and T8 do not meet there.

The product's slices map to T1 (1), T2, T3 and T5 (2), T3, T4 and T7 (3), T3, T5 and T8 (4), T4, T5 and T6 (5). All acceptance criteria below cite the numbers of the product definition. Every user-facing text is added in Spanish and Portuguese; a hardcoded one is a blocker.

### T1. Main branch and places

**Scope:** the T1 migrations; `branches` with `loadWorkplaces`, the rules of §5.1, `mainBranch` and `createMainPlaces`; feature key, role and permission; `shared/contracts/branches.ts`, `reads-branches.ts` and `GET /api/workplaces`; the header in every web request; `Order.branchId`, with `SalePlace` and `resolveSaleBranch` in order creation; the register looked up by the main branch. Every existing caller passes the main branch.
**Out of scope:** any change in how stock is read or written, which keeps using `Warehouse.isMain` until T2; a register for another branch; any screen; anything in mobile; new fields in existing requests; offering the new role.
**Acceptance criteria:**
1. With the feature off, the existing core, mobile and E2E tests pass with no change in what they expect (16).
2. After migrating a database with orders, a register and two sellers, each order and the register have the main branch, and each seller one assignment.
3. With branches inserted by the test and the feature on, a seller of Miraflores gets it as the only branch to sell in and an administrator gets all; with the feature off, both get only the main one.
4. Places of another company are never read (11).
5. Every request made with `requestJson` or `requestFile` carries `x-branches: 1`.
**Tests:** unit tests of `Workplaces` and its rules, reading scopes included, of the repeated company event and of the web's header; integration tests of the migration, isolation and the route's permission.
**Files:** modifies `app/lib/request.ts` and its test, `prisma/schema.prisma`, `scripts/seed.ts`, `tests/e2e/fixtures.ts`, `tests/support/sales-load-fixture.ts`, `orders/composition.ts`, `orders/application/{create-order,create-complete-order,register-immediate-sale,create-catalog-order,apply-chat-message}.ts`, `orders/infrastructure/order-repository.ts`, `cash-register/{composition,application/open-register,infrastructure/shift-repository}.ts`, `products/application/create-main-warehouse.ts` and its test, `products/infrastructure/warehouse-repository.ts`, `users/domain/role-permissions.ts`, `business-features/domain/feature.ts`, `src/composition/event-handlers.ts`; creates `src/features/branches/{domain,application,infrastructure}`, `branches/presentation/workplaces-routes.ts` and the test helper of §15; adds its route to `src/composition/route-permissions.integration.test.ts`. Pattern: migration `20261223034210_add_roles_and_business_features`.
**Implementation notes** (performance): read the person's places at most once per request, plus the read inside the transaction of a sale. The index of orders by branch is declared in the Prisma schema; T4 and T6 check with `EXPLAIN` that they use it.
**Review:** own — isolation, permissions and a migration that changes existing data.
**Depends on:** nothing.

### T2. Stock per warehouse, inside core

**Scope:** the T2 migrations, the view and its grant; the engine per warehouse and the missing row; `StockScope` in every stock read and `readStockByWarehouse`; `warehouseId` in the inputs of the product and adjustment use cases; the warehouse of an order in deduction, waiting, restoration, recovery, dispatch queue and stock due; `order-place-repository.ts`. Every existing caller passes the main branch's warehouse.
**Out of scope:** any screen; new fields in existing requests or answers; the register.
**Acceptance criteria:**
1. With the feature off, the existing core, mobile and E2E tests pass with no change in what they expect (16).
2. With branches and warehouses inserted by the test and the feature on: 5, 6, 7 and 8 hold, and so does the stock part of 2.
3. For every variant, the movements of each warehouse add up to its stock after sales, cancellations, edits, adjustments and counts (12).
4. After migrating, each deducted order has the main warehouse.
**Tests:** unit tests of the order's warehouse and of restocking; integration tests of the view, the engine, waiting orders, overdue companies and movements.
**Files:** modifies `prisma/schema.prisma`, `scripts/provision-role.sql`, `products/{stock-writer,composition}.ts`, `products/application/{apply-stock-movements,restore-cancelled-order-stock,events,create-main-warehouse}.ts`, the product use cases of §5.3, the repositories of §3, `src/composition/{stock-movements,event-handlers}.ts`, `orders/composition.ts`, `orders/application/{deduct-due-stock,describe-order-stock-due,fulfill-order,list-dispatch-queue}.ts`, `orders/infrastructure/order-repository.ts`, and, mechanically, the fixtures and tests that still name `isMain`: `tests/e2e/fixtures.ts`, `tests/support/sales-load-fixture.ts`, `evals/lib/production-seeding.integration.test.ts`, `companies/register-company.integration.test.ts` and `products/infrastructure/{warehouse-repository,main-warehouse-stock,product-options-migration}.integration.test.ts` (the other migration tests stop at an earlier migration and keep it); creates `orders/infrastructure/order-place-repository.ts`. Pattern: migration `20261219060000_move_stock_to_main_warehouse`.
**Implementation notes** (performance): filter waiting orders by the event's warehouse in the SQL of `listWaitingOrderIds`, before its `LIMIT`, so orders of other warehouses do not use up the batch. Resolve the warehouse of each branch once per statement (a small CTE over the view), not with the feature lookup per order row. `stockIn(scope)` is written here, so the lateral sum per variant described in T5 applies from this task: check the product list and its «in stock» filters with `EXPLAIN` and several warehouses.
**Review:** own — stock, concurrency, isolation of the view and a migration that changes existing data.
**Depends on:** T1.

### T3. Branches, warehouses and team

**Scope:** «Sucursales» with both lists, forms, notices and the confirmation of a warehouse change; their routes and menu entry; `changeMemberAccess`, invitation and joining with places; «Equipo» with **Editar acceso**; the Almacenero invitation from the contract to the app's screen; and what both mobile tasks share: the header `x-branches`, `workplaces-api.ts` and `use-workplaces.ts`.
**Out of scope:** choosing the branch of a sale; the almacenero's screens other than the invitation.
**Acceptance criteria:**
1. Creating «Miraflores» twice with one id leaves one; «miraflóres» is refused next to the field; branch 21 is refused.
2. Switching the feature on in a business with 3 sellers shows the three in «Principal» (15).
3. Changing the main branch to a warehouse without stock warns before saving (30).
4. A branch or warehouse of another business behaves as nonexistent (11).
5. An almacenero's invitation shows as «Vendedor» in an installed app and as «Almacenero» in the new one; on joining, the role is `warehouse_keeper`.
**Tests:** unit and integration tests of places, team, limits, the warning and invitations; the mobile test of the invitation; the E2E test of creating and assigning.
**Files:** modifies `src/features/team/**`, `shared/contracts/{team,invitations}.ts`, `app/routes.ts`, `app/routes/{team,private-layout}.tsx`, `app/locales.ts`, `products/composition.ts`, `products/infrastructure/warehouse-repository.ts`, `src/composition/{route,page}-permissions.integration.test.ts`; in mobile, `shared/infrastructure/api-client.ts`, `features/users/infrastructure/invitations-api.ts`, `features/users/presentation/{invitations-screen.tsx,translations.ts}`; creates `branches/application/{save-branch,list-places}.ts`, `branches/presentation/{branches-routes.ts,branches-screen.tsx,branch-dialog.tsx,warehouse-dialog.tsx}`, `app/routes/branches.tsx` and the mobile `features/branches/{infrastructure/workplaces-api,presentation/use-workplaces}.ts`. Pattern: `team-screen.tsx` and `team-routes.ts`.
**Implementation notes** (performance): keep the answer of `GET /api/workplaces` in the app's query cache, shared by all screens and refreshed on opening the app and after a refusal of a place, instead of one request per screen.
**Review:** own — permissions, isolation and the invitation contract.
**Depends on:** T1.

### T4. Sell and charge in a branch, core and web

**Scope:** `branchId` in every seller creation route and its refusals; `place` in order answers; catalog by branch; filter `branchIds`; branch choice and cookie in «Venta en tienda», «Caja» and «Nueva venta»; a register per branch, shifts and their filter; «Vendedor» by branch; ticket; order view and list texts.
**Out of scope:** the mobile app; products screens; the assistant.
**Acceptance criteria:**
1. 1, 3, 9, 13, 14, 17 and 20 of the product definition, and the register part of 2.
2. A saved order names its branch and the warehouse its figures come from, in every state of the table «Saved order» (25, 26).
3. A sale without a branch from a person with several and without the header answers `400 INVALID_INPUT` and records nothing; with one, it is recorded in it (18, 28).
4. Without the header, no order answer has `place`; the web's review and cancellation, which send it, name the branch.
5. A charge refused for lack of stock shows the units of the shift's branch.
**Tests:** unit tests of charging, short lines, ticket and the remembered branch; integration tests of refusals, shifts, switching off and on, creation without a branch and answers without the header; the E2E test of selling in a branch.
**Files:** modifies `shared/contracts/orders.ts`, `orders/presentation/**` (`api-routes.ts`, `order-json.ts`, view and list), `orders/composition.ts`, `src/features/{cash-register,in-store-sales}/**`, `app/routes/{in-store-sale*,cash-register*,order-new,order-list,order-detail,order-ticket}`, `app/locales.ts`; creates `branches/presentation/{sale-branch.tsx,selected-branch-cookie.ts}`. Pattern: `reads-discounts.ts` and the handling of `discounts` in `order-json.ts`.
**Implementation notes** (performance): the filter of the list uses the index `Order (companyId, branchId, createdAt DESC, id)` that T1 creates. Check it with `EXPLAIN`.
**Review:** own — money, permissions and the web-mobile contract.
**Depends on:** T2.

### T5. Stock per warehouse, core and web

**Scope:** `warehouseId` in product and stock routes, for reading and writing; `GET /api/products/:id/stock`; «Stock por almacén», the warehouse of a count and of initial stock; adjustment and history with warehouse; reason for not deleting a variant; the web version of the almacenero (menu, Inicio, Productos, no-assignment notice).
**Out of scope:** the mobile app; management of warehouses; the assistant.
**Acceptance criteria:**
1. 4, 10 and 24 of the product definition.
2. An unnamed count or adjustment of an administrator with 4 warehouses changes nothing; a price-only edit is saved (22).
3. Without the header, an almacenero with 5 and 5 of 30 units reads 10 (29); one with a single warehouse adjusts it and is refused orders (the core part of 19).
4. Pedro, of «Principal», asks for Surco in the product, its stock per warehouse, the variant search and the movements: each one answers `WAREHOUSE_NOT_ALLOWED` and no units. The web pages with Surco in their address do the same.
5. On the web, a seller with one branch reads the total of all warehouses in the variant picker, not that branch's.
6. Deleting a variant with 3 units in Surco says so; with the feature off it says that there are units in another warehouse.
**Tests:** unit tests of saving without stock; integration tests of reading a warehouse of somebody else through each route, of the setup's total, of the almacenero without the header and of deletion; the E2E test of the almacenero.
**Files:** modifies `shared/contracts/{products,stock}.ts`, `shared/product-variants.ts`, `products/presentation/**`, `products/composition.ts`, `products/application/{save-product,update-variant,create,delete-variant,record-stock-adjustment,list-stock-movements}.ts`, `src/composition/stock-movements.ts`, `app/routes/{product-*,stock-*,dashboard,private-layout}.tsx`, `app/locales.ts`, `src/composition/route-permissions.integration.test.ts`; creates the «Stock por almacén» component in `products/presentation/`. Pattern: `stock-api-routes.ts`.
**Implementation notes** (performance): add up the stock of the scope in a lateral subquery per variant before grouping by product, so several warehouses neither multiply rows nor change the count of variants. Read «Stock por almacén» in one statement for all variants and warehouses, and only when the section is shown.
**Review:** own — stock, permissions and the web-mobile contract.
**Depends on:** T2.

### T6. Branches and warehouses in the AI assistant

**Scope:** `sucursal` in **Resumen de ventas**, **Lo más vendido** and **Productos sin ventas**, down to their queries; units per warehouse in **Ver producto**, with `readStockByWarehouse`; `almacen` when writing stock and in **Crear producto**; warehouse in an order's readiness, with `order-place-repository.ts`. T2 creates both reads.
**Out of scope:** **Buscar pedidos** by branch.
**Acceptance criteria:**
1. The summaries of the branches for the same dates add up to the one of the business (21).
2. Editing stock without naming a warehouse, with several, changes nothing and lists them.
3. **Crear producto** without a warehouse uses the main branch's and says so.
4. An unknown branch name answers the list of branches and reads no sale.
5. The readiness of a waiting order names its warehouse.
**Tests:** unit tests of each tool with fakes; the integration test of the summary.
**Files:** modifies `assistants/presentation/tools/{products,orders,sales-summary,best-sellers,unsold-products,edit-variant,create-product}*`, `assistants/domain/order-projection.ts`, `src/composition/assistant-*-capabilities.ts`, `orders/application/{summarize-sales,summarize-sold-variants,find-variant-sale-dates}.ts`, `orders/{composition,composition-sales-summary,composition-sold-variants}.ts`, `orders/infrastructure/{sales-summary,sold-variants}-repository.ts`, `products/infrastructure/product-sales-repository.ts`. Pattern: `sales-summary-tool.ts`.
**Implementation notes** (performance): resolve the branch name once per tool call. The sale dates of **Productos sin ventas** walk `OrderItem` by variant and `LIMIT 1`; with a branch they must join `Order`, so check with `EXPLAIN` a variant sold often in another branch and never in the one asked. The figures per branch use the index that T1 creates; check it too.
**Review:** own — writes stock and reads sales figures.
**Depends on:** T2.

### T7. Mobile: sell in a branch

**Scope:** the remembered branch; branch in «Nueva venta», its picker and review; unsent sales; branch and warehouse in the saved order; branch filter in the list.
**Out of scope:** products and stock screens.
**Acceptance criteria:**
1. Luis chooses Surco once and the next sale starts there; Rosa has nothing to choose.
2. A sale kept without connection whose branch was lost waits as «Venta no guardada» with its reason, and is recorded once after choosing another (18, 23).
3. The order view shows the texts of 25 and 26.
4. With the feature off, the screens and requests are today's, except for the header.
**Tests:** the mobile tests of sales and waiting orders in §14.
**Files:** modifies those of §10 under `features/orders/`; creates `features/branches/infrastructure/selected-branch.ts` and `presentation/{sale-branch-line,place-sheet}.tsx`. Pattern: `payment-methods-cache.ts` and the handling of `SELLER_DISCOUNT_LIMIT`.
**Implementation notes** (performance): read the person's places from the shared cache of `use-workplaces.ts` (T3), without a request per screen.
**Review:** own — the offline queue and the contract with core.
**Depends on:** T3 (header and `use-workplaces.ts`) and T4 (routes).

### T8. Mobile: stock per warehouse and Almacenero

**Scope:** «Stock por almacén»; warehouse of a count, of initial stock, of an adjustment and of the history; the almacenero's tabs, Inicio and notices.
**Out of scope:** sales; the invitation, which T3 does.
**Acceptance criteria:**
1. Pedro adjusts «Principal» without choosing it and sees only its movements, with the order number as text.
2. If «Stock por almacén» does not load, there is a retry and no 0, and the rest of the product works.
3. Losing the warehouse during an adjustment keeps the rows and says why.
**Tests:** the mobile tests of adjustment, stock by warehouse and tabs in §14.
**Files:** modifies those of §10 under `features/products/`, `components/app-tabs.tsx` and the home screen. Its warehouse choice uses the design system's sheet directly, so it shares no new file with T7. Pattern: `stock-adjustment-screen.tsx`.
**Implementation notes** (performance): use the same cached `GET /api/workplaces` as T7, and request the units per warehouse only on the product's screen, never per row of the list.
**Review:** own — a count or an adjustment in the wrong warehouse, and the contract with core.
**Depends on:** T3 (header and `use-workplaces.ts`) and T5 (routes).

### Final verification

- The manual checks of §14 with the previous release installed; 19 is completed here, on the device.
- The setup of the product's «Flow» on web, end to end: three warehouses, three branches, stock distributed and the total still 30 (24).
- Switching the feature off and on again after use (17), and the assistant's figures (21).

## 17. Questions decided by the review gate

Decided by the technical reviewer in round 1 and accepted by the coordinator, 2026-12-24; round 2 approved the design without new questions. The founder confirms them in the final pull request.

| Question | Answer and reason | Discarded |
| --- | --- | --- |
| 1. What happens to a sale recorded while the release is being deployed | One release: it is refused and retried. There are no customers in production, and the founder wants simple migrations. The old version fails in more places than the sale until it is replaced; the full list is under «Deploy window» in [§7](#7-persistence) | Two releases: every read of an order would handle «no branch» for a case nobody will meet. Keeping the `isMain` columns one more release would not avoid the refused sales |
| 2. Branch of a sale recorded by hand | The seller's, as the product gate answered. If the founder prefers «always the main branch», `SalePlace` of kind `person` becomes `main` and the selector of «Nueva venta» is removed from T4 and T7; no data or contract changes | Always the main branch |

Decided unless objected (the review gate had no objections):

- Changing a branch's warehouse rewrites no order: each undeducted order reads its warehouse when it is needed.
- The main warehouse is the one the main branch uses; the mark on the warehouse itself disappears.
- A new warehouse creates no stock rows; a missing one is 0.
- Every current seller gets an explicit assignment to the main branch, and a person without one is not assumed to sell anywhere.
- The installed app is recognized by the missing header `x-branches`, not by its version, and is refused with `INVALID_INPUT`.
- The web remembers the branch in a cookie per account, so the page opens directly in it.
- The assistant's tools always describe `sucursal` and `almacen`, also for businesses that do not use them.
- Changing only the branches of a person does not disconnect their AI assistant; changing the role does, as today.
- With the feature off, Almacenero can be kept but not given.
