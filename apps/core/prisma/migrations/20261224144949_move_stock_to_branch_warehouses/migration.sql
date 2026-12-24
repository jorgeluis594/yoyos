-- Stock is read and written per warehouse: an order records the warehouse its units left, the view says which warehouse each
-- branch's sales use now, and the main warehouse stops being a mark of the warehouse. One transaction; the column is dropped last.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Fail closed: the tables are FORCE ROW LEVEL SECURITY and this runs with no app.company_id, so a role that does not bypass it
-- would back-fill nothing and the check would pass.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'The migration role must bypass row level security';
  END IF;
END
$$;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "stockWarehouseId" UUID;

-- Every deduction so far left the main warehouse.
UPDATE "Order" o SET "stockWarehouseId" = w.id FROM "Warehouse" w
WHERE o."stockDeducted" AND w."companyId" = o."companyId" AND w."isMain";

-- Verifies the backfill: a deducted order without its warehouse stops the migration.
ALTER TABLE "Order" ADD CONSTRAINT "Order_deducted_has_warehouse" CHECK (NOT "stockDeducted" OR "stockWarehouseId" IS NOT NULL);

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_companyId_stockWarehouseId_fkey" FOREIGN KEY ("companyId", "stockWarehouseId") REFERENCES "Warehouse"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- The warehouse each branch's sales use now: its own with branches and warehouses on, the main branch's with it off. The only SQL
-- that knows the feature. security_invoker keeps the tenant policies for core_app (scripts/provision-role.sql grants it SELECT).
CREATE VIEW "BranchStockWarehouse" WITH (security_invoker = true) AS
SELECT b."companyId", b.id AS "branchId",
  CASE WHEN EXISTS (SELECT 1 FROM "BusinessFeature" f WHERE f."companyId" = b."companyId" AND f.feature = 'branches_and_warehouses')
    THEN b."warehouseId" ELSE m."warehouseId" END AS "warehouseId"
FROM "Branch" b JOIN "Branch" m ON m."companyId" = b."companyId" AND m."isMain";

-- The lookup reads the warehouse of each order; a SQL-language body is not dependency-tracked, so it changes before the column goes.
CREATE OR REPLACE FUNCTION public.list_companies_with_overdue_stock_deductions()
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT DISTINCT o."companyId" FROM public."Order" o
  JOIN public."BranchStockWarehouse" v ON v."companyId" = o."companyId" AND v."branchId" = o."branchId"
  WHERE NOT o.cancelled AND o."deliveryStatus" = 'pending'
    AND ((NOT o."stockDeducted"
      AND (
        (SELECT coalesce(sum(p.amount), 0) FROM public."Payment" p
           WHERE p."companyId" = o."companyId" AND p."orderId" = o.id AND p.status = 'confirmed') >= o.total
        OR EXISTS (SELECT 1 FROM public."Payment" p WHERE p."companyId" = o."companyId" AND p."orderId" = o.id
           AND p.status = 'confirmed' AND p."deductStockIfPartial")
      )
      AND NOT EXISTS (SELECT 1 FROM public."OrderItem" i
           LEFT JOIN public."WarehouseStock" s
             ON s."warehouseId" = v."warehouseId" AND s."variantId" = i."variantId" AND s."companyId" = i."companyId"
           WHERE i."companyId" = o."companyId" AND i."orderId" = o.id AND coalesce(s.quantity, 0) < i.quantity))
    OR (o."stockDeducted"
      AND EXISTS (SELECT 1 FROM public."OrderItem" i
           WHERE i."companyId" = o."companyId" AND i."orderId" = o.id AND i."stockDeductedQuantity" < i.quantity)
      AND NOT EXISTS (SELECT 1 FROM public."OrderItem" i
           LEFT JOIN public."WarehouseStock" s
             ON s."warehouseId" = o."stockWarehouseId" AND s."variantId" = i."variantId" AND s."companyId" = i."companyId"
           WHERE i."companyId" = o."companyId" AND i."orderId" = o.id AND i."stockDeductedQuantity" < i.quantity
             AND coalesce(s.quantity, 0) < i.quantity - i."stockDeductedQuantity")))
$$;

-- Its partial unique index on the main mark goes with it.
ALTER TABLE "Warehouse" DROP COLUMN "isMain";
COMMIT;
