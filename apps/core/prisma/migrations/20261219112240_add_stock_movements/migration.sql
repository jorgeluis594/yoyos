-- Immutable stock movements and the adjustments that group them: tables, checks, tenant isolation, insert-only grants and the load of today's stock.
-- Tables, RLS and grants share one short transaction because default privileges grant full DML the moment a table is created.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Fail closed: both tables are FORCE ROW LEVEL SECURITY and the backfill runs with no app.company_id, so a role that does not bypass it
-- would see no stock, back-fill nothing and pass.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'The migration role must bypass row level security';
  END IF;
END
$$;

-- CreateTable
CREATE TABLE "StockAdjustment" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "userId" TEXT NOT NULL,
    "note" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StockAdjustment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockMovement" (
    "id" UUID NOT NULL,
    "position" BIGINT GENERATED ALWAYS AS IDENTITY,
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "warehouseId" UUID NOT NULL,
    "variantId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "quantity" BIGINT NOT NULL,
    "resultingStock" BIGINT NOT NULL,
    "orderId" UUID, -- no foreign key: the order belongs to orders and is only displayed
    "adjustmentId" UUID,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "StockMovement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StockAdjustment_companyId_id_key" ON "StockAdjustment"("companyId", "id");

-- CreateIndex
CREATE INDEX "StockMovement_companyId_position_idx" ON "StockMovement"("companyId", "position" DESC);

-- CreateIndex
CREATE INDEX "StockMovement_companyId_variantId_position_idx" ON "StockMovement"("companyId", "variantId", "position" DESC);

-- CreateIndex
CREATE INDEX "StockMovement_companyId_kind_position_idx" ON "StockMovement"("companyId", "kind", "position" DESC);

-- CreateIndex
CREATE INDEX "StockMovement_companyId_adjustmentId_idx" ON "StockMovement"("companyId", "adjustmentId");

-- CreateIndex
CREATE UNIQUE INDEX "StockMovement_companyId_id_key" ON "StockMovement"("companyId", "id");

-- AddForeignKey
ALTER TABLE "StockAdjustment" ADD CONSTRAINT "StockAdjustment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockAdjustment" ADD CONSTRAINT "StockAdjustment_companyId_userId_fkey" FOREIGN KEY ("companyId", "userId") REFERENCES "user"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_companyId_warehouseId_fkey" FOREIGN KEY ("companyId", "warehouseId") REFERENCES "Warehouse"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_companyId_variantId_fkey" FOREIGN KEY ("companyId", "variantId") REFERENCES "ProductVariant"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_companyId_adjustmentId_fkey" FOREIGN KEY ("companyId", "adjustmentId") REFERENCES "StockAdjustment"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_companyId_userId_fkey" FOREIGN KEY ("companyId", "userId") REFERENCES "user"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- Checks
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_kind_check" CHECK (kind IN ('sale', 'cancellation', 'order_edit', 'adjustment', 'count_edit', 'initial_stock'));
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_quantity_check" CHECK (quantity <> 0);
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_resulting_stock_check" CHECK ("resultingStock" >= 0);
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_order_check" CHECK ((kind IN ('sale', 'cancellation', 'order_edit')) = ("orderId" IS NOT NULL));
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_adjustment_check" CHECK ((kind = 'adjustment') = ("adjustmentId" IS NOT NULL));
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_user_check" CHECK (
  (kind = 'sale' AND "userId" IS NULL)
  OR (kind IN ('adjustment', 'count_edit', 'cancellation', 'order_edit') AND "userId" IS NOT NULL)
  OR kind = 'initial_stock');
ALTER TABLE "StockAdjustment" ADD CONSTRAINT "StockAdjustment_note_check" CHECK (note IS NULL OR length(note) BETWEEN 1 AND 500);

-- Tenant isolation, in the same transaction as the tables
ALTER TABLE "StockAdjustment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StockAdjustment" FORCE ROW LEVEL SECURITY;
CREATE POLICY stockadjustment_company_isolation ON "StockAdjustment"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);
ALTER TABLE "StockMovement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StockMovement" FORCE ROW LEVEL SECURITY;
CREATE POLICY stockmovement_company_isolation ON "StockMovement"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

-- Immutability: the app role only reads and inserts. The default privileges of the migration role grant full DML at creation, so take it back;
-- provision-role.sql keeps both tables out of its full-DML grant on every deploy.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'core_app') THEN
    REVOKE ALL ON TABLE "StockMovement", "StockAdjustment" FROM core_app;
    GRANT SELECT, INSERT ON TABLE "StockMovement", "StockAdjustment" TO core_app;
  END IF;
END
$$;

-- Deployment load: one initial stock movement per main-warehouse row with stock, without user, dated now.
INSERT INTO "StockMovement" (id, "companyId", "warehouseId", "variantId", kind, quantity, "resultingStock", "createdAt")
SELECT gen_random_uuid(), s."companyId", s."warehouseId", s."variantId", 'initial_stock', s.quantity, s.quantity, now()
FROM "WarehouseStock" s
JOIN "Warehouse" w ON w.id = s."warehouseId" AND w."companyId" = s."companyId" AND w."isMain"
WHERE s.quantity > 0;

-- For every main-warehouse row the movements add up to its stock.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "WarehouseStock" s
    JOIN "Warehouse" w ON w.id = s."warehouseId" AND w."companyId" = s."companyId" AND w."isMain"
    WHERE s.quantity <> COALESCE((SELECT sum(m.quantity) FROM "StockMovement" m
      WHERE m."companyId" = s."companyId" AND m."warehouseId" = s."warehouseId" AND m."variantId" = s."variantId"), 0)
  ) THEN
    RAISE EXCEPTION 'A main-warehouse stock row does not match its movements after the load';
  END IF;
END
$$;
COMMIT;
