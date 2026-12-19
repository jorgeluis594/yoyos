# Main warehouse per company with stock per variant: technical design

**Status:** design closed, pending implementation. Based on `docs/drafts/crear-el-almacen-principal-por-empresa-y.md`. Base: branch `crear-el-almacen-principal-por-empresa-y` at `cf39ae06`.

## 1. Technical goal

When this is done, every company has exactly one main warehouse, and a variant's stock is a row of `WarehouseStock` (warehouse, variant, quantity) in that warehouse. Existing companies get their main warehouse and their stock rows from two migrations; a new company gets its main warehouse from the `create-main-warehouse` job, which handles the new `company_created` event published after the company is created. Every stock read and write (order deduction and its restoration, the seller's stock edit on web, mobile and the assistant's `editar_variante`, product creation, variant deletion) targets the main warehouse. Responses, screens and contracts stay byte for byte the same.

```text
POST /api/company ──commit──▶ publish company_created { companyId } ──▶ pg-boss job create-main-warehouse
                                                                        └─▶ INSERT Warehouse (isMain) ON CONFLICT DO NOTHING

Company 1──1 Warehouse(isMain) 1──* WarehouseStock *──1 ProductVariant
          (the model allows more warehouses; nothing creates them)

orders (deduct, restore, due-and-fit SQL) ─┐
products (create, setVariantStock, delete) ├─▶ products stock adapters ─▶ findMainWarehouseId() ─▶ WarehouseStock
catalog / search / product reads ──────────┘          (missing warehouse ⇒ logged main_warehouse_missing, INVALID_STORED_DATA)
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Scope | Core only: two migrations, one event, one job, the stock adapters and their tests. No screen, route, contract, MCP tool or mobile change. |
| Owning feature | `products` owns `Warehouse` and `WarehouseStock`, because it already owns stock and its adapters (`order-stock.ts`, `stock-repository.ts`). No `inventory` feature is created; the stock adjustments and history task decides whether to extract one. |
| Event | `company_created: { companyId }`, declared by `companies` (the feature that persists the fact), published after the creation commits, only when the company was created (not on the `200` "already linked" answer). |
| Job | `create-main-warehouse`, handler in `products`, default bus policy (4 retries, 5 s exponential, concurrency 1). Failed jobs stay in `pgboss.job` for manual `boss.retry`. |
| Idempotency | Partial unique index `Warehouse_companyId_main_key` on `("companyId") WHERE "isMain"`; the insert is `ON CONFLICT DO NOTHING`. A repeated job answers success and creates nothing. |
| Publication failure | The company creation still answers `201`. Composition logs `company_created_publish_failed` (error) with `companyId`. No outbox, no republisher, no lazy creation. |
| Missing main warehouse | No stock operation creates it. Writes and locks resolve the main warehouse first; when it is missing they log `main_warehouse_missing` (error, `companyId`, `stage`) and fail with the existing `INVALID_STORED_DATA` code (a `ContainedFailure` with `errorCode: "INVALID_STORED_DATA"` for order capabilities). No new error code reaches HTTP, contracts or mobile. |
| Reads | Reads join the main warehouse in SQL (`w."isMain"`). A company without a main warehouse has no stock rows (the foreign key requires the warehouse), so reads answer exactly what they answer today for a variant without stock. |
| Warehouse name | Stored as the constant `mainWarehouseName = "Principal"` (VARCHAR 60). No screen shows it, so it is not translated. |
| Stock row identity | `WarehouseStock` primary key `(warehouseId, variantId)`, the pair the product decision requires; `companyId` is in both composite foreign keys. |
| Lock order | Unchanged: order row, then stock rows in `variantId` order. With one warehouse per company the locked rows are the same set as today. |
| Data migration | Two migrations. M1 creates `Warehouse` and one main warehouse per company. M2 creates `WarehouseStock`, copies every `ProductStock` row into its company's main warehouse, verifies the copy value by value, replaces the `SECURITY DEFINER` function, and drops `ProductStock`. Both fail closed unless the migration role bypasses RLS. |
| Compatibility | No transition period, no dual writes; `ProductStock` disappears in M2. |
| Docs | `docs/products.md`, `docs/orders.md` and `docs/rls-with-prisma.md` say where stock lives and that company creation publishes `company_created`; the `create-main-warehouse` queue is added to `docs/event-bus.md`. |
| Deploy window | M2 repeats M1's idempotent backfill (`ON CONFLICT DO NOTHING`) before copying stock, so a company created by an old web replica between M1 and M2 gets its main warehouse; the final verification runs the runbook query once after the new replicas are up. |
| Deferred with real risk | A company whose `company_created` publication was lost, or one created by an old web replica after M2 and before the new replicas serve, has no main warehouse: creating a product fails until it is repaired by hand (runbook in section 15). |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| `ProductStock` table | `apps/core/prisma/schema.prisma:630`; migration `20260924060712_add_products` | PK `variantId`, unique `(companyId, variantId)`, FK `(companyId, variantId)` → `ProductVariant`, `CHECK quantity >= 0`, forced RLS policy `product_stock_company_isolation`. Replaced. |
| `ProductVariant.stock` relation | `schema.prisma:559` | `ProductStock?` 1:1. Becomes `stocks WarehouseStock[]`. |
| `Company` model | `schema.prisma:112` | Gains `warehouses Warehouse[]` and `warehouseStocks WarehouseStock[]`; `productStocks` removed. |
| Order stock adapters | `products/infrastructure/order-stock.ts`: `lockVariantStock`, `deductStockBulk`, `restoreStockBulk`, `findVariantStock`, `findSellableVariantStock`, `restoreProductStock`, `readSaleVariants` (`findSellableVariants`, `findOfferedVariants`), `searchSaleCatalog` | Read and write `ProductStock` by `variantId`. Exported through `products/index.ts` and used by `orders/composition.ts`, `composition/event-handlers.ts`. Signatures kept. |
| Seller stock write | `products/application/set-variant-stock.ts` → `products/infrastructure/stock-repository.ts` `writeStock` | The only seller write (memory: setVariantStock decision). Used by `product-editing.ts`, `product-variant-actions.ts`, `product-assistant-variant.ts` (MCP `editar_variante`). Signature kept. |
| Product creation and structure save | `products/infrastructure/repository.ts:203` (create), `:313` (delete variants), `:350` (insert variants), reads at `:47`, `:400`, `:403`, `:427` | `prisma.productStock` and raw joins. |
| Variant deletion | `products/infrastructure/variant-repository.ts:92` | Deletes the `ProductStock` row before the variant. |
| Other stock reads | `catalog-products-repository.ts:40,80,108`, `product-sales-repository.ts:101`, `product-search-repository.ts:107,145,162` | Join `ProductStock`. |
| Orders due-and-fit SQL | `orders/infrastructure/order-repository.ts:1113,1117` (`undeductedDueAndFit`, `pendingDueAndFit`) | `LEFT JOIN "ProductStock" s ON s."variantId" = i."variantId"`. Orders reads the products table inline today; kept as is (not expanded here). |
| Recovery definer function | `public.list_companies_with_overdue_stock_deductions()`, last defined in `20261031014522_add_order_item_stock_deducted_quantity` | Reads `ProductStock` in three `LEFT JOIN`s (one in the not-deducted branch, two in the deducted branch); must be replaced before the table is dropped (a SQL-language body is not dependency-tracked). |
| Company creation | `companies/application/create-company-for-user.ts`, `companies/infrastructure/company-repository.ts` `createAndLink`, route `POST /api/company` in `apps/core/src/app.ts:101` | Creates company and user link in one `systemPrisma` transaction; publishes nothing. |
| Event bus | `shared/events/application/app-events.ts`, `composition/event-handlers.ts` (`eventHandlers`), `applicationEventBus()` (used by `products/composition.ts:87`) | No company event exists. |
| E2E worker | `apps/core/tests/e2e/matching-worker.ts`, fixture `prepareVerifiedCompany` in `tests/e2e/fixtures.ts:24` | Registers only the matching and tax handlers. |
| Test fixtures | `products/infrastructure/product-seed.ts` (`seedProduct`, `deleteSeededProducts`), `evals/lib/eval-catalog.ts`, `evals/lib/production-seeding.integration.test.ts` | Write `productStock`. 54 test files write `prisma.productStock` directly; 83 create a company directly and touch products. |
| `tenant-classification.ts` | named in the product draft | Does not exist. Isolation follows the database-migrations skill: RLS in the migration, no per-table isolation test. |
| Mobile, `shared/contracts` | `apps/mobile`, `shared/contracts` | Untouched. |

## 4. Gaps this design closes

1. There is no warehouse concept (closed in 7.1).
2. Existing companies have no main warehouse (7.3, M1).
3. Company creation publishes no event, and nothing creates a warehouse for a new company (5.1, 5.2, 9).
4. Stock is keyed by variant only (7.2, M2).
5. Every stock adapter and query reads `ProductStock` (12).
6. The recovery definer function reads `ProductStock` (7.4).
7. A stock operation on a company without a main warehouse has no clear failure (6, 13).

## 5. Use cases

### 5.1 `createCompanyForUser` (companies, modified)

- **Change:** the second parameter becomes `deps: CreateCompanyDependencies`, the current repository plus `publishCompanyCreated`. After `createAndLink` answers `created`, the use case calls `publishCompanyCreated(companyId)` and answers `ok({ companyId, created: true })` whatever the publication result. The `linked` and `link_changed` paths do not publish.
- **Deps:**

```ts
export type CreateCompanyDependencies = CompanyRegistrationRepository & Readonly<{
  /** After commit; a failure is logged by composition and never fails the creation. */
  publishCompanyCreated: (companyId: CompanyId) => Promise<Result<unknown, Readonly<{ code: string; message: string }>>>;
}>;
```

- **Errors:** unchanged.
- **Route:** `POST /api/company` in `app.ts` calls `registerCompany` from `companies/composition.ts` (the use case bound to `companyRepository` and `publishCompanyCreated`) instead of importing the use case with the repository. HTTP answers are unchanged.

### 5.2 `createMainWarehouse` (products, new, event handler)

- **Input:** `CompanyCreated` payload `{ companyId }`. **Access:** the worker's `withTenantIsolation(payload.companyId)`.
- **Deps:**

```ts
export type CreateMainWarehouseDependencies = Readonly<{
  /** INSERT … ON CONFLICT ("companyId") WHERE "isMain" DO NOTHING; "existing" when the company already has its main warehouse. */
  insertMainWarehouse: (warehouse: Readonly<{ id: WarehouseId; name: string }>) => Promise<Result<"created" | "existing", PersistenceError>>;
  newWarehouseId: () => WarehouseId;
}>;
type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
export function createMainWarehouse(payload: CompanyCreated, deps: CreateMainWarehouseDependencies): Promise<Result<"created" | "existing", PersistenceError>>;
```

- **Flow:** 1. Generate the id. 2. Insert the main warehouse named `mainWarehouseName`. 3. Answer `created` or `existing`.
- **Handler wrapper** (`products/composition.ts`, `createMainWarehouseHandler`): logs `main_warehouse_created` on success; on `PERSISTENCE_UNAVAILABLE` logs `main_warehouse_create_failed` and answers `err({ retryable: true })`. A company that does not exist (foreign key violation) is not possible after commit; if it happens it is `PERSISTENCE_UNAVAILABLE` and retried, then kept as failed.

### 5.3 Stock capabilities (products, modified internally, same signatures)

Every function below keeps its signature and error union; only its statements change.

| Capability | Change |
| --- | --- |
| `lockVariantStock`, `deductStockBulk`, `restoreStockBulk`, `restoreProductStock` | First `findMainWarehouseId()` in the active transaction; missing → `main_warehouse_missing` and `ContainedFailure { errorCode: "INVALID_STORED_DATA", stage: "main_warehouse" }` (the failure's `stage` is always the fixed `"main_warehouse"`; the operation goes only in the log's `stage`, section 13) (for `restoreProductStock`, `PERSISTENCE_UNAVAILABLE` as today's row-count failure, so the restoration job retries and then keeps the job failed). Statements filter `"warehouseId" = $main` and keep `ORDER BY "variantId"` and the all-or-nothing guard. |
| `findVariantStock`, `findSellableVariantStock`, `readSaleVariants`, `searchSaleCatalog` | Read the main warehouse's rows through the join (Prisma: `stocks: { where: { warehouse: { isMain: true } } }`; the `inStock` filter becomes `stocks: { some: { quantity: { gt: 0 }, warehouse: { isMain: true } } }`). |
| `writeStock` (used by `setVariantStock`) | Resolves the main warehouse; missing → `main_warehouse_missing` and `INVALID_STORED_DATA`. `UPDATE "WarehouseStock" … WHERE s."warehouseId" = $main AND s."companyId" = $companyId`; row-count rule unchanged. |
| Product create and structure save (`repository.ts`) | Resolve the main warehouse once per save; `createMany` of `WarehouseStock` with `warehouseId`. Missing → `main_warehouse_missing`, `INVALID_STORED_DATA`, rollback. |
| Variant and structure deletion (`variant-repository.ts`, `repository.ts`) | Delete the variant's `WarehouseStock` rows (every warehouse) before the variant. |
| Product, catalog, sales and search reads | `"ProductStock" s` becomes the main-warehouse join (section 7.2). |

No use case in `orders` changes: it receives the same capabilities.

## 6. Domain and typing

| Type | Where | Why |
| --- | --- | --- |
| `WarehouseId` (brand) with `parseWarehouseId` | `products/domain/warehouse.ts` | A new identity; mixing it with a variant or company id would be a silent bug. |
| `mainWarehouseName` (`"Principal"`) | `products/domain/warehouse.ts` | The one name the migration and the job write. |
| `CompanyCreated = Readonly<{ companyId: CompanyId }>` | `companies/application/events.ts`, merged into `AppEvents` as `company_created` | The event payload. |

No `Warehouse` aggregate type is created: nothing reads a warehouse except the main-warehouse id lookup. `ProductStock` in `products/domain/product.ts` (`{ variantId, quantity }`) keeps its name and meaning: the variant's stock as products sees it, which is the main warehouse's quantity.

| Layer | Types and authority |
| --- | --- |
| Domain | `WarehouseId`, `mainWarehouseName`; stock rules (`stock-level.ts`) unchanged. |
| Application | `createMainWarehouse`, `CompanyCreated`; orders and products use cases unchanged except `createCompanyForUser`. |
| Infrastructure | `warehouse-repository.ts` (`findMainWarehouseId`, `insertMainWarehouse`), stock adapters, `parseCompanyCreated`. |

## 7. Persistence

### 7.1 `Warehouse` (M1, `add_main_warehouse`)

```prisma
model Warehouse {
  id        String   @id @db.Uuid
  companyId String   @default(dbgenerated("(NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid")) @db.Uuid
  company   Company  @relation(fields: [companyId], references: [id])
  name      String   @db.VarChar(60)
  isMain    Boolean
  createdAt DateTime @default(now())
  stocks    WarehouseStock[]

  @@unique([companyId, id])
}
```

- Raw SQL in the migration (not expressible in Prisma, precedent `ProductVariant_companyId_sku_normalized_key`): `CREATE UNIQUE INDEX "Warehouse_companyId_main_key" ON "Warehouse"("companyId") WHERE "isMain";`
- RLS: `companyId` default, `ENABLE` and `FORCE ROW LEVEL SECURITY`, policy `warehouse_company_isolation` (`USING` and `WITH CHECK` on `app.company_id`), in the same transaction as the `CREATE TABLE`.

### 7.2 `WarehouseStock` (M2, `move_stock_to_main_warehouse`)

```prisma
model WarehouseStock {
  companyId   String @default(dbgenerated("(NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid")) @db.Uuid
  company     Company @relation(fields: [companyId], references: [id])
  warehouseId String @db.Uuid
  warehouse   Warehouse @relation(fields: [companyId, warehouseId], references: [companyId, id])
  variantId   String @db.Uuid
  variant     ProductVariant @relation(fields: [companyId, variantId], references: [companyId, id])
  quantity    BigInt

  @@id([warehouseId, variantId])
  @@index([companyId, variantId])
}
```

- `CHECK ("quantity" >= 0)` as `WarehouseStock_quantity_nonnegative`; forced RLS policy `warehouse_stock_company_isolation`.
- `ProductVariant.stock` becomes `stocks WarehouseStock[]`; `Company.productStocks` becomes `warehouseStocks`.
- Main-warehouse read join, used by every read query (alias kept as `s` so the rest of each query does not change):

```sql
-- replaces "ProductStock" s
("WarehouseStock" s JOIN "Warehouse" w ON w."companyId" = s."companyId" AND w.id = s."warehouseId" AND w."isMain")
```

  For the `LEFT JOIN … ON s."variantId" = i."variantId"` reads, the parenthesized join goes on the right side of the `LEFT JOIN`, and the condition adds `s."companyId" = i."companyId"`.

### 7.3 Migration M1 `add_main_warehouse` (one transaction, `lock_timeout` 5 s)

1. `DO` block that raises unless `current_user` is superuser or has `rolbypassrls` (forced RLS would otherwise make the backfill see no companies and pass).
2. Create `Warehouse`, its unique constraints, the partial unique index and RLS.
3. `INSERT INTO "Warehouse" (id, "companyId", name, "isMain", "createdAt") SELECT gen_random_uuid(), c.id, 'Principal', true, now() FROM "Company" c ON CONFLICT DO NOTHING;`
4. `DO` block that raises if any company has no main warehouse.

### 7.4 Migration M2 `move_stock_to_main_warehouse` (one transaction, `lock_timeout` 5 s)

1. Same bypass guard.
2. `LOCK TABLE "ProductStock" IN ACCESS EXCLUSIVE MODE;` so no write lands between the copy and the drop and the final `DROP` never upgrades the lock (writes committed earlier are copied; later ones wait and then fail on the dropped table, see 15).
3. Repeat M1 step 3 (`INSERT INTO "Warehouse" … SELECT … FROM "Company" c ON CONFLICT DO NOTHING`), so a company created by an old replica between M1 and M2 gets its main warehouse before the copy.
4. Create `WarehouseStock`, its keys, check and RLS.
5. `INSERT INTO "WarehouseStock" ("companyId", "warehouseId", "variantId", quantity) SELECT ps."companyId", w.id, ps."variantId", ps.quantity FROM "ProductStock" ps JOIN "Warehouse" w ON w."companyId" = ps."companyId" AND w."isMain";`
6. `DO` block that raises if any `ProductStock` row has no `WarehouseStock` row in its company's main warehouse with the same quantity (`LEFT JOIN … WHERE ws.quantity IS DISTINCT FROM ps.quantity`), or if `WarehouseStock` has a row with no source.
7. `CREATE OR REPLACE FUNCTION public.list_companies_with_overdue_stock_deductions()` with the same body, owner, `SECURITY DEFINER`, `search_path` and grants, its three `LEFT JOIN public."ProductStock" s ON s."variantId" = i."variantId"` replaced by the main-warehouse join of 7.2 (schema-qualified).
8. `DROP TABLE "ProductStock";` as the last statement before `COMMIT`.

Both files are generated with `prisma migrate dev --create-only` (database-migrations skill) and edited.

## 9. Events and cross-feature integration

| Item | Decision |
| --- | --- |
| Event | `company_created`, payload `{ companyId }`. Declared in `companies/application/events.ts`; strict parser `parseCompanyCreated` (`z.strictObject`, code `INVALID_EVENT`) in `companies/infrastructure/event-payloads.ts`. |
| Publisher | `companies/composition.ts` `publishCompanyCreated(companyId)`: `withTenantIsolation(companyId, () => applicationEventBus().publishEvent("company_created", { companyId }))` (the bus requires a context equal to the payload's company). |
| Consumer | `products` handler `createMainWarehouseHandler` (composition), registered in `composition/event-handlers.ts` as `createMainWarehouse` with id `create-main-warehouse` and added to `eventHandlers`. Default policy. |
| Products → companies | Products imports only the type `CompanyCreated` from `companies/application/events.ts`. Companies does not know warehouses. |

| Failure window | What happens | Effect for the user |
| --- | --- | --- |
| Company transaction fails | Nothing is created, nothing is published. | Registration error as today; retry from `/register`. |
| Publication fails after commit | `company_created_publish_failed` (error, `companyId`). No job exists. | Registration succeeds. Creating a product fails (`500`) until the warehouse is created by hand (section 15). |
| Job attempt fails (database) | `main_warehouse_create_failed`; pg-boss retries 4 times with backoff. | None if a retry succeeds within about a minute; a product created before then fails and can be retried. |
| All attempts fail | The job stays `failed` in `pgboss.job`. | As a lost publication; reprocess with `boss.retry('create-main-warehouse', jobId)`. |
| Job runs twice (crash after commit, manual retry) | The insert conflicts on `Warehouse_companyId_main_key` and answers `existing`. | None. |
| Seller creates a product before the job ran (seconds) | Product save fails with `main_warehouse_missing`. | `500` on that first save; retrying after the job succeeds works. Accepted by the product decision (no lazy creation). |

## 11. Transactions and concurrency

1. **Company creation:** unchanged transaction; publication strictly after commit, outside it.
2. **Main warehouse job:** one statement under the job's tenant context; the partial unique index closes the race between two concurrent attempts (one inserts, the other answers `existing`).
3. **Stock writes and locks:** inside the caller's existing transaction (product row lock, order row lock, in-transaction savepoints). `findMainWarehouseId()` is a plain indexed `SELECT` with no lock: the main warehouse is never updated or deleted, so locking it would only serialize every stock operation of the company. Stock rows are then locked or updated by `(warehouseId, variantId)` in `variantId` order, exactly the rows and order of today. Timeouts and budgets (in-transaction 1000 ms, producers 2000/3000 ms) are unchanged; the extra lookup is one index probe.
4. **Duplicates:** never double deduction is still guaranteed by the order rules (`stockDeducted`, `stockDeductedQuantity`) and by the guarded bulk statement; nothing in this design touches them.
5. **Migrations:** each in one transaction; M2 holds `ACCESS EXCLUSIVE` on `ProductStock` from before the copy until commit.

## 12. Code organization

| File | Change |
| --- | --- |
| `apps/core/prisma/schema.prisma` | `Warehouse` (M1); `WarehouseStock`, relation changes, `ProductStock` removed (M2). |
| `apps/core/prisma/migrations/<ts>_add_main_warehouse/migration.sql` | New (M1). |
| `apps/core/prisma/migrations/<ts>_move_stock_to_main_warehouse/migration.sql` | New (M2). |
| `companies/application/events.ts` | New: `CompanyCreated`, `AppEvents` merge. |
| `companies/infrastructure/event-payloads.ts` | New: `parseCompanyCreated`. |
| `companies/application/create-company-for-user.ts` | `CreateCompanyDependencies`, publication after `created`. |
| `companies/composition.ts`, `companies/index.ts` | `publishCompanyCreated`, `registerCompany`. |
| `apps/core/src/app.ts` | `POST /api/company` calls `registerCompany`. |
| `products/domain/warehouse.ts` | New: `WarehouseId`, `parseWarehouseId`, `mainWarehouseName`. |
| `products/application/create-main-warehouse.ts` | New use case. |
| `products/infrastructure/warehouse-repository.ts` | New: `findMainWarehouseId` (logs `main_warehouse_missing` with `stage`), `insertMainWarehouse`. |
| `products/composition.ts` | `createMainWarehouseHandler`. |
| `composition/event-handlers.ts` | `createMainWarehouse` definition in `eventHandlers`. |
| `products/infrastructure/order-stock.ts`, `stock-repository.ts`, `repository.ts`, `variant-repository.ts`, `catalog-products-repository.ts`, `product-sales-repository.ts`, `product-search-repository.ts` | Main-warehouse statements (5.3, 7.2). |
| `orders/infrastructure/order-repository.ts` | `undeductedDueAndFit`, `pendingDueAndFit` use the main-warehouse join. |
| `products/infrastructure/product-seed.ts` | `seedProduct` ensures the current company's main warehouse (through `insertMainWarehouse`) and writes `WarehouseStock`; new test helpers `seedMainWarehouse()` and `setTestStock(variantId, quantity)`; `deleteSeededProducts` deletes `WarehouseStock`. |
| `tests/e2e/matching-worker.ts`, `tests/e2e/fixtures.ts` | The E2E worker registers `createMainWarehouse`; a new fixture `waitForMainWarehouse(companyId)` polls until the company's main warehouse exists (about 100 ms, up to 10 s, initial values), and `prepareVerifiedCompany` calls it before returning. The journeys that register through the UI (`auth.spec.ts`, `navigation.spec.ts`) save no product or stock today; any journey that registers through the UI and then saves a product calls `waitForMainWarehouse` first. |
| `evals/lib/eval-catalog.ts`, `evals/lib/production-seeding.integration.test.ts` | Seed and clean `Warehouse` and `WarehouseStock`. |
| Fixtures and tests that use `ProductStock` (Prisma or raw SQL) or create companies and then products | Use `seedMainWarehouse()` and `setTestStock`, or raw SQL on `WarehouseStock` with the main warehouse id; full list in T2's files. |
| `docs/products.md`, `docs/orders.md`, `docs/rls-with-prisma.md`, `docs/event-bus.md` | Stock lives in the main warehouse; company creation publishes `company_created`; the queue. |

Untouched: `apps/mobile`, `shared/contracts`, every route and presenter, every orders use case, the MCP tools.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `company_created_publish_failed` | error | `companies/composition.ts` `publishCompanyCreated` | `["companyId", "errorCode", "err"]` |
| `main_warehouse_created` | info | `products/composition.ts` handler | `["companyId", "warehouseId", "created", "attempt", "durationMs"]` (`created: false` when it already existed) |
| `main_warehouse_create_failed` | error | `products/composition.ts` handler | `["companyId", "errorCode", "attempt", "retryable", "err"]` |
| `main_warehouse_missing` | error | `products/infrastructure/warehouse-repository.ts` `findMainWarehouseId` | `["companyId", "stage"]` (`stage`: `lock_stock`, `deduct_stock`, `restore_stock`, `write_stock`, `create_product`, `save_structure`) |
| Existing stock events (`product_stock_write_failed`, `unable_to_restore_product_stock`, deduction outcomes) | unchanged | unchanged | unchanged |

Never logged: product names, quantities, prices, user emails.

## 14. Tests

### Unit (core)

- `test("creates the main warehouse named Principal for the company of the event")`
- `test("answers existing without a second insert when the company already has its main warehouse")`
- `test("answers a retryable failure when the warehouse cannot be stored")`
- `test("publishes company_created once after creating and linking a new company")`
- `test("answers the created company when company_created cannot be published")`
- `test("does not publish company_created when the account is already linked")`
- `test("rejects a company_created payload with extra or missing fields")`

### Integration (core, real PostgreSQL)

- `test("M1 gives every existing company exactly one main warehouse")` (migration test pattern: `split-tax-submission-migration.integration.test.ts`)
- `test("M2 keeps every variant's stock quantity identical in its company's main warehouse and drops ProductStock")`
- `test("M2 gives a company created after M1 its main warehouse before copying its stock")`
- `test("rejects a second main warehouse for the same company and accepts one in another company")`
- `test("a company never reads or writes another company's warehouse or warehouse stock")`
- `test("handling company_created twice leaves one main warehouse")`
- `test("POST /api/company leaves the new company with its main warehouse once the job runs")`
- `test("creating a product writes its variants' initial stock in the main warehouse")`
- `test("creating a product fails with INVALID_STORED_DATA and logs main_warehouse_missing when the company has no main warehouse")`
- `test("a seller's stock edit replaces the count in the main warehouse")` (web save, `PATCH` variant, MCP `editar_variante`)
- `test("a paid order deducts its items from the main warehouse")`
- `test("a cancelled deducted order restores its units to the main warehouse")`
- `test("a deduction on a company without a main warehouse is a contained failure that leaves the order waiting")`
- `test("stock rows of a non-main warehouse are ignored by reads, deductions and the overdue lookup")`
- `test("deleting a variant without orders deletes its warehouse stock rows")`
- `test("list_companies_with_overdue_stock_deductions lists a company whose due order fits its main warehouse stock")`

Existing suites that must stay green unchanged in assertions: `orders/stock-deduction.integration.test.ts`, `orders/application/edit-order.integration.test.ts`, `orders/infrastructure/order-repository.integration.test.ts`, `orders/presentation/api-routes.integration.test.ts`, `catalog/continue-to-checkout.integration.test.ts`, `products/infrastructure/*stock*`, `composition/assistant-edit-variant-capabilities.integration.test.ts`, `assistants/presentation/products-tools.integration.test.ts`.

### Web E2E

No new journey. Existing journeys that register a company through `prepareVerifiedCompany` and create products pass with the E2E worker running `create-main-warehouse` and the fixture waiting for the warehouse. The UI registration journeys (`auth.spec.ts`, `navigation.spec.ts`) do not save stock, so they do not depend on the job.

### Manual checks

- On a copy of production data, run M1 and M2 and compare `SELECT "companyId", "variantId", quantity FROM "ProductStock"` (before) with the main-warehouse rows (after): identical.
- After deploy, register a new store in the real app and create a product with stock: it saves and the stock shows.

## 15. Limits and checks during implementation

- Only the main warehouse is ever read or written; a second warehouse is a database possibility that no code creates.
- The `create-main-warehouse` job is the only creator besides M1; no stock operation creates a warehouse.
- **Runbook (lost publication or a company created by an old replica after M2):** find companies without a main warehouse with `SELECT c.id FROM "Company" c LEFT JOIN "Warehouse" w ON w."companyId" = c.id AND w."isMain" WHERE w.id IS NULL;` (migration credentials) and insert the row as M1 step 3 does, filtered by those ids. Goes into `docs/products.md` with the warehouse paragraph.
- **Deploy window:** between M2 and the new web and worker replicas, old replicas fail on stock statements (`ProductStock` no longer exists); in-transaction failures are contained and recovered by the recovery job, product saves answer `500` and can be retried. An old web replica that creates a company publishes nothing: M2's repeated backfill covers those created before M2, and the runbook query run after the new replicas serve covers those created after it.
- Verify that `prisma migrate dev` does not propose dropping `Warehouse_companyId_main_key` (it does not for the existing raw partial indexes).
- Verify the plans of the due-and-fit queries and the definer function still use the `(companyId, variantId)` index and the main-warehouse partial index (`EXPLAIN` on a seeded company).
- `orders/infrastructure/order-repository.ts` keeps reading products' stock table inline, as it does today; moving it behind a products capability is out of scope.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1: T1 (main warehouse per company)
Wave 2: T2 (stock lives in the main warehouse)   ← depends on T1
```

2 tasks, and why not fewer: T2 alone is about 1,200 lines (one migration with data copy, about 15 stock statements, and 54 test files that write `ProductStock` directly plus the fixtures), so one task would exceed the 1,500-line limit; split by flow, T1 (company creation → main warehouse) and T2 (stock reads and writes) touch different areas. They cannot run in parallel because T2's migration and stock rows need T1's `Warehouse` table, and a schema-only blocker would not free any parallel work.

### T1. Main warehouse per company

**Scope:** M1 (`Warehouse`, partial unique index, RLS, backfill with bypass guard and check); `WarehouseId`, `mainWarehouseName`; `warehouse-repository.ts` (`findMainWarehouseId`, `insertMainWarehouse`); `company_created` event, parser and publication in `createCompanyForUser` through `registerCompany`; `createMainWarehouse` use case, handler, registration in `eventHandlers`; E2E worker and `prepareVerifiedCompany` wait; `seedMainWarehouse()` test helper; `docs/rls-with-prisma.md` (publication) and `docs/event-bus.md` (queue).
**Out of scope:** `WarehouseStock` and any stock statement; `ProductStock` stays as is.
**Acceptance criteria:**
1. After M1 on a database with companies A and B, each has exactly one `Warehouse` row with `isMain = true` and name «Principal».
2. M1 run by a role without `BYPASSRLS` raises and changes nothing.
3. `POST /api/company` for a verified account answers `201`, publishes one `company_created`, and after the job runs the company has one main warehouse.
4. With the publisher failing, `POST /api/company` still answers `201` with the `companyId`, and `company_created_publish_failed` is logged with that `companyId`.
5. Handling the same `company_created` twice leaves one main warehouse and logs `main_warehouse_created` with `created: false` the second time.
6. Inserting a second main warehouse for A fails on `Warehouse_companyId_main_key`; under B's context A's warehouse is invisible.
**Tests:** the unit tests of 5.1 and 5.2 and the parser; integration: M1, uniqueness and isolation, double handling, `POST /api/company` with the job.
**Files:** modifies `apps/core/prisma/schema.prisma`, `companies/application/create-company-for-user.ts`, `companies/composition.ts`, `companies/index.ts`, `apps/core/src/app.ts`, `products/composition.ts`, `composition/event-handlers.ts`, `products/infrastructure/product-seed.ts` (`seedMainWarehouse`), `tests/e2e/matching-worker.ts`, `tests/e2e/fixtures.ts`, `docs/rls-with-prisma.md`, `docs/event-bus.md`; creates the M1 migration, `companies/application/events.ts`, `companies/infrastructure/event-payloads.ts`, `products/domain/warehouse.ts`, `products/application/create-main-warehouse.ts`, `products/infrastructure/warehouse-repository.ts` and their tests; patterns to follow: `products/application/events.ts` + `products/infrastructure/event-payloads.ts` + `indexProductPhotos` in `composition/event-handlers.ts`, `publishProductPhotosAdded` in `products/composition.ts`, `invoicing/infrastructure/split-tax-submission-migration.integration.test.ts`.
**Implementation notes:** `findMainWarehouseId` filters `"companyId" = $companyId AND "isMain"` explicitly (not only through the RLS predicate) so `Warehouse_companyId_main_key` serves it as one index probe; `insertMainWarehouse` is the single statement `INSERT … ON CONFLICT ("companyId") WHERE "isMain" DO NOTHING RETURNING id` (no row → `existing`), with no read before the insert. `prepareVerifiedCompany` polls that same lookup at a short interval (about 100 ms) up to the 10 s limit.
**Review:** own — idempotent job and its retries, a data migration over every company, a new RLS table.
**Depends on:** nothing.

### T2. Stock lives in the main warehouse

**Scope:** M2 (`WarehouseStock`, access-exclusive lock, repeated main-warehouse backfill, copy, value-by-value check, definer function replaced, `ProductStock` dropped); every stock adapter and query of 5.3 and 7.2, including `orders/infrastructure/order-repository.ts`; `main_warehouse_missing` failures; `seedProduct`, `setTestStock`, `deleteSeededProducts`, evals seeding; every test that writes `ProductStock` or needs a main warehouse; `docs/products.md` and `docs/orders.md` (stock in the main warehouse, runbook).
**Out of scope:** any change of order rules, lock order, timeouts or budgets; routes, contracts, mobile, MCP tool shapes; a second warehouse; moving orders' inline stock SQL behind a products capability.
**Acceptance criteria:**
1. On a database where company A has variants with stock 0, 7 and 120 and company B a variant with 3, after M2 the main-warehouse rows hold exactly 0, 7, 120 and 3, and `ProductStock` no longer exists.
2. A company C created after M1 without a main warehouse, with a variant of stock 4, has after M2 its main warehouse and a main-warehouse row of 4. A copy that would miss or alter a row makes M2 raise and roll back.
3. After M2, `list_companies_with_overdue_stock_deductions()` runs without error and its body no longer names `ProductStock` (all three joins replaced).
4. Order #1010 with 4 «Camisa · M» and stock 3: paying it leaves it waiting; raising the stock to 4 by the seller's edit and letting recovery run deducts it to 0, all in `WarehouseStock` of the main warehouse.
5. Cancelling a deducted order restores its units to the main warehouse row.
6. A product created with initial stock 5 reads stock 5 in the web product page, the mobile product API response and the MCP product read, byte for byte as before.
7. A `WarehouseStock` row of a non-main warehouse of A with quantity 50 changes no read, no deduction and no overdue lookup.
8. With A's main warehouse removed in the test, creating a product answers `INVALID_STORED_DATA` (`500`) and logs `main_warehouse_missing` with `stage: "create_product"`; a payment on A commits and the order stays waiting with a contained failure.
9. `git diff main -- shared/contracts apps/mobile` is empty; `test:unit`, `typecheck` and the order stock suites listed in section 14 are green.
**Tests:** the integration tests of section 14 not listed in T1, and the existing order and product stock suites green.
**Files:** modifies `apps/core/prisma/schema.prisma`, `products/infrastructure/order-stock.ts`, `stock-repository.ts`, `repository.ts`, `variant-repository.ts`, `catalog-products-repository.ts`, `product-sales-repository.ts`, `product-search-repository.ts`, `product-seed.ts`, `orders/infrastructure/order-repository.ts`, `docs/products.md`, `docs/orders.md`; fixtures that write `ProductStock` (Prisma or raw SQL): `products/infrastructure/product-seed.ts`, `products/infrastructure/product-search-fixtures.ts`, `tests/support/sales-load-fixture.ts` (raw `INSERT INTO "ProductStock"` and its cleanup and vacuum lists, used by `payment-method-copy.integration.test.ts`), `evals/lib/eval-catalog.ts`, `evals/lib/production-seeding.integration.test.ts`; core tests that read or write `ProductStock`: `composition/assistant-edit-product-capabilities.integration.test.ts`, `composition/assistant-edit-variant-capabilities.integration.test.ts` (matches `UPDATE "ProductStock"` in captured SQL), `composition/event-handlers.integration.test.ts`, `assistants/presentation/products-tools.integration.test.ts`, `catalog/continue-to-checkout.integration.test.ts`, `orders/application/apply-chat-message.integration.test.ts`, `orders/application/edit-order.integration.test.ts`, `orders/application/order-review.integration.test.ts`, `orders/infrastructure/order-repository.integration.test.ts`, `orders/presentation/api-routes.integration.test.ts`, `orders/stock-deduction.integration.test.ts`, `products/infrastructure/catalog-sections-performance.integration.test.ts`, `create-product.integration.test.ts`, `product-assistant-edit.integration.test.ts`, `product-assistant-variant.integration.test.ts`, `product-options-migration.integration.test.ts` (raw SQL in a migration test: seed stock through `WarehouseStock` once M2 exists), `product-search-performance.integration.test.ts`, `reading-products.integration.test.ts`, `repository.integration.test.ts`, `save-product.integration.test.ts`, `stock-repository.integration.test.ts`, `volume-prices.integration.test.ts`, `products/presentation/variant-api-routes.integration.test.ts`; E2E specs that write `ProductStock` (`tests/e2e/`): `agency-delivery`, `buyer-payment`, `checkout-location-a11y`, `checkout`, `customers`, `delivery-settings`, `delivery-without-tariffs`, `hide-product`, `message-to-order`, `mobile-checkout`, `mobile-order-creation`, `mobile-product-printing`, `native-order-cancellation`, `order-cancellation`, `order-fulfillment`, `order-list`, `order-mentioned-price`, `order-review`, `orders`, `order-view`, `order-waiting-stock`, `payment-methods`, `product-categories`, `products-categories`, `products-create`, `products-edit`, `products-photos-grid`, `products-photo`, `product-variants-offline`, `product-variants`, `public-catalog`, `rated-order-creation-action`, `rated-order-delivery-action`, `seller-payment-methods`, `store-appearance-buyer`, `store-appearance-preview`, `store-appearance-private`, `store-delivery`, `variant-photos-catalog`, `variant-photos`, `volume-prices` (`.spec.ts`); plus the integration tests that create a company directly and then save products through the repository (they add `seedMainWarehouse()`, found by the failing suites). List from `grep -rlE '"ProductStock"|productStock' apps/core evals` at `cf39ae06`, migrations excluded; re-run it before finishing, it must return only migrations; creates the M2 migration and its migration test; patterns to follow: `products/infrastructure/stock-repository.ts` (statement and failure logging), migration `20261031014522_add_order_item_stock_deducted_quantity` (definer function), `invoicing/infrastructure/split-tax-submission-migration.integration.test.ts`.
**Implementation notes:** M2 takes `LOCK TABLE "ProductStock" IN ACCESS EXCLUSIVE MODE` at step 2 instead of `EXCLUSIVE`, so the final `DROP` never upgrades the lock mid-transaction (a transaction that read `ProductStock` and then waits to lock its rows would deadlock with that upgrade). Keep the copy and the check as the only work between `CREATE TABLE "WarehouseStock"` (its foreign keys hold `SHARE ROW EXCLUSIVE` on `ProductVariant`, `Company` and `Warehouse` until commit) and the `DROP`, and keep the `DROP` as the last statement before `COMMIT`: removing `ProductStock`'s foreign-key triggers can take a short `ACCESS EXCLUSIVE` on `ProductVariant` and `Company`, and the 5 s `lock_timeout` makes a long reader fail the migration for a retry instead of queueing every request behind it.
**Implementation notes:** `restoreProductStock` is called once per order line inside the restoration transaction, which holds the order row lock; resolve the main warehouse inside its `UPDATE` (`"warehouseId" = (SELECT id FROM "Warehouse" WHERE "companyId" = $companyId AND "isMain")`) and call `findMainWarehouseId` only when the row count is not 1, to log `main_warehouse_missing`, so a cancellation stays at one statement per line instead of two.
**Implementation notes:** every read join keeps `s."companyId" = v."companyId"` (or `= i."companyId"`) next to the variant condition and joins `Warehouse` on `w."companyId" = s."companyId" AND w.id = s."warehouseId"`, so the `(companyId, variantId)` index and `Warehouse`'s `(companyId, id)` unique serve them; in the `SECURITY DEFINER` function (no RLS) that company condition is what keeps the join inside the order's company. Check with the existing `product-search-performance` and `catalog-sections-performance` integration suites and the `EXPLAIN` of section 15.
**Review:** own — stock (money-equivalent), concurrency of deduction and restoration, a migration that moves and drops existing data.
**Depends on:** T1.

### Final verification

Run M1 and M2 on a copy of production data and compare stock per variant before and after; once the new replicas serve, run the runbook query of section 15 and expect no company; register a new store in the real app and create a product with stock; `scripts/ci.sh` on the integration branch with E2E.

## 17. Questions decided by the review gate

The design gate (round 1, reviewer; answers applied by the coordinator) raised no blocker and no question for the founder. Its suggestions were decided as follows, for the founder to confirm in the final pull request.

1. **How many `ProductStock` joins the definer function has.** Answer: three (one in the not-deducted branch, two in the deducted branch); section 3, M2 step 7 and T2 criterion 3 say so. Decided by the reviewer, accepted by the coordinator. Reason: replacing only two leaves a reference to the dropped table, and a SQL-language body is not dependency-tracked, so the drop succeeds and recovery fails at runtime. Discarded: leaving the count to the implementer.
2. **Which files T2 must change for `ProductStock`.** Answer: T2's files list every fixture, test and spec found by grep, raw SQL included (`tests/support/sales-load-fixture.ts`, `product-search-fixtures.ts`, `product-options-migration.integration.test.ts`), and the grep must return only migrations before T2 finishes. Decided by the reviewer, accepted by the coordinator. Reason: raw-SQL users are not found by searching `prisma.productStock`, so the implementer would only meet them as failing suites. Discarded: "the test files that use `prisma.productStock`".
3. **Whether `seedMainWarehouse()` calls in the tests move from T2 to T1 to rebalance size.** Answer: they stay in T2. Decided by the design writer (left to its judgment by the coordinator). Reason: nothing needs a main warehouse in tests until T2 moves the stock, the calls sit in the same files T2 already edits for `ProductStock`, and moving them would make T1 edit dozens of test files without a behavior to test. Discarded: adding them to T1.
4. **Companies created by an old replica during the deploy.** Answer: M2 repeats M1's idempotent backfill before the copy, and the final verification runs the runbook query once the new replicas serve. Decided by the reviewer, accepted by the coordinator. Reason: M1 and M2 run in the same deploy, so this closes the window between them at the cost of one statement; only a company created by an old replica after M2 remains, covered by the runbook. Discarded: accepting the whole window as deferred risk; a lazy creation by stock operations (excluded by the product decision).
5. **E2E race between registration and the first product save.** Answer: a fixture `waitForMainWarehouse(companyId)` polls until the warehouse exists and `prepareVerifiedCompany` calls it; the UI registration journeys (`auth.spec.ts`, `navigation.spec.ts`) save no stock today, and any future one calls the fixture before saving a product. Decided by the reviewer, accepted by the coordinator. Reason: pg-boss polling takes seconds, so a save right after registration could flake. Discarded: running the handler synchronously in E2E.
6. **The `stage` of the contained failure for a missing main warehouse.** Answer: the `ContainedFailure.stage` is always `"main_warehouse"` and the operation goes only in the log's `stage` (section 5.3). Decided by the design writer (left to its judgment by the coordinator). Reason: one fixed value for consumers and one vocabulary for logs avoids an implementer inventing a third set. Discarded: using the operation names in the failure too.
7. **Performance implementation notes.** Answer: kept as written under T1 and T2 (explicit `companyId` filter on the main-warehouse lookup, one-statement idempotent insert, `ACCESS EXCLUSIVE` from step 2 of M2 with the `DROP` last, one statement per line in `restoreProductStock`, company condition next to the variant in every join). Decided by the reviewer. Reason: no lock upgrade or deadlock in M2, index probes instead of scans, and no extra statement per restored line. Discarded: none.

## 18. Deferred items with real risk

- A company whose `company_created` publication was lost, or one created by an old web replica after M2 and before the new replicas serve, has no main warehouse and cannot create products until it is repaired with the runbook of section 15. Risk: blocking a new store's first product. The founder may ask for a Todoist task (for example a scheduled check that logs companies without a main warehouse); none is created by this design.
