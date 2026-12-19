-- Stock lives in the company's main warehouse: WarehouseStock replaces ProductStock, every row is copied and verified, and the
-- overdue-deduction lookup reads the new table. One transaction; ProductStock is dropped last.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Fail closed: the tables are FORCE ROW LEVEL SECURITY and this runs with no app.company_id, so a role that does not bypass it
-- would copy nothing and the check would pass.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'The migration role must bypass row level security';
  END IF;
END
$$;

-- No write lands between the copy and the drop, and the final DROP never upgrades the lock.
LOCK TABLE "ProductStock" IN ACCESS EXCLUSIVE MODE;

-- A company created by an old replica after the first migration gets its main warehouse before the copy.
INSERT INTO "Warehouse" (id, "companyId", name, "isMain", "createdAt")
SELECT gen_random_uuid(), c.id, 'Principal', true, now() FROM "Company" c
ON CONFLICT DO NOTHING;

-- CreateTable
CREATE TABLE "WarehouseStock" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "warehouseId" UUID NOT NULL,
    "variantId" UUID NOT NULL,
    "quantity" BIGINT NOT NULL,

    CONSTRAINT "WarehouseStock_pkey" PRIMARY KEY ("warehouseId","variantId")
);

-- CreateIndex
CREATE INDEX "WarehouseStock_companyId_variantId_idx" ON "WarehouseStock"("companyId", "variantId");

-- AddForeignKey
ALTER TABLE "WarehouseStock" ADD CONSTRAINT "WarehouseStock_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WarehouseStock" ADD CONSTRAINT "WarehouseStock_companyId_warehouseId_fkey" FOREIGN KEY ("companyId", "warehouseId") REFERENCES "Warehouse"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WarehouseStock" ADD CONSTRAINT "WarehouseStock_companyId_variantId_fkey" FOREIGN KEY ("companyId", "variantId") REFERENCES "ProductVariant"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WarehouseStock" ADD CONSTRAINT "WarehouseStock_quantity_nonnegative" CHECK ("quantity" >= 0);

-- Tenant isolation, in the same transaction as the table
ALTER TABLE "WarehouseStock" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WarehouseStock" FORCE ROW LEVEL SECURITY;
CREATE POLICY warehouse_stock_company_isolation ON "WarehouseStock"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

-- Copy every stock row into its company's main warehouse
INSERT INTO "WarehouseStock" ("companyId", "warehouseId", "variantId", quantity)
SELECT ps."companyId", w.id, ps."variantId", ps.quantity FROM "ProductStock" ps
JOIN "Warehouse" w ON w."companyId" = ps."companyId" AND w."isMain";

-- The copy is verified value by value, in both directions
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "ProductStock" ps
    JOIN "Warehouse" w ON w."companyId" = ps."companyId" AND w."isMain"
    LEFT JOIN "WarehouseStock" ws ON ws."warehouseId" = w.id AND ws."variantId" = ps."variantId"
    WHERE ws.quantity IS DISTINCT FROM ps.quantity
  ) OR EXISTS (SELECT 1 FROM "ProductStock" ps WHERE NOT EXISTS (SELECT 1 FROM "Warehouse" w WHERE w."companyId" = ps."companyId" AND w."isMain")) THEN
    RAISE EXCEPTION 'A stock row was not copied to the main warehouse with the same quantity';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "WarehouseStock" ws
    LEFT JOIN "ProductStock" ps ON ps."companyId" = ws."companyId" AND ps."variantId" = ws."variantId"
    WHERE ps."variantId" IS NULL
  ) THEN
    RAISE EXCEPTION 'A warehouse stock row has no source stock row';
  END IF;
END
$$;

-- The lookup must stop naming ProductStock before the table goes: a SQL-language body is not dependency-tracked.
CREATE OR REPLACE FUNCTION public.list_companies_with_overdue_stock_deductions()
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT DISTINCT o."companyId" FROM public."Order" o
  WHERE NOT o.cancelled AND o."deliveryStatus" = 'pending'
    AND ((NOT o."stockDeducted"
      AND (
        (SELECT coalesce(sum(p.amount), 0) FROM public."Payment" p
           WHERE p."companyId" = o."companyId" AND p."orderId" = o.id AND p.status = 'confirmed') >= o.total
        OR EXISTS (SELECT 1 FROM public."Payment" p WHERE p."companyId" = o."companyId" AND p."orderId" = o.id
           AND p.status = 'confirmed' AND p."deductStockIfPartial")
      )
      AND NOT EXISTS (SELECT 1 FROM public."OrderItem" i
           LEFT JOIN (public."WarehouseStock" s JOIN public."Warehouse" w ON w."companyId" = s."companyId" AND w.id = s."warehouseId" AND w."isMain")
             ON s."variantId" = i."variantId" AND s."companyId" = i."companyId"
           WHERE i."companyId" = o."companyId" AND i."orderId" = o.id AND coalesce(s.quantity, 0) < i.quantity))
    OR (o."stockDeducted"
      AND EXISTS (SELECT 1 FROM public."OrderItem" i
           LEFT JOIN (public."WarehouseStock" s JOIN public."Warehouse" w ON w."companyId" = s."companyId" AND w.id = s."warehouseId" AND w."isMain")
             ON s."variantId" = i."variantId" AND s."companyId" = i."companyId"
           WHERE i."companyId" = o."companyId" AND i."orderId" = o.id AND i."stockDeductedQuantity" < i.quantity)
      AND NOT EXISTS (SELECT 1 FROM public."OrderItem" i
           LEFT JOIN (public."WarehouseStock" s JOIN public."Warehouse" w ON w."companyId" = s."companyId" AND w.id = s."warehouseId" AND w."isMain")
             ON s."variantId" = i."variantId" AND s."companyId" = i."companyId"
           WHERE i."companyId" = o."companyId" AND i."orderId" = o.id AND i."stockDeductedQuantity" < i.quantity
             AND coalesce(s.quantity, 0) < i.quantity - i."stockDeductedQuantity")))
$$;

-- Last statement: nothing reads or writes ProductStock any more
DROP TABLE "ProductStock";
COMMIT;
