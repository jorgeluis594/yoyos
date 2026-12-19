# Stock adjustments and movement history: technical design

**Status:** design closed, pending implementation. Based on `docs/drafts/ajustes-de-stock-e-historial-de-movimien.md`. Base: branch `ajustes-de-stock-e-historial-de-movimien` at `4e42cab6` (main warehouse already merged, PR #603). Approved by the architecture and performance review gate in round 3, 19/12/2026.

## 1. Technical goal

Every change of a variant's stock in the main warehouse writes, in the same SQL statement, one immutable `StockMovement` row with its signed quantity, resulting stock, kind and reference. One infrastructure module of `products` is the only code that writes `WarehouseStock` or `StockMovement`; orders, product editing, the assistant and the new adjustment all go through it. A new use case records a seller's adjustment (all or nothing, idempotent by a client UUID) and, in the same transaction, serves the waiting orders through the existing `product_stock_increased` listener. A paginated read lists the movements by variant and kind for the web page and a new mobile screen over one additive shared contract.

```text
 orders (deduct, ship/deliver, serve, edit)  ─┐
 cancellation job (order_cancelled)          ─┤
 product create / structure save / delete    ─┼─▶ products/infrastructure/stock-movements.ts ─▶ WarehouseStock + StockMovement (one statement)
 count edit (web, mobile, assistant)         ─┤
 recordStockAdjustment (POST /api/stock/...) ─┘        └─ adjustment with increases ─▶ product_stock_increased (in transaction) ─▶ orders serveWaitingOrders ─▶ «Venta» movements

 GET /api/stock/movements ─▶ listStockMovements (products) + order references (orders) + user names (users), wired in src/composition/stock-movements.ts
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Owner | `products`, which already owns `Warehouse` and `WarehouseStock`. No separate inventory feature. |
| Single writer | `apps/core/src/features/products/infrastructure/stock-movements.ts` is the only code that writes `WarehouseStock` or `StockMovement`. Every write and its movements are one SQL statement, so a stock change without its movement cannot commit. A static test fails if any other non-test source writes either table. |
| Immutability | The app role gets `SELECT, INSERT` on `StockMovement` and `StockAdjustment`, never `UPDATE` or `DELETE`. `apps/core/scripts/provision-role.sql`, which re-grants full DML on every public table after each migrate (deploy, `compose.yaml`, `run-tests.sh`, `run-evals.sh`), carries these two tables as an insert-only exception, like the read-only `Courier` and `DeliveryAgency`; the migration also revokes what the default privileges grant at creation. Movements are removed only by the cascade of a deleted variant. |
| Movement kinds | `sale`, `cancellation`, `order_edit`, `adjustment`, `count_edit`, `initial_stock`, a `CHECK` on the column. |
| Sale origin and user | Not stored. Read from the order at list time through an orders capability: `catalog`/`whatsapp` show «Cliente», `manual` shows the order's seller. Reason: the order already holds both and never changes its source. |
| Who moved it | `StockMovement.userId`, required for `adjustment`, `count_edit`, `cancellation`, `order_edit`; null for `sale` and for the deployment load. `OrderCancelled` and `OrderEdited` gain `userId`. `ProductAccess` becomes `{ companyId, userId }` (one type: every current user of it is a seller write); the adjustment, reads and searches take it too; the assistant passes `AssistantAccess.userId`. |
| Order reference | `StockMovement.orderId` without a foreign key. Reason: the reference is only for display and `Order` belongs to orders (its key includes `createdAt`); deleting an order (for example the expired catalog orders job) stays independent of movements, and a missing order shows no link. |
| Warehouse on the movement | `StockMovement.warehouseId` (always the main warehouse today). Reason: the movement describes one `WarehouseStock` row; future warehouses only add rows. Never shown. |
| Ordering | `position BIGINT GENERATED ALWAYS AS IDENTITY`, list sorted by `position DESC`. Reason: movements of one transaction share the moment, and row locks make `position` follow the real order per variant. `createdAt` defaults to `clock_timestamp()` and is only displayed. |
| Adjustment idempotency | The client generates the adjustment UUID when the form opens. `INSERT … ON CONFLICT DO NOTHING` decides; a repeat answers `409 ADJUSTMENT_ALREADY_RECORDED`, which the clients show as «Este ajuste ya estaba guardado.». No other idempotency state. |
| Adjustment and waiting orders | An adjustment with increases publishes `product_stock_increased` inside its transaction with the variants that increased; the existing orders listener serves them (budget 100 candidates / 500 ms, contained). A contained serving failure never rolls back the adjustment; recovery deducts within a minute. |
| Count edit | Unchanged behavior: it still publishes nothing. It now records `count_edit` with `new − current` read under the row lock; equal counts record nothing. Serving belongs to Todoist 6hwgCJh37mMQ3fRV, which only adds a publish call. |
| Deployment load | The migration inserts one `initial_stock` movement per main-warehouse row with `quantity > 0`, `userId` null, dated the migration. No transition period (no businesses in production). |
| Variant deletion | The stock row is deleted only when its quantity is 0 under the row lock (`VARIANT_HAS_STOCK` otherwise), so a concurrent adjustment cannot be lost. Movements cascade with the variant. |
| Routes | `POST /api/stock/adjustments`, `GET /api/stock/movements`, `GET /api/stock/variants`, authenticated, `Cache-Control: no-store`. Web pages read through server loaders; the web form and searches call the same API with `credentials: "same-origin"`. |
| Contract | New `shared/contracts/stock.ts`; no existing contract changes, so published mobile builds keep working. Form rules shared by web and mobile in `shared/stock-adjustment.ts`. |
| Limits (initial values, adjustable) | 50 lines per adjustment, note up to 500 characters, 20 movements per page, 20 products per variant search, search text 1–100 characters. Constants of the shared contract. |
| Mobile toast | New `apps/mobile/src/components/ui/toast.tsx` with a provider in the root layout, announced to screen readers. |
| Deferred | Assistant tools for adjustments and reads; filters by date, origin, product or user; export. None carries loss or duplication risk. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| `Warehouse`, `WarehouseStock` (`quantity BigInt`, PK `(warehouseId, variantId)`, RLS) | `apps/core/prisma/schema.prisma` | Exists; stock lives in the main warehouse. |
| Order stock capabilities `lockVariantStock`, `deductStockBulk`, `restoreStockBulk`, `restoreProductStock`, `findVariantStock` | `apps/core/src/features/products/infrastructure/order-stock.ts`, exported from `features/products/index.ts` | Write `WarehouseStock` with raw SQL; no trace. |
| Seller count write `writeStock` | `products/infrastructure/stock-repository.ts`, called only by `application/set-variant-stock.ts` | One bulk `UPDATE`; called from `product-editing.ts` (save), `product-variant-actions.ts` (PATCH variant) and `product-assistant-variant.ts` (`editar_variante`). Memory: this use case was kept single so a history could attach to it. |
| Initial stock on create and structure save | `products/infrastructure/repository.ts` (`insertProduct` line ~207, `applyStructureChange` line ~356) | `warehouseStock.createMany`. |
| Variant deletion | `repository.ts` (`applyStructureChange` line ~317), `variant-repository.ts` (`applyVariantDeletion` line ~92) | `warehouseStock.deleteMany` without a quantity guard. |
| Deduction listener | `orders/application/deduct-due-stock.ts` (`deductDueOrderStock`, `adjustDeductedOrder`, `serveWaitingOrders`) | `serveWaitingOrders` sums lines per variant across orders before `deductStockBulk`. |
| Ship / deliver deduction | `orders/application/fulfill-order.ts` | `deductStockBulk` with the order's lines. |
| Cancellation restore | `products/application/restore-cancelled-order-stock.ts`, wired in `src/composition/event-handlers.ts` | pg-boss job on `order_cancelled` (`{ orderId, companyId }`, strict parser in `orders/infrastructure/event-payloads.ts`); restores per line and publishes `product_stock_increased`. |
| `OrderEdited` | `orders/application/events.ts`, published by `apply-items-edit.ts#settleEditStock` from `edit-order.ts` and `confirm-order-review.ts` | `{ companyId, orderId, returns? }`; no user. |
| `ProductAccess` | `products/application/repository.ts` | `{ companyId }` only; used by 12 application files, all seller writes. |
| App role grants | `apps/core/scripts/provision-role.sql` | Runs after every migrate; grants `SELECT, INSERT, UPDATE, DELETE` on every public table except `_prisma_migrations` and the read-only `Courier`, `DeliveryAgency`; default privileges give full DML at creation. |
| Test reset and fixtures | `products/infrastructure/product-seed.ts` (`warehouseStock.deleteMany({})`, `setTestStock`), `product-search-fixtures.ts` (`warehouseStock.createMany`) | Write `WarehouseStock` directly; run as the app role. |
| `AssistantAccess` | `assistants/application/resolve-assistant-access.ts` | Carries `userId`. |
| Order source | `orders/domain/order-state-machine.ts#orderSource` | Derived from `fromCatalog` and `chatId`. |
| Producer transaction limits | `orders/composition.ts#producerTransaction` | 2000 ms lock, 3000 ms statement, 5000 ms transaction. |
| Web toast, combobox, select, pagination, alert | `apps/core/app/components/ui/` | Exist. |
| Mobile `QuantityStepper` | `apps/mobile/src/components/ui/quantity-stepper.tsx` | `min` defaults to 0; no signed display. |
| Mobile toast | — | Does not exist. |
| Variant search with stock, inactive and hidden | — | Does not exist: `searchSaleCatalog` returns active variants of active products only; `GET /api/products` returns products without variants. |
| User name lookup | `features/users/` | No name-by-id capability. |

## 4. Gaps this design closes

1. No movement is recorded for any stock change (§7, §11).
2. Several modules write `WarehouseStock` directly; nothing enforces one path (§2, §12, §14).
3. Serving waiting orders aggregates units across orders, so one movement per order and variant is impossible today (§5.6).
4. Cancellation and order edit events do not carry the acting user; product writes do not know the user (§5.6, §9).
5. No adjustment use case, table, route or contract (§5.1, §7, §8).
6. No read of movements and no variant search that includes inactive variants and hidden products with stock (§5.2, §5.3).
7. Variant deletion can delete a stock row that a concurrent increase just raised (§11).
8. Mobile has no toast and its stepper cannot show signed values (§10).

## 5. Use cases

### 5.1 `recordStockAdjustment` (new, `products/application/record-stock-adjustment.ts`)

```ts
export type RecordStockAdjustmentInput = Readonly<{
  id: StockAdjustmentId;
  lines: readonly [AdjustmentLine, ...AdjustmentLine[]];   // distinct variants, at most stockAdjustmentLimits.lines
  note: AdjustmentNote | null;
}>;
export type RecordStockAdjustmentError =
  | Readonly<{ code: "ADJUSTMENT_ALREADY_RECORDED"; message: string }>
  | Readonly<{ code: "VARIANT_NOT_FOUND"; variantIds: readonly VariantId[]; message: string }>
  | Readonly<{ code: "INSUFFICIENT_STOCK"; shortLines: readonly Readonly<{ variantId: VariantId; available: number }>[]; message: string }>
  | Readonly<{ code: "INVALID_TOTAL_STOCK"; variantIds: readonly VariantId[]; message: string }>
  | Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
export type RecordStockAdjustmentDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, RecordStockAdjustmentError>>) => Promise<Result<T, RecordStockAdjustmentError>>;
  /** ON CONFLICT DO NOTHING; ok(false) when the id already exists. */
  insertAdjustment: (adjustment: StockAdjustment) => Promise<Result<boolean, RecordStockAdjustmentError>>;
  /** Locks the main-warehouse rows in variantId order (wait mode) and returns each variant's stock and its product's total stock. Absent variant: absent key. */
  lockAdjustedStock: (variantIds: readonly VariantId[]) => Promise<Result<ReadonlyMap<VariantId, AdjustedStock>, RecordStockAdjustmentError>>;
  applyStockMovements: (moves: readonly StockMove[]) => Promise<Result<StockMovesOutcome, RecordStockAdjustmentError>>;
  /** In-transaction publish; only a transaction-ending failure comes back as an error. */
  publishStockIncreased: (event: ProductStockIncreased) => Promise<Result<ServeOutcome | null, RecordStockAdjustmentError>>;
  clock: () => Date;
}>;
export async function recordStockAdjustment(input: RecordStockAdjustmentInput, access: ProductAccess, deps: RecordStockAdjustmentDependencies):
  Promise<Result<RecordedAdjustment, RecordStockAdjustmentError>>;
```

`RecordedAdjustment = { adjustment: StockAdjustment; movements: readonly StockMovement[]; serving: ServeOutcome | null }`.

Flow:
1. Open the company transaction with the producer limits.
2. `insertAdjustment({ id, note, userId: access.userId, createdAt: clock() })`; `false` → `ADJUSTMENT_ALREADY_RECORDED` (rollback, nothing written).
3. `lockAdjustedStock(sorted variantIds)`; any missing variant → `VARIANT_NOT_FOUND` with all missing ids.
4. Domain `planAdjustmentMovements(lines, stock, adjustment)` → `INSUFFICIENT_STOCK` with every short line and its current stock, or `INVALID_TOTAL_STOCK`, or the moves.
5. `applyStockMovements(moves)`; `short` here cannot happen under the lock and is answered `INVALID_STORED_DATA`.
6. If some line increases, publish `product_stock_increased` with those variants and keep the `ServeOutcome`.
7. Return the adjustment, its movements and the serving outcome. Logs after commit (§13).

### 5.2 `listStockMovements` (new, `products/application/list-stock-movements.ts`)

- `input`: `{ variantId: VariantId | null; kind: StockMovementKind | null; page: PositiveInteger }` (presentation parses; the use case applies `stockMovementPageSize`).
- `access`: `ProductAccess`.
- `deps`: `readMovementPage(criteria, companyId) → Result<{ rows: readonly StoredMovementRow[]; total: number; variant: MovementVariant | null }, ListStockMovementsError>` (one read snapshot; rows with product name, option values in option order, variant status, product hidden); `findOrderReferences(orderIds) → Result<ReadonlyMap<OrderId, OrderReference>, …>` (orders capability: `number`, `source`, `sellerId`); `findUserNames(userIds) → Result<ReadonlyMap<UserId, string>, …>` (users capability).
- Output: `{ items: readonly StockMovementView[]; page; pageSize; total; variant }`, where each item resolves `actor: { kind: "user"; userId; name } | { kind: "customer" } | { kind: "none" }` and `order: { id; number } | null` by the rule of §6.
- Errors: `PERSISTENCE_UNAVAILABLE`, `INVALID_STORED_DATA`. A failed order or user lookup fails the whole read (never a row without its user).

### 5.3 `searchStockVariants` (new, `products/application/search-stock-variants.ts`)

- `input`: `{ search: SearchText }` (1–100 characters after trim).
- `access`: `ProductAccess`.
- `deps`: `searchVariantsWithStock(search, limit) → Result<readonly StockSearchProduct[], …>`: products whose name or a variant's SKU matches (existing trigram indexes), any product and variant status, ordered by name, at most 20 products, each with all its variants in saved order, their option values, SKU, status and main-warehouse stock.
- Output: the products. Errors: `PERSISTENCE_UNAVAILABLE`, `INVALID_STORED_DATA`.

### 5.4 `setVariantStock` (modified)

Its `ProductAccess` now carries `userId`, which becomes the movement's user. `writeStock` is replaced by `setStockCounts(counts, actor)` of the movement module, which locks, computes `new − current` per variant, writes the counts and inserts `count_edit` movements for non-zero differences in one statement. Behavior otherwise unchanged (publishes nothing).

### 5.5 Product creation, structure save, variant deletion (modified)

- `createProduct`, `createForAssistant`, `saveProduct` read `userId` from their `ProductAccess`; `insertProduct` and `applyStructureChange` insert stock rows through `insertStockRows(rows, actor)`, which records `initial_stock` for `quantity > 0`.
- `applyStructureChange` and `applyVariantDeletion` delete stock rows through `deleteEmptyStockRows(variantIds)`; a row with stock answers the existing `VARIANT_HAS_STOCK`.

### 5.6 Order stock paths (modified, behavior unchanged)

| Path | Change |
| --- | --- |
| `deductDueOrderStock` (payment, delivery, edit of an undeducted order, recovery) | `deductStockBulk` lines carry `orderId`; movements `sale`. |
| `serveWaitingOrders` | Passes one line per order and variant (no cross-order sum), in candidate order; the guarded statement still applies all or none; the check compares the written count with the number of lines. |
| `adjustDeductedOrder` | Deductions: `order_edit` with the editing user (negative); returns: `order_edit` (positive). Pending units deducted later by restock, recovery or ship are `sale`. |
| `fulfill-order.ts` (ship, deliver, creation with immediate shipment) | Lines carry `orderId`; movements `sale`. |
| `restoreCancelledOrderStock` | Restores all lines in one call with `cancellation` and the payload's `userId`. |
| `cancelOrder` | Publishes `order_cancelled` with `userId: access.userId`. |
| `settleEditStock` | Publishes `order_edited` with `userId` of the edit's access. |

## 6. Domain and typing

```ts
// products/domain/stock-movement.ts
export type StockMovementKind = "sale" | "cancellation" | "order_edit" | "adjustment" | "count_edit" | "initial_stock";
/** Why stock moved; each variant carries exactly the references its kind needs. */
export type StockMovementCause =
  | Readonly<{ kind: "sale"; orderId: OrderId }>
  | Readonly<{ kind: "cancellation" | "order_edit"; orderId: OrderId; userId: UserId }>
  | Readonly<{ kind: "adjustment"; adjustmentId: StockAdjustmentId; userId: UserId }>
  | Readonly<{ kind: "count_edit"; userId: UserId }>
  | Readonly<{ kind: "initial_stock"; userId: UserId | null }>;
/** One signed change of one variant's main-warehouse stock. */
export type StockMove = Readonly<{ variantId: VariantId; quantity: NonZeroInteger; cause: StockMovementCause }>;
export type StockMovement = StockMove & Readonly<{ id: StockMovementId; resultingStock: NonNegativeInteger; createdAt: Date }>;
export type StockMovesOutcome = Readonly<{ kind: "applied"; movements: readonly StockMovement[] }> | Readonly<{ kind: "short"; variantIds: readonly VariantId[] }>;

// products/domain/stock-adjustment.ts
export type StockAdjustmentId = string & { readonly __brand: "StockAdjustmentId" };       // parseStockAdjustmentId: UUID
export type AdjustmentNote = string & { readonly __brand: "AdjustmentNote" };              // parseAdjustmentNote: trimmed, 1–500 chars; empty → null
export type AdjustmentLine = Readonly<{ variantId: VariantId; quantity: NonZeroInteger }>;
export type StockAdjustment = Readonly<{ id: StockAdjustmentId; note: AdjustmentNote | null; userId: UserId; createdAt: Date }>;
export type AdjustedStock = Readonly<{ stock: NonNegativeInteger; productTotal: NonNegativeInteger }>;
export function planAdjustmentMovements(lines, stock: ReadonlyMap<VariantId, AdjustedStock>, adjustment: StockAdjustment): Result<readonly StockMove[], AdjustmentPlanError>;
```

Justifications:
- `StockMovementCause`: a discriminated union replaces nullable `orderId`/`adjustmentId`/`userId` pairs; the same rules are `CHECK` constraints in §7.
- `StockMove`: the only input of the single writer; one type for every path.
- `StockAdjustmentId`, `AdjustmentNote`: values with rules (UUID, length).
- `NonZeroInteger`: an adjustment line and a movement are never 0; parser `parseNonZeroInteger` (safe integer, ≠ 0) in `products/domain/stock-movement.ts`. `NonNegativeInteger` and `PositiveInteger` reuse the orders/products definitions already used by stock code.
- `OrderId` is imported type-only from `@core/src/features/orders`, as `restore-cancelled-order-stock.ts` already does.

Rules (pure, `planAdjustmentMovements`):
- Every line's variant must be in `stock`; otherwise `VARIANT_NOT_FOUND` with every missing id.
- `stock + quantity < 0` → `INSUFFICIENT_STOCK` listing every such line with its current stock.
- The product total plus the sum of the product's lines above `Number.MAX_SAFE_INTEGER` → `INVALID_TOTAL_STOCK`.
- Moves keep the request's line order.

Actor shown (pure, `describeMovementActor` in `list-stock-movements.ts`):
- `sale`: order source `manual` → `{ kind: "user" }` with the order's seller; `catalog`/`whatsapp` → `{ kind: "customer" }`; order not found → `{ kind: "none" }`.
- Any other kind with `userId` → `{ kind: "user" }`; without → `{ kind: "none" }`.

| Layer | Types and authority |
| --- | --- |
| Domain (`products/domain`) | `StockMovementCause`, `StockMove`, `planAdjustmentMovements`, parsers. Authority for adjustment validity. |
| Application | `recordStockAdjustment`, `listStockMovements`, `searchStockVariants`, `setVariantStock`; return domain types with `Date`. |
| Infrastructure | `stock-movements.ts` (single writer), `stock-adjustment-repository.ts`, `stock-movement-read.ts`, `stock-variant-search.ts`; Zod schemas for rows read. |
| Presentation | `stock-api-routes.ts` maps to `shared/contracts/stock.ts`; web pages; mobile screens. |
| Shared | `shared/contracts/stock.ts` (wire schemas, limits), `shared/stock-adjustment.ts` (form rules for both clients: quantity parsing, resulting stock, row issues). |

## 7. Persistence

Migration `add_stock_movements` (one file; Prisma CLI generates it, then the RLS, grants, checks and backfill are added by hand, following `.agents/skills/database-migrations/SKILL.md` and `20261219042721_add_main_warehouse`).

```prisma
model StockAdjustment {
  id        String   @id @db.Uuid
  companyId String   @default(dbgenerated("(NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid")) @db.Uuid
  company   Company  @relation(fields: [companyId], references: [id])
  userId    String
  user      User     @relation(fields: [companyId, userId], references: [companyId, id], onDelete: Restrict, onUpdate: NoAction)
  note      String?  @db.VarChar(500)
  createdAt DateTime
  movements StockMovement[]
  @@unique([companyId, id])
}

model StockMovement {
  id             String   @id @db.Uuid
  position       BigInt   @default(autoincrement())        // GENERATED ALWAYS AS IDENTITY in the SQL
  companyId      String   @default(dbgenerated("(NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid")) @db.Uuid
  company        Company  @relation(fields: [companyId], references: [id])
  warehouseId    String   @db.Uuid
  warehouse      Warehouse @relation(fields: [companyId, warehouseId], references: [companyId, id], onDelete: Restrict)
  variantId      String   @db.Uuid
  variant        ProductVariant @relation(fields: [companyId, variantId], references: [companyId, id], onDelete: Cascade)
  kind           String
  quantity       BigInt
  resultingStock BigInt
  orderId        String?  @db.Uuid                         // no foreign key, see §2
  adjustmentId   String?  @db.Uuid
  adjustment     StockAdjustment? @relation(fields: [companyId, adjustmentId], references: [companyId, id], onDelete: Restrict)
  userId         String?
  user           User?    @relation(fields: [companyId, userId], references: [companyId, id], onDelete: Restrict, onUpdate: NoAction)
  createdAt      DateTime @default(dbgenerated("clock_timestamp()"))
  @@unique([companyId, id])
  @@index([companyId, position(sort: Desc)])
  @@index([companyId, variantId, position(sort: Desc)])
  @@index([companyId, kind, position(sort: Desc)])
  @@index([companyId, adjustmentId])
}
```

Constraints (SQL, named by concept):
- `StockMovement_kind_check`: `kind IN ('sale','cancellation','order_edit','adjustment','count_edit','initial_stock')`.
- `StockMovement_quantity_check`: `quantity <> 0`; `StockMovement_resulting_stock_check`: `"resultingStock" >= 0`.
- `StockMovement_order_check`: `(kind IN ('sale','cancellation','order_edit')) = ("orderId" IS NOT NULL)`.
- `StockMovement_adjustment_check`: `(kind = 'adjustment') = ("adjustmentId" IS NOT NULL)`.
- `StockMovement_user_check`: `kind = 'sale' AND "userId" IS NULL OR kind IN ('adjustment','count_edit','cancellation','order_edit') AND "userId" IS NOT NULL OR kind = 'initial_stock'`.
- `StockAdjustment_note_check`: `note IS NULL OR length(note) BETWEEN 1 AND 500`.

Isolation and grants: both tables `ENABLE` and `FORCE ROW LEVEL SECURITY` with the company policy on `current_setting('app.company_id')`; composite foreign keys include `companyId`. The app role ends with `SELECT, INSERT` on both, no `UPDATE`, no `DELETE` (the variant cascade runs as a referential action with the owner's rights):
- The migration runs `REVOKE ALL ON "StockMovement", "StockAdjustment" FROM core_app` and `GRANT SELECT, INSERT` on both, because `ALTER DEFAULT PRIVILEGES` in `provision-role.sql` grants full DML when the tables are created.
- `apps/core/scripts/provision-role.sql` adds both tables to the exclusion list of the full-DML grant and grants them `SELECT, INSERT` in their own statement, next to the `Courier`/`DeliveryAgency` read-only grant, with a comment: movements and adjustments are immutable. Without this, the next deploy or test run re-grants `UPDATE, DELETE`.
- Test resets delete `StockMovement` and `StockAdjustment` through `systemPrisma` (the migration connection), never as the app role.

Backfill in the same migration, failing closed unless the migration role bypasses RLS (same guard as `add_main_warehouse`): one `INSERT INTO "StockMovement" (id, "companyId", "warehouseId", "variantId", kind, quantity, "resultingStock", "createdAt") SELECT gen_random_uuid(), s."companyId", s."warehouseId", s."variantId", 'initial_stock', s.quantity, s.quantity, now() FROM "WarehouseStock" s JOIN "Warehouse" w ON … AND w."isMain" WHERE s.quantity > 0`, then a check that for every main-warehouse row the sum of movements equals `quantity` (raise otherwise). Tables are new and small; no concurrent index build is needed.

Rows read are validated with strict Zod schemas in `stock-movement-read.ts` (`kind` in the enum, quantities as safe integers, `resultingStock ≥ 0`); invalid rows are `INVALID_STORED_DATA`.

### The single writer (`products/infrastructure/stock-movements.ts`)

| Function | Statement | Used by |
| --- | --- | --- |
| `applyStockMovements(moves)` | One CTE: lines with ordinal → per-variant sums → guard (any missing row or `quantity + sum < 0`) → `UPDATE "WarehouseStock"` of the main warehouse when the guard is empty, `RETURNING` the new quantity → `INSERT "StockMovement"` per line with `resultingStock = new quantity − sum of the variant's later lines`. Returns `applied` with the movements or `short` with the variants, writing nothing. | `deductStockBulk`, `restoreStockBulk`, `restoreProductStock` (now thin adapters in `order-stock.ts`), `recordStockAdjustment` |
| `setStockCounts(counts, actor)` | `UPDATE … FROM (SELECT … ORDER BY "variantId" FOR UPDATE) old` sets the counts, then inserts `count_edit` for `new − old ≠ 0`. Returns the updated row count. | `setVariantStock` |
| `insertStockRows(rows, actor)` | Inserts the main-warehouse rows and `initial_stock` for `quantity > 0`. | `insertProduct`, `applyStructureChange`, test seeds |
| `deleteEmptyStockRows(variantIds)` | `DELETE … WHERE quantity = 0`; returns the count, the caller answers `VARIANT_HAS_STOCK` when it differs. | `applyStructureChange`, `applyVariantDeletion` |

Every function resolves the main warehouse first (`findMainWarehouseId` with its existing stages) and keeps today's failure translation: order capabilities answer `ContainedFailure` / `TransactionEndingError`; product writes rethrow transaction-ending errors and answer `PERSISTENCE_UNAVAILABLE` otherwise.

## 8. Contracts between applications

New file `shared/contracts/stock.ts`. Requests are strict; responses are tolerant (non-strict objects, `kind`, `status` and `actor.kind` as strings) so a later value does not break a shipped build.

```ts
export const stockAdjustmentLimits = { lines: 50, noteLength: 500 } as const;
export const stockMovementPageSize = 20;
export const stockVariantSearchLimits = { products: 20, searchLength: 100 } as const;
export const stockMovementKindSchema = z.enum(["sale", "cancellation", "order_edit", "adjustment", "count_edit", "initial_stock"]);

export const stockAdjustmentRequestSchema = z.strictObject({
  id: z.uuid(),
  lines: z.array(z.strictObject({ variantId: z.uuid(), quantity: z.number().int().safe().refine((q) => q !== 0) }))
    .min(1).max(stockAdjustmentLimits.lines).refine(distinctVariantIds),
  note: z.string().max(stockAdjustmentLimits.noteLength).nullable(),
});
export const stockAdjustmentResponseSchema = z.object({
  id: z.uuid(),
  movements: z.array(z.object({ variantId: z.uuid(), quantity: z.number().int(), resultingStock: z.number().int().nonnegative() })),
});
export const stockApiErrorCodeSchema = z.enum(["INVALID_INPUT", "ADJUSTMENT_ALREADY_RECORDED", "VARIANT_NOT_FOUND", "INSUFFICIENT_STOCK",
  "INVALID_TOTAL_STOCK", "SERVICE_UNAVAILABLE", "INTERNAL_ERROR"]);
export const stockApiErrorSchema = z.object({
  code: z.string().min(1), error: z.string(),
  lines: z.array(z.object({ variantId: z.string(), reason: z.string(), available: z.number().int().nonnegative().optional() }).loose()).optional(),
}).loose();

export const stockMovementListQuerySchema = z.object({
  variantId: z.uuid().optional(), kind: stockMovementKindSchema.optional(), page: z.string().regex(/^\d+$/).transform(Number).optional(),
}).strict();
const movementVariantSchema = z.object({ id: z.uuid(), productId: z.uuid(), productName: z.string(), optionValues: z.array(z.string()),
  status: z.string(), productHidden: z.boolean() });
export const stockMovementListResponseSchema = z.object({
  items: z.array(z.object({
    id: z.uuid(), createdAt: z.iso.datetime(), kind: z.string(), saleOrigin: z.string().nullable(),
    variant: movementVariantSchema, quantity: z.number().int(), resultingStock: z.number().int().nonnegative(), note: z.string().nullable(),
    actor: z.object({ kind: z.string(), name: z.string().optional() }), order: z.object({ id: z.uuid(), number: z.number().int().positive() }).nullable(),
  })),
  page: z.number().int().positive(), pageSize: z.number().int().positive(), total: z.number().int().nonnegative(),
  variant: movementVariantSchema.nullable(),          // the filtered variant, for the filter label; null without filter or when it does not exist
});

export const stockVariantSearchQuerySchema = z.object({ search: z.string().trim().min(1).max(stockVariantSearchLimits.searchLength) }).strict();
export const stockVariantSearchResponseSchema = z.object({
  products: z.array(z.object({ id: z.uuid(), name: z.string(), hidden: z.boolean(), hasOptions: z.boolean(),
    variants: z.array(z.object({ id: z.uuid(), optionValues: z.array(z.string()), sku: z.string().nullable(), stock: z.number().int().nonnegative(), status: z.string() })) })),
});
```

`saleOrigin` is `"catalog" | "whatsapp" | "manual"` on `sale`, `null` otherwise. `actor.kind` is `"user"` (with `name`), `"customer"` or `"none"`.

| Route | Success | Errors |
| --- | --- | --- |
| `POST /api/stock/adjustments` | `201` `stockAdjustmentResponseSchema` | `400 INVALID_INPUT`; `409 ADJUSTMENT_ALREADY_RECORDED`; `422 INSUFFICIENT_STOCK` (`lines[]` with `available`), `422 VARIANT_NOT_FOUND` (`lines[]`), `422 INVALID_TOTAL_STOCK` (`lines[]`); `503 SERVICE_UNAVAILABLE` (lock or statement timeout: not saved); `500 INTERNAL_ERROR` |
| `GET /api/stock/movements` | `200` list | `400 INVALID_INPUT`; `503`; `500` |
| `GET /api/stock/variants` | `200` search | `400 INVALID_INPUT`; `503`; `500` |

Core validates request bodies and queries with these schemas and every response before sending; mobile validates every response with them. The company and user come only from the session. A variant of another company is `VARIANT_NOT_FOUND` (RLS hides it). No existing contract changes.

## 9. Events and cross-feature integration

| Event | Change | Publisher | Listener |
| --- | --- | --- | --- |
| `order_cancelled` (pg-boss, after commit) | Payload `{ orderId, companyId, userId }`; strict parser requires `userId`. | `cancelOrder` | `restoreCancelledOrderStock` (products) records `cancellation` with that user. |
| `order_edited` (in transaction) | Payload `{ companyId, orderId, userId, returns? }`. | `settleEditStock` | `deductDueOrderStock` records `order_edit` / `sale`. |
| `product_stock_increased` (in transaction) | Unchanged payload; one new producer. | `recordStockAdjustment` (plus cancellation and order edit as today) | `serveWaitingOrders` records one `sale` per order and variant. |

Capabilities between features:
- Orders exposes `findOrderReferences(orderIds)` from `orders/composition.ts` (`{ number, source, sellerId }`, read under RLS, absent when deleted).
- Users exposes `findUserNames(userIds)` from `users/composition.ts`.
- `src/composition/stock-movements.ts` assembles `listStockMovements` with both, and `recordStockAdjustment` with the orders `publishStockEvent("product_stock_increased", …)` and the producer transaction limits; products never imports orders at runtime.

| Failure window | What happens | Effect for the user |
| --- | --- | --- |
| Serving fails contained (timeout, budget, locked order) | Savepoint rolls back the serving only; adjustment commits; `stock_adjustment_serving_incomplete` logged | Adjustment saved; the order shows «Descontando stock» until recovery (about a minute) |
| Transaction-ending failure during serving | Whole adjustment rolls back | `503`, nothing saved; **Reintentar** resends the same id |
| `order_cancelled` publish lost | As today: nothing restored, no movement | As today |
| Old `order_cancelled` job without `userId` in the queue at deploy | Strict parser rejects it | None in production (no businesses) |

## 10. Mobile

| Layer | File | Change |
| --- | --- | --- |
| UI | `src/components/ui/toast.tsx` (+ `toast.test.tsx`, stories) | New toast and `ToastProvider`; `showToast({ message, tone })`; announced with `AccessibilityInfo.announceForAccessibility`; mounted in `src/app/_layout.tsx`. |
| UI | `src/components/ui/quantity-stepper.tsx` | Optional `signed` display (`+12` / `−2`) and negative `min`; existing callers unchanged. |
| Domain | `src/features/products/domain/stock-movement.ts` | Screen models with core names (`StockMovement`, `StockMovementKind`), labels of kinds and origins. |
| Application | `src/features/products/application/stock-operations.ts` | `listStockMovements`, `searchStockVariants`, `recordStockAdjustment` returning `saved | already_saved | rejected | not_sent | in_doubt`. |
| Infrastructure | `src/features/products/infrastructure/stock-api.ts` | HTTP adapter over the shared transport, validating with `shared/contracts/stock.ts`; offline before sending → `not_sent`; timeout or connection lost after sending → `in_doubt`; the request carries the same adjustment id on every retry. |
| Presentation | `stock-movements-screen.tsx`, `stock-movement-sheet.tsx`, `stock-filter-sheets.tsx`, `stock-adjustment-screen.tsx`, `stock-variant-search-sheet.tsx`, `use-stock-adjustment.ts`, `stock-translations.ts` in `src/features/products/presentation/` | History with chips, **Cargar más**, pull to refresh, detail sheet; adjustment form with the locked in-doubt state; Spanish texts in translations. |
| Routes | `src/app/products/stock-movements/index.tsx`, `src/app/products/stock-movements/new.tsx` | Full screen in the products stack (no tab bar); params `variantId`, `kind`. |
| Entry points | `catalog-screen.tsx` / `product-top-bar.tsx`, `product-form.tsx`, `variant-row-editor.tsx` | Header icon «Movimientos de stock»; **Ver movimientos** next to the stock field of saved variants. |
| Composition | `src/features/products/composition.ts` | Wires the stock operations. |

| Situation | Decision |
| --- | --- |
| Adjustment id | Generated when the form opens; kept for every retry of that form; a new form gets a new id. |
| Not sent (offline before sending) | Form stays editable; **Reintentar** sends what is on screen with the same id. |
| In doubt | Form locks; **Reintentar** resends the same body and id; `409 ADJUSTMENT_ALREADY_RECORDED` → «Este ajuste ya estaba guardado.» and back to the history. |
| Late response of an earlier attempt | Ignored: each attempt has a sequence number and only the latest updates state. |
| Nothing is stored on the device | No local persistence of the form or the history. |

## 11. Transactions and concurrency

Adjustment:
1. Company transaction (`withTenantIsolation`) with 2000 ms lock timeout, 3000 ms statement timeout, 5000 ms transaction timeout.
2. Insert `StockAdjustment` with `ON CONFLICT (id) DO NOTHING`. A concurrent duplicate waits for the first to commit and then inserts nothing → `409`.
3. Lock the main-warehouse stock rows of the lines in `variantId` order (`FOR UPDATE`, wait), reading their product totals in the same statement.
4. Pure plan; any rejection returns before writing (the transaction rolls back the adjustment row).
5. One guarded statement updates stock and inserts the movements.
6. Publish `product_stock_increased` in the transaction; the listener takes orders `FOR NO KEY UPDATE SKIP LOCKED` and stock rows `SKIP LOCKED`, which it already holds or skips.
7. Commit; after-commit logs.

Lock order stays the same everywhere: order row, then stock rows by `variantId`. The adjustment takes no order row before its stock rows, and the serving listener only skips locked rows, so no cycle appears. Product saves and variant deletions take the product row, then the variant rows, then stock rows by `variantId`; the adjustment takes no product row, so no cycle either.

| Two operations at once | Result |
| --- | --- |
| Adjustment −3 and a paid sale of 2 on stock 4 | Whoever locks first wins; the other sees the new stock: the adjustment is rejected with «Quedan 2», or the sale waits. |
| Adjustment +5 and variant deletion | Deletion's guarded `DELETE … WHERE quantity = 0` fails with `VARIANT_HAS_STOCK` if the adjustment committed first; if the deletion commits first, the adjustment answers `VARIANT_NOT_FOUND`. |
| Count edit and a sale | `setStockCounts` reads the current count under the row lock, so the movement is `new − current at save`. |
| Same adjustment sent twice | The second answers `409`; stock changes once. |

## 12. Code organization

`apps/core/src/features/products/`:
- `domain/stock-movement.ts` (cause union, `NonZeroInteger`), `domain/stock-adjustment.ts` (`planAdjustmentMovements`, parsers).
- `application/record-stock-adjustment.ts`, `list-stock-movements.ts`, `search-stock-variants.ts`; modified `set-variant-stock.ts`, `restore-cancelled-order-stock.ts`, `repository.ts` (`ProductAccess` gains `userId`), `create.ts`, `save-product.ts`, `update-variant.ts`, `create-for-assistant.ts`, `edit-variant-for-assistant.ts`.
- `infrastructure/stock-movements.ts` (single writer), `stock-adjustment-repository.ts`, `stock-movement-read.ts`, `stock-variant-search.ts`; modified `order-stock.ts`, `stock-repository.ts` (removed: its function moves into the writer), `repository.ts`, `variant-repository.ts`, `product-seed.ts` (stock through the writer; reset of the two new tables through `systemPrisma`), `product-search-fixtures.ts` (stock through the writer).
- `presentation/stock-api-routes.ts`, `stock-texts.ts` (web texts), web components `stock-movements-table.tsx`, `stock-adjustment-form.tsx`, `stock-adjustment-model.ts`, `stock-variant-combobox.tsx`, `stock-client.ts`.
- `product-editing.ts`, `product-variant-actions.ts`, `product-assistant-*.ts`: pass the user.

`apps/core/src/features/orders/`: `domain/stock-deduction.ts` (`StockLine` gains `orderId`), `application/events.ts`, `cancel-order.ts`, `apply-items-edit.ts`, `deduct-due-stock.ts`, `fulfill-order.ts`, `update-order-shipping.ts` (reuses the fulfillment `deductStockBulk` type), `infrastructure/event-payloads.ts`, `infrastructure/order-references.ts` (new), `composition.ts`.

`apps/core/src/features/users/`: `infrastructure/user-repository.ts` (`findUserNames`), `composition.ts`.

`apps/core/src/composition/`: `stock-movements.ts` (new), `event-handlers.ts`, `assistant-*-capabilities.ts` (user to product writes).

`apps/core/app/`: `routes/stock-movements.tsx`, `routes/stock-adjustment-new.tsx`, `routes.ts` (public and localized entries before `products/:productId`), `routes/product-list.tsx`, `locales.ts`; `src/features/products/presentation/price-stock-card.tsx` and `variant-panel.tsx` (**Ver movimientos**). `src/app.ts` mounts `/api/stock` with `no-store`.

`shared/`: `contracts/stock.ts`, `stock-adjustment.ts` (+ `.test.mjs`).

`apps/core/scripts/provision-role.sql`: insert-only grants for `StockMovement` and `StockAdjustment` (§7).

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `stock_adjustment_recorded` | info | composition, after commit | `["companyId","userId","adjustmentId","lineCount","increasedLines","decreasedLines","servedOrders","serveCandidates","serveBudgetExhausted","durationMs"]` |
| `stock_adjustment_rejected` | info | route | `["companyId","userId","adjustmentId","errorCode","lineCount","rejectedLineCount"]` |
| `stock_adjustment_failed` | error | composition | `["companyId","userId","adjustmentId","stage","errorCode","durationMs"]` (`stage`: `insert_adjustment`, `lock_stock`, `apply_movements`, `serve_waiting`, `commit`) |
| `stock_adjustment_serving_incomplete` | warn | composition, after commit | `["companyId","adjustmentId","stage","errorCode","candidates","budgetExhausted"]` |
| `stock_movement_write_failed` | error | `stock-movements.ts` | `["companyId","kind","stage","errorCode","lineCount","durationMs"]` (replaces `product_stock_write_failed`) |
| `stock_movements_read_failed` | error | `stock-movement-read.ts` / composition | `["companyId","stage","errorCode"]` (`stage`: `movements`, `orders`, `users`) |
| `stock_variant_search_failed` | error | `stock-variant-search.ts` | `["companyId","errorCode"]` |
| `main_warehouse_missing` | error | existing | unchanged stages |

Never logged: the note, search text, product or user names, SKUs, stock counts or quantities per variant.

## 14. Tests

### Unit (core)

`products/domain/stock-adjustment.test.ts`
- `test("plans one move per line in request order with the adjustment as cause")`
- `test("rejects every line whose subtraction would leave the variant below zero, with its current stock")`
- `test("rejects a line whose variant was not locked as not found")`
- `test("rejects an addition that takes the product total above the safe integer range")`
- `test("parses a note of 500 characters and refuses 501")`

`products/application/record-stock-adjustment.test.ts`
- `test("records an adjustment, applies its moves and publishes the increased variants")`
- `test("publishes nothing when every line subtracts")`
- `test("answers already recorded when the adjustment id exists and writes nothing")`
- `test("writes nothing when a line is short")`
- `test("keeps the adjustment when serving waiting orders fails contained")`
- `test("a transaction-ending failure while serving returns the failure and nothing is kept")`

`products/application/list-stock-movements.test.ts`
- `test("shows the order seller on a sale of a manual order and the customer on catalog and WhatsApp sales")`
- `test("shows the acting user on cancellations, order edits, adjustments and count edits")`
- `test("shows no user on the deployment initial stock")`
- `test("shows a sale of a deleted order without an order link")`
- `test("fails the page when the user names cannot be read")`

`products/application/set-variant-stock.test.ts`
- `test("passes the counts with the acting user to the stock writer")`

`orders/application/deduct-due-stock.test.ts`
- `test("serving two waiting orders of the same variant deducts one line per order")`
- `test("an edit of a deducted order moves stock as order edit with the editing user")`

`products/infrastructure/stock-writes.test.ts`
- `test("no source outside the stock movement module writes WarehouseStock or StockMovement")`

`shared/stock-adjustment.test.mjs`
- `test("a typed «-2» on stock 3 gives resulting stock 1")`
- `test("an empty or zero quantity, a decimal and a subtraction above the shown stock are row issues")`

### Core integration

`products/infrastructure/stock-movements.integration.test.ts`
- `test("applying moves writes the stock and one movement per line with its resulting stock")`
- `test("two lines of the same variant get consecutive resulting stocks")`
- `test("a short line writes neither stock nor movements")`
- `test("a count edit records the difference against the stock at save time and nothing when equal")`
- `test("inserting stock rows records initial stock only above zero")`
- `test("deleting a stock row with units is refused")`
- `test("another company's variant is neither moved nor listed")`
- `test("the app role cannot update or delete a movement or an adjustment after provision-role.sql has run")`
- `test("the app role can still insert movements and adjustments after provision-role.sql has run")`

`products/infrastructure/stock-movement-migration.integration.test.ts`
- `test("the migration gives every main-warehouse row with stock one initial stock movement without user")`
- `test("the migration fails closed when the role does not bypass row level security")`

`products/presentation/stock-api-routes.integration.test.ts`
- `test("an adjustment of +12 and +6 answers 201 and the history lists both on top with the note and the user")`
- `test("an adjustment of −5 on stock 3 and +2 answers 422 with the short line and changes nothing")`
- `test("resending the same adjustment id answers 409 and stock changes once")`
- `test("two concurrent sends of the same adjustment change stock once")`
- `test("a transaction-ending failure while serving answers 503 and saves neither the adjustment nor its stock")`
- `test("an adjustment of +5 deducts the waiting order in the same transaction and leaves stock 3 with the adjustment row")` (T3)
- `test("the sale of an order served by an adjustment is listed above the adjustment")` (T4, added once T2 and T3 are both on the integration branch)
- `test("a variant of another company answers 422 variant not found")`
- `test("filtering by sale lists catalog, WhatsApp and manual sales and nothing else")` (sale movements seeded with the T1 writer)
- `test("the history pages 20 movements newest first with the total")`
- `test("the variant search includes inactive variants and hidden products with their stock")`

`orders/stock-deduction.integration.test.ts` (extended)
- `test("paid catalog, WhatsApp and manual orders record one sale per variant with the order's units")`
- `test("cancelling a deducted order records cancellations with the cancelling user")`
- `test("editing a deducted order from 3 to 1 records an order edit of +2")`
- `test("units an edit left pending and deducted later by recovery are sales")`
- `test("shipping an undeducted order records its sale")`
- `test("after sales, cancellations, edits, count edits and adjustment movements every variant's movements sum to its stock")` (adjustment movements written through the writer with a seeded adjustment row)

`products/infrastructure/create-product.integration.test.ts` (extended)
- `test("creating a product with stocks 5 and 0 records one initial stock movement")`

`composition/assistant-edit-variant-capabilities.integration.test.ts` (extended)
- `test("an assistant stock edit records a count edit with the connecting user")`

### Mobile (Jest + RNTL)

- `test("the toast announces its message to screen readers")` (`components/ui/toast.test.tsx`)
- `test("a lost response locks the adjustment form with the in-doubt notice and Reintentar")`
- `test("Reintentar after in doubt resends the same id and shows «Este ajuste ya estaba guardado.» on 409")`
- `test("a rejected adjustment marks the short row with «Quedan 3» and keeps every value")`
- `test("offline before sending keeps the form editable")`
- `test("a late response of an earlier attempt does not change the screen")`
- `test("Cancelar with rows added asks «¿Descartar ajuste?» and Seguir editando keeps rows and quantities")`
- `test("Cancelar while in doubt asks with the «Puede que ya se haya guardado» message")`
- `test("a new form after discarding gets a new adjustment id")`
- `test("tapping a WhatsApp sale opens the sheet with «Cliente» and Ver pedido")`
- `test("a failed next page keeps the loaded rows and shows Reintentar at the foot")`
- `test("Ver movimientos opens the history filtered by the variant and Nuevo ajuste adds it")`
- `test("the stock api rejects a response that does not match the contract")`

### Web (Vitest + RTL)

- `test("the adjustment form shows «8 → 20» when typing 12 on stock 8")`
- `test("Guardar ajuste stays disabled until a row is added")`
- `test("the variant combobox marks variants already in the adjustment")`
- `test("leaving with rows asks «¿Descartar ajuste?»")`
- `test("a lost response locks the form with the alert and Reintentar, which stays after the toast closes")`
- `test("Reintentar after in doubt resends the same id and body")`
- `test("a 409 on Reintentar shows «Este ajuste ya estaba guardado.» and opens the history without filters")`
- `test("a late response of an earlier attempt does not change the form")`
- `test("offline before sending keeps the form editable and resends what is on screen")`
- `test("the history keeps filters in the address and Quitar filtros clears them")`

### Web E2E (happy path)

`tests/e2e/stock-adjustments.spec.ts`
- `test("a seller adds units to two variants and sees them on top of Movimientos de stock")`

### Pending manual checks

- Android emulator: record an adjustment, see the toast over the history, open a sale sheet and an order, go back with filters and scroll kept; TalkBack reads the toast and the row reason.
- Web and mobile: cut the connection after sending (devtools offline after request) and confirm the locked in-doubt state and the 409 path.
- A build of the published mobile app against the new server keeps listing, creating and editing products and orders.

## 15. Limits and checks during implementation

- Verify whether `INSERT` into a table with a `GENERATED ALWAYS AS IDENTITY` column needs `USAGE` on its sequence for `core_app`; if it does, `provision-role.sql` grants it for that sequence only.
- Verify that the `ON DELETE CASCADE` from `ProductVariant` to `StockMovement` runs under forced RLS and the app role without `DELETE` on `StockMovement` (referential actions run as the table owner); if not, grant `DELETE` on `StockMovement` only, in both the migration and `provision-role.sql`, and keep the static test as the guard.
- Verify that `GENERATED ALWAYS AS IDENTITY` on `position` survives `prisma migrate diff` (Prisma models it as `autoincrement()`); adjust by hand in the migration if Prisma emits `SERIAL`.
- Measure the serving statement with one line per order (100 candidates) against the 500 ms budget; it adds rows to the `VALUES` list, not statements.
- `order_cancelled` jobs queued before the deploy fail their strict parse; with no businesses in production this is accepted.
- The deployment load uses the migration's `now()`; a variant whose stock changes between migration and first request is already covered because every later write records its movement.
- Left out: assistant tools for adjustments and reads, filters by date/origin/product/user, export, reconstructing history before deployment, warehouse selection. None loses data.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1: T1
Wave 2: T2, T3, T5   (in parallel, after T1)
Wave 3: T4           (after T2 and T3)
```

5 tasks, and why not fewer:
- T1 plus the rewiring of every existing writer was estimated at about 2,100 lines (migration and backfill, the writer and its integration suite, the contract and form rules, the user plumbing, the rewiring of orders and products and their extended suites), above the 1,500-line limit. So it is split by flow:
  - T1 is the foundation: schema, writer, user plumbing and the contract.
  - T2 makes the existing paths record movements.
- T1 frees three parallel tasks:
  - T2, the existing writes.
  - T3, the core API, which only needs the tables, the writer and `ProductAccess.userId`.
  - T5, mobile, which only needs the contract and runs on a fake transport.
- T2 and T3 both touch `products/application` and `products/infrastructure`, but each is about 1,000 lines and they gain from running in parallel.
- T3 depends on T2 only in behavior: a sale written by serving waiting orders records its movement once T2 lands. T3 checks what it owns, and T4, which starts after both, checks the sale listed above the adjustment.
- T3 plus the web pages would exceed 1,500 lines, and the web pages cannot start before T3's use cases exist.
- Mobile is a different application.

Shared files touched by more than one task:
- `orders/composition.ts` (T2 rewiring, T3 one export).
- `products/infrastructure/stock-writes.test.ts` (T1 creates it, T2 empties its allowlist).
- `shared/contracts/stock.ts` (T1 creates it; any later change is reported to the coordinator).

### T1. Movement foundation: schema, single writer, user on product access and contract

**Scope:**
- Migration `add_stock_movements`: tables, checks, RLS, revoke and insert-only grants, backfill with sum check.
- `provision-role.sql` insert-only exception.
- `products/domain/stock-movement.ts`.
- `stock-movements.ts` with `applyStockMovements`, `setStockCounts`, `insertStockRows` and `deleteEmptyStockRows`, and its integration suite.
- `ProductAccess` becomes `{ companyId, userId }`, and every place that builds it passes the session or assistant user: product API routes, web product actions, `product-editing.ts`, `product-variant-actions.ts`, `product-assistant-*.ts`, `src/composition/assistant-*-capabilities.ts`.
- The static writer test, with an allowlist that names today's legacy writers (`order-stock.ts`, `stock-repository.ts`, `repository.ts`, `variant-repository.ts`, `product-search-fixtures.ts`, `product-seed.ts`).
- `shared/contracts/stock.ts` and `shared/stock-adjustment.ts`.

**Out of scope:**
- Rewiring the existing writers to the writer (T2).
- The adjustment use case, reads, routes and screens.

**Acceptance criteria:**
1. After `migrate` and `provision-role.sql`, the app role can insert into `StockMovement` and `StockAdjustment` and cannot update or delete either.
2. After the migration, a variant at 7 has one `initial_stock` +7 · 7 without user, and one at 0 has none. The migration fails closed without RLS bypass.
3. `applyStockMovements` with −2 and −1 on the same variant at 5 writes resulting stocks 3 and 2. A line short by one writes nothing.
4. `setStockCounts` from 10 to 12 records `count_edit` +2 · 12, and 12 to 12 records nothing.
5. `insertStockRows` with 5 and 0 records one `initial_stock` +5 · 5.
6. `deleteEmptyStockRows` on a row with 5 deletes nothing.
7. Product routes and the assistant still answer as before, with `userId` reaching `ProductAccess`.
8. The static test fails when a source outside the writer and the allowlist writes `WarehouseStock` or `StockMovement`.

**Tests:** from §14:
- Unit: `stock-writes`, `shared/stock-adjustment`.
- Integration: `stock-movements` (all titles, including the two `provision-role.sql` titles), `stock-movement-migration`.

**Files:**
- Modifies `apps/core/prisma/schema.prisma` and `apps/core/scripts/provision-role.sql`.
- Modifies `products/application/repository.ts` and the callers that build `ProductAccess`: `products/{product-editing,product-variant-actions,product-assistant-create,product-assistant-edit,product-assistant-variant}.ts`, `products/presentation/{api-routes,variant-api-routes}.ts`, the web product route actions, and `src/composition/assistant-*-capabilities.ts`.
- Creates `prisma/migrations/<timestamp>_add_stock_movements/migration.sql`, `products/domain/stock-movement.ts`, `products/infrastructure/stock-movements.ts` (+ integration test), `products/infrastructure/stock-movement-migration.integration.test.ts`, `products/infrastructure/stock-writes.test.ts`, `shared/contracts/stock.ts` and `shared/stock-adjustment.ts` (+ test).
- Patterns to follow: `products/infrastructure/order-stock.ts#deductStockBulk`, migration `20261219060000_move_stock_to_main_warehouse`, and the `Courier` grant in `provision-role.sql`.

**Implementation notes:**
- `applyStockMovements` and `deleteEmptyStockRows` take their row locks in `variantId` order inside the statement when the caller has not locked them already (cancellation restore, structure save): a `SELECT … ORDER BY "variantId" FOR UPDATE` step before the `UPDATE` or `DELETE`. A bare `UPDATE … FROM (VALUES …)` locks in join order and can deadlock (40P01) against an adjustment or a sale that locks the same variants in `variantId` order.
- `insertStockRows` inserts the stock rows and their `initial_stock` movements in one statement for the whole product, not per variant. Movement `id` comes from `gen_random_uuid()` in SQL, and the statement `RETURNING`s only what the caller maps, with no re-read.
- Push after each stable point: the migration with grants, the writer with its suite, the access plumbing.
- A suite that needs empty `StockMovement` or `StockAdjustment` tables deletes them through `systemPrisma` in its own setup. The shared reset in `product-seed.ts` is T2's.

**Review:** own. It touches stock, locks, a migration that loads data, RLS and role grants, and the new web–mobile contract.

**Depends on:** nothing.

### T2. Every existing stock change records a movement

**Scope:**
- Rewire every existing stock write through the T1 writer:
  - `order-stock.ts` capabilities delegate to it.
  - `orderId` on deduction lines (`StockLine`).
  - One line per order in `serveWaitingOrders`.
  - `order_edit` with the editing user in `adjustDeductedOrder`.
  - `sale` in `fulfill-order.ts`.
  - `cancellation` with the payload user in `restoreCancelledOrderStock`, in one call.
  - `userId` on `order_cancelled` (strict parser) and `order_edited`.
  - `setVariantStock` through `setStockCounts`.
  - Creation and structure save through `insertStockRows`.
  - Variant deletion through `deleteEmptyStockRows`.
- Test seeds and fixtures through the writer; the reset of the new tables through `systemPrisma`.
- Empty the static test allowlist.

**Out of scope:**
- The adjustment use case, reads, routes and screens.
- Any change to deduction rules.

**Acceptance criteria:**
1. A catalog order of 2 «M / Azul», a WhatsApp order of 1 and a manual order of 3 are paid: three `sale` movements −2, −1, −3 with their `orderId`. Cancelling each records `cancellation` +2, +1, +3 with the cancelling user.
2. A deducted order with 3 «M / Azul» edited to 1 records `order_edit` +2 with the editing user.
3. Two waiting orders of 2 and 1 «M / Azul» served by one restock record two `sale` movements.
4. Saving 12 in the stock field of a variant at 10 records `count_edit` +2 · 12. A waiting order is still served by recovery.
5. Creating a product with 5 and 0 records one `initial_stock` +5 · 5. An assistant stock edit records `count_edit` with the connecting user.
6. Deleting a variant whose stock became 5 concurrently answers `VARIANT_HAS_STOCK`. The deletion conditions are otherwise unchanged.
7. For every variant, movements sum to stock after a mixed integration scenario.
8. The static test passes with an empty allowlist.

**Tests:** from §14:
- Unit: `deduct-due-stock`, `set-variant-stock`.
- Integration: extended `stock-deduction`, `create-product` and `assistant-edit-variant-capabilities`.

**Files:**
- Modifies, in `products/infrastructure/`: `order-stock.ts`, `stock-repository.ts` (removed), `repository.ts`, `variant-repository.ts`, `product-seed.ts`, `product-search-fixtures.ts` and `stock-writes.test.ts`.
- Modifies, in `products/application/`: `set-variant-stock.ts`, `restore-cancelled-order-stock.ts`, `create.ts`, `save-product.ts`, `update-variant.ts`, `create-for-assistant.ts` and `edit-variant-for-assistant.ts`.
- Modifies `orders/domain/stock-deduction.ts`.
- Modifies, in `orders/application/`: `events.ts`, `cancel-order.ts`, `apply-items-edit.ts`, `deduct-due-stock.ts`, `fulfill-order.ts` and `update-order-shipping.ts`.
- Modifies `orders/infrastructure/event-payloads.ts`, `orders/composition.ts` and `src/composition/event-handlers.ts`.
- Pattern to follow: `orders/application/deduct-due-stock.ts#serveWaitingOrders`.

**Implementation notes:**
- The cancellation restore writes all its lines in one `applyStockMovements` call. This replaces today's one `restoreProductStock` statement per line.

**Review:** own. It touches stock deduction and restoration, the serving transaction, and event payloads.

**Depends on:** T1.

### T3. Record adjustments and read the history (core API)

**Scope:**
- `planAdjustmentMovements`.
- The use cases `recordStockAdjustment`, `listStockMovements` and `searchStockVariants`, and their repositories.
- `findOrderReferences` (orders) and `findUserNames` (users).
- `src/composition/stock-movements.ts`.
- `stock-api-routes.ts`, mounted at `/api/stock`.
- The logs of §13.

**Out of scope:**
- Web pages and mobile screens.
- Rewiring existing writers (T2).
- Silent changes to `shared/contracts/stock.ts`: any change is reported to the coordinator, because T5 builds against it in parallel.

**Acceptance criteria:**
1. «M / Azul» 8 and «L / Azul» 3: `POST` +12 and +6 with a note answers `201`. Stock is 20 and 9, and `GET /api/stock/movements` shows two `adjustment` rows on top with the note and the user's name.
2. «M / Azul» 3 and «L / Azul» 9: −5 and +2 answers `422 INSUFFICIENT_STOCK` with `available: 3` for «M / Azul». Neither stock changes.
3. Order #1010 waits for 2 «M / Azul» at stock 0: +5 answers `201`, the order is no longer waiting, stock is 3, and the history shows `adjustment +5 · 5`. The `sale` row of #1010 is not asserted here: on T3's branch the serving still deducts through the legacy path, which T2 rewires in parallel. Its position above the adjustment is checked by T4.
4. The same body sent twice answers `201` and then `409 ADJUSTMENT_ALREADY_RECORDED`. Stock changes once, also when both sends are concurrent.
5. A transaction-ending failure while serving answers `503` and saves nothing.
6. `kind=sale` lists catalog, WhatsApp and manual sales with `actor` «Cliente», «Cliente» and the seller. The sale movements are seeded with T1's `applyStockMovements` (`sale` cause with the orders' ids), not through payment or shipping flows, which record no movement until T2 lands.
7. A user of another company gets `422 VARIANT_NOT_FOUND` and an empty history for that variant.
8. The search for «polo» returns inactive variants and hidden products with their stock.

**Tests:** from §14:
- Unit: `stock-adjustment`, `record-stock-adjustment`, `list-stock-movements`.
- Integration: `stock-api-routes`, every title marked T3 or unmarked.
- Test data: sale, cancellation and order-edit movements for the read tests are written with T1's writer. A suite that needs empty `StockMovement` or `StockAdjustment` tables deletes them through `systemPrisma` in its own setup, without waiting for T2's reset.

**Files:**
- Creates `products/domain/stock-adjustment.ts`.
- Creates `products/application/{record-stock-adjustment,list-stock-movements,search-stock-variants}.ts` (+ tests).
- Creates `products/infrastructure/{stock-adjustment-repository,stock-movement-read,stock-variant-search}.ts`.
- Creates `products/presentation/stock-api-routes.ts` (+ integration test).
- Creates `orders/infrastructure/order-references.ts` and `src/composition/stock-movements.ts`.
- Modifies `orders/composition.ts` (one export, added at the end of the file so the merge with T2 stays trivial), `users/infrastructure/user-repository.ts`, `users/composition.ts` and `src/app.ts`.
- Patterns to follow: `products/application/restore-cancelled-order-stock.ts` (in-transaction publish) and `products/presentation/variant-api-routes.ts`.

**Implementation notes:**
- `readMovementPage` runs a fixed number of queries whatever the page size:
  - One statement for the page (`ORDER BY position DESC LIMIT 20 OFFSET …`), joined to `ProductVariant` and `Product`.
  - One `loadAttributesOfVariants` call for the page's distinct variants.
  - The `count(*)` in the same read snapshot.

  The indexes `(companyId, variantId, position)` and `(companyId, kind, position)` serve the filters. The variant index also serves both filters together.
- The composition calls `findOrderReferences` once with the page's distinct `orderId`s. It then calls `findUserNames` once with the distinct movement users plus the sellers of manual orders. Neither is ever called per row.
- `searchVariantsWithStock` matches product ids by name and by variant SKU as two subqueries joined with `UNION`, because an `OR` across `Product` and `ProductVariant` cannot use both trigram indexes. It then applies `ORDER BY name LIMIT 20`. The variants, main-warehouse stock and option values of those products load in batched queries, not per product. It escapes `\`, `%` and `_` as `searchSaleCatalog` does.
- `lockAdjustedStock` computes the product totals in the same statement as the lock, with a join on `ProductVariant.productId` over main-warehouse rows, not one query per product.

**Review:** own. It touches stock writes with locks and idempotency, company isolation of a new read, and the contract mobile consumes.

**Depends on:** T1.

### T4. Web: «Movimientos de stock» and «Nuevo ajuste»

**Scope:**
- Routes `products/stock-movements` and `products/stock-movements/new`, public and localized.
- The history table: filters in the address, numbered pagination and states.
- The adjustment form:
  - Variant combobox, grouped rows, signed quantities and note.
  - Validation, toasts and the discard confirmation.
  - The client half of idempotency: an adjustment id made when the form opens and kept on every retry; the locked in-doubt state; late responses of earlier attempts ignored.
- Entry points in the product list header, the «Precio y stock» card and the variant panel.
- Spanish and Portuguese texts in `locales.ts`.
- E2E.

**Out of scope:** API or use case changes. If one is needed, it is reported to the coordinator.

**Acceptance criteria:**
1. Typing 12 and 6 on «M / Azul» 8 and «L / Azul» 3 shows «8 → 20» and «3 → 9». Saving shows «Ajuste guardado: 2 variantes actualizadas.» and the history without filters, with both rows on top.
2. A rejected −5 on stock 3 marks the row «Quedan 3», keeps every value and shows the toast naming the variant.
3. With the response lost, the form locks with the alert and **Reintentar**. Retrying sends the same id and body, and a 409 shows «Este ajuste ya estaba guardado.».
4. A response of an earlier attempt that arrives late does not change the form.
5. **Ver movimientos** of «M / Azul» opens the history filtered by it. **Nuevo ajuste** from there opens the form with «M / Azul» added.
6. Reloading `?kind=sale` keeps the «Ventas» filter. **Quitar filtros** clears it.
7. With T2 and T3 merged, order #1010 waits for 2 «M / Azul» at stock 0, and an adjustment of +5 lists `sale −2 · 3 · #1010` above `adjustment +5 · 5`.

**Tests:** from §14: web unit and E2E, plus the integration title marked T4 in `stock-api-routes.integration.test.ts`.

**Files:**
- Creates `apps/core/app/routes/stock-movements.tsx` and `apps/core/app/routes/stock-adjustment-new.tsx`.
- Creates `products/presentation/{stock-movements-table,stock-adjustment-form,stock-adjustment-model,stock-variant-combobox,stock-client,stock-texts}.ts(x)` (+ tests).
- Creates `apps/core/tests/e2e/stock-adjustments.spec.ts`.
- Modifies `products/presentation/stock-api-routes.integration.test.ts` (the title marked T4), `apps/core/app/routes.ts`, `apps/core/app/routes/product-list.tsx`, `apps/core/app/locales.ts` and `products/presentation/{price-stock-card,variant-panel}.tsx`.
- Patterns to follow: `apps/core/app/routes/product-categories.tsx` and `product-list.tsx`; `orders/presentation/cancellation-client.ts` for a same-origin API call with a timeout.

**Implementation notes:**
- The variant combobox, in the form and in the history filter, debounces the search (about 300 ms, starting at 1 character) and shows only the response to the latest text.
- The filter label of the history comes from the list response's `variant`, with no extra request.

**Review:** own. It implements the client half of adjustment idempotency. A new id on retry or re-render, or a late response that updates the screen, adjusts stock twice or misreports it, and the server cannot detect either.

**Depends on:** T3 for its use cases and routes; T2 for the sale movements that criterion 7 checks.

### T5. Mobile: history, adjustment and toast

**Scope:**
- `components/ui/toast.tsx` with its provider.
- A signed `QuantityStepper`.
- The stock API adapter, operations, screens, sheets and routes of §10, including the client half of idempotency: the same id across retries, the in-doubt lock, and late responses ignored.
- Entry points in the Productos tab header, the product form and the variant inline editor.
- Translations.

**Out of scope:**
- Core changes.
- Offline queueing.

**Acceptance criteria:**
1. Tapping **−** twice on «M / Azul» 20 reads «−2» and «20 → 18». Saving opens the history with the toast «Ajuste guardado: 1 variante actualizada.».
2. A rejected adjustment shows the toast and the row reason, both announced to the screen reader.
3. A lost response locks the form with the notice and **Reintentar**, still present after the toast closes. Retrying resends the same id, and a late response of the first attempt changes nothing.
4. **Cancelar** with two rows asks «¿Descartar ajuste?», and **Seguir editando** keeps rows and quantities.
5. Tapping a «Venta · WhatsApp» row opens the sheet with «Cliente» and **Ver pedido #1001**. Going back keeps filters and scroll.
6. A failed next page keeps the loaded rows and shows «No pudimos cargar más movimientos.» with **Reintentar**.

**Tests:** from §14: mobile. They run on a fake transport validated by the shared schemas, so no server is needed.

**Files:**
- Creates `apps/mobile/src/components/ui/toast.tsx` (+ test, stories).
- Creates `apps/mobile/src/features/products/{domain/stock-movement,application/stock-operations,infrastructure/stock-api}.ts` (+ tests).
- Creates `apps/mobile/src/features/products/presentation/{stock-movements-screen,stock-movement-sheet,stock-filter-sheets,stock-adjustment-screen,stock-variant-search-sheet,use-stock-adjustment,stock-translations}.ts(x)` (+ tests).
- Creates `apps/mobile/src/app/products/stock-movements/{index,new}.tsx`.
- Modifies `apps/mobile/src/app/_layout.tsx` and `apps/mobile/src/components/ui/quantity-stepper.tsx`.
- Modifies, in `apps/mobile/src/features/products/`: `composition.ts`, and in `presentation/`: `catalog-screen.tsx`, `product-top-bar.tsx`, `product-form.tsx`, `variant-row-editor.tsx` and `translations.ts`.
- Patterns to follow: `apps/mobile/src/features/products/presentation/category-picker-sheet.tsx` and `infrastructure/product-api.ts`.

**Implementation notes:**
- **Cargar más** pages by number over a list that grows at the top. Appended items are deduplicated by `id`, so a movement recorded between two pages is not shown twice and `FlatList` keys stay unique. Pull to refresh replaces the list with page 1.
- The variant search sheet debounces (about 300 ms) and shows only the response to the latest text.
- The history is one request per page. The filter chip label comes from the response's `variant`.

**Review:** own. It implements the client half of adjustment idempotency (same reason as T4).

**Depends on:** T1 (the contract and the shared form rules). The emulator checks run after T3 is merged, in the final verification.

### Final verification

- The manual checks of §14 on the Android emulator and web.
- `scripts/ci.sh` on the integration branch.
- On merge, promote this draft and the product draft into `docs/products.md` (stock movements, adjustments, single writer, observability replacing `product_stock_write_failed`), `docs/orders.md` (movements recorded by deductions, `userId` in `order_cancelled` and `order_edited`, adjustment as a restock producer) and `docs/assistants.md` (stock can now be adjusted by hand), and delete both drafts.

## 17. Deferred items

None with real risk of loss, duplication or blocking. Deferred improvements are listed in §15: assistant tools for adjustments and reads, filters by date, origin, product or user, export, reconstructing history before deployment, and warehouse selection.

## Questions decided by the review gate

Architecture and performance review gate, rounds 1 to 3, 19/12/2026. The coordinator answered questions 1 and 2. The writer decided question 3 to resolve the round 2 blocker, and the reviewer approved it in round 3. The founder confirms them in the final pull request.

1. **Can mobile (T5) run in parallel with the core API (T3)?**
   - Answer: yes.
   - Decided by: the coordinator.
   - Reason:
     - T1 creates `shared/contracts/stock.ts` and `shared/stock-adjustment.ts`, which is all mobile compiles against.
     - The mobile tests run on Jest with the stock API adapter over a fake transport, validated by the shared schemas.
     - The emulator checks belong to the final verification.
     - T3 reports any contract change to the coordinator instead of editing the file silently.
   - Discarded: making T5 wait for T3, which adds a wave for no gain.
2. **Does the guarded deletion change the deletion rules?**
   - Answer: no.
   - Decided by: the coordinator.
   - Reason:
     - `products/domain/variant-rules.ts` and `product-structure.ts` already reject a variant with stock above 0 with `VARIANT_HAS_STOCK`.
     - `DELETE … WHERE quantity = 0` only closes the race between that unlocked check and the delete, with the same code.
   - Discarded: locking the product row in the adjustment, which adds a lock to every adjustment.
3. **Which task checks that the sale of an order served by an adjustment is listed above the adjustment?**
   - Answer: T4, which starts after T2 and T3. T3 checks only what it owns: `201`, the order no longer waiting, the resulting stock and the adjustment row.
   - Decided by: the writer, approved by the reviewer in round 3.
   - Reason: the sale movement comes from T2's rewiring of the serving path, which runs in parallel with T3.
   - Discarded:
     - The second of T2 and T3 to merge adds it. Nobody knows in advance who writes it.
     - The final verification. It is manual, and this check can be automated.
