-- Branches: every company gets a main branch «Principal» on its main warehouse, its orders, register and sellers go to it, and the
-- register stops being «main» by itself. One transaction, in one release: there are no customers yet, so constraints are added directly.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Fail closed: the tables are FORCE ROW LEVEL SECURITY and this runs with no app.company_id, so a role that does not bypass it
-- would back-fill nothing and pass.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'The migration role must bypass row level security';
  END IF;
END
$$;

-- CreateTable
CREATE TABLE "Branch" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "name" VARCHAR(60) NOT NULL,
    "nameKey" TEXT NOT NULL,
    "address" VARCHAR(200),
    "phone" VARCHAR(30),
    "warehouseId" UUID NOT NULL,
    "isMain" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Branch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BranchAssignment" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "userId" TEXT NOT NULL,
    "branchId" UUID NOT NULL,

    CONSTRAINT "BranchAssignment_pkey" PRIMARY KEY ("companyId","userId","branchId")
);

-- CreateTable
CREATE TABLE "WarehouseAssignment" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "userId" TEXT NOT NULL,
    "warehouseId" UUID NOT NULL,

    CONSTRAINT "WarehouseAssignment_pkey" PRIMARY KEY ("companyId","userId","warehouseId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Branch_companyId_id_key" ON "Branch"("companyId", "id");
CREATE UNIQUE INDEX "Branch_companyId_nameKey_key" ON "Branch"("companyId", "nameKey");
-- At most one main branch per company; Prisma cannot declare the WHERE.
CREATE UNIQUE INDEX "Branch_companyId_main_key" ON "Branch"("companyId") WHERE "isMain";

-- AddForeignKey
ALTER TABLE "Branch" ADD CONSTRAINT "Branch_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Branch" ADD CONSTRAINT "Branch_companyId_warehouseId_fkey" FOREIGN KEY ("companyId", "warehouseId") REFERENCES "Warehouse"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "BranchAssignment" ADD CONSTRAINT "BranchAssignment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BranchAssignment" ADD CONSTRAINT "BranchAssignment_companyId_userId_fkey" FOREIGN KEY ("companyId", "userId") REFERENCES "user"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "BranchAssignment" ADD CONSTRAINT "BranchAssignment_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "WarehouseAssignment" ADD CONSTRAINT "WarehouseAssignment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WarehouseAssignment" ADD CONSTRAINT "WarehouseAssignment_companyId_userId_fkey" FOREIGN KEY ("companyId", "userId") REFERENCES "user"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "WarehouseAssignment" ADD CONSTRAINT "WarehouseAssignment_companyId_warehouseId_fkey" FOREIGN KEY ("companyId", "warehouseId") REFERENCES "Warehouse"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- Tenant isolation, in the same transaction as the tables
ALTER TABLE "Branch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Branch" FORCE ROW LEVEL SECURITY;
CREATE POLICY branch_company_isolation ON "Branch"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);
ALTER TABLE "BranchAssignment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BranchAssignment" FORCE ROW LEVEL SECURITY;
CREATE POLICY branch_assignment_company_isolation ON "BranchAssignment"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);
ALTER TABLE "WarehouseAssignment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WarehouseAssignment" FORCE ROW LEVEL SECURITY;
CREATE POLICY warehouse_assignment_company_isolation ON "WarehouseAssignment"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

-- AlterTable
ALTER TABLE "TeamInvitation" ADD COLUMN "branchIds" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
ADD COLUMN "warehouseIds" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];

-- Warehouses: the new mark stays optional for the inserts of the stock code until it goes, and each gets the key of its name.
ALTER TABLE "Warehouse" ALTER COLUMN "isMain" SET DEFAULT false, ADD COLUMN "nameKey" TEXT;
-- The only warehouses that exist are the main ones, named «Principal».
UPDATE "Warehouse" SET "nameKey" = lower(regexp_replace(name, '\s', '', 'g'));
-- A company created by an old replica, or one whose job has not run, gets its warehouse before its branch.
INSERT INTO "Warehouse" (id, "companyId", name, "nameKey", "isMain", "createdAt")
SELECT gen_random_uuid(), c.id, 'Principal', 'principal', true, now() FROM "Company" c
WHERE NOT EXISTS (SELECT 1 FROM "Warehouse" w WHERE w."companyId" = c.id AND w."isMain");
ALTER TABLE "Warehouse" ALTER COLUMN "nameKey" SET NOT NULL;
CREATE UNIQUE INDEX "Warehouse_companyId_nameKey_key" ON "Warehouse"("companyId", "nameKey");

INSERT INTO "Branch" (id, "companyId", name, "nameKey", "warehouseId", "isMain")
SELECT gen_random_uuid(), w."companyId", 'Principal', 'principal', w.id, true FROM "Warehouse" w WHERE w."isMain";

-- The register of the company is the register of its main branch.
ALTER TABLE "CashRegister" ADD COLUMN "branchId" UUID;
UPDATE "CashRegister" r SET "branchId" = b.id FROM "Branch" b WHERE b."companyId" = r."companyId" AND b."isMain";
-- Dropping the column drops its partial unique index too.
ALTER TABLE "CashRegister" ALTER COLUMN "branchId" SET NOT NULL, DROP COLUMN "isMain";
CREATE UNIQUE INDEX "CashRegister_companyId_branchId_key" ON "CashRegister"("companyId", "branchId");
ALTER TABLE "CashRegister" ADD CONSTRAINT "CashRegister_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "Order" ADD COLUMN "branchId" UUID;
UPDATE "Order" o SET "branchId" = b.id FROM "Branch" b WHERE b."companyId" = o."companyId" AND b."isMain";
ALTER TABLE "Order" ALTER COLUMN "branchId" SET NOT NULL;
ALTER TABLE "Order" ADD CONSTRAINT "Order_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- Every seller, deactivated ones included, was already selling in what is now the main branch.
INSERT INTO "BranchAssignment" ("companyId", "userId", "branchId")
SELECT u."companyId", u.id, b.id FROM "user" u
JOIN "Branch" b ON b."companyId" = u."companyId" AND b."isMain"
WHERE u."companyRole" = 'seller';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Company" c WHERE NOT EXISTS (SELECT 1 FROM "Branch" b WHERE b."companyId" = c.id AND b."isMain")) THEN
    RAISE EXCEPTION 'A company has no main branch after the backfill';
  END IF;
END
$$;
COMMIT;
