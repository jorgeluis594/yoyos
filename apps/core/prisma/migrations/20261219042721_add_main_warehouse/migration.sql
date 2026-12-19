-- Every company gets one main warehouse: the table, the one-main-per-company index, tenant isolation and a backfill of the existing companies.
-- The Company table holds one row per store, so table, backfill and check share one short transaction.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- Fail closed: Warehouse is FORCE ROW LEVEL SECURITY and this runs with no app.company_id, so a role that does not bypass it
-- would see no company, back-fill nothing and pass.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'The migration role must bypass row level security';
  END IF;
END
$$;

-- CreateTable
CREATE TABLE "Warehouse" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "name" VARCHAR(60) NOT NULL,
    "isMain" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Warehouse_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Warehouse_companyId_id_key" ON "Warehouse"("companyId", "id");
-- At most one main warehouse per company; the insert of the main warehouse conflicts on it.
CREATE UNIQUE INDEX "Warehouse_companyId_main_key" ON "Warehouse"("companyId") WHERE "isMain";

-- AddForeignKey
ALTER TABLE "Warehouse" ADD CONSTRAINT "Warehouse_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant isolation, in the same transaction as the table
ALTER TABLE "Warehouse" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Warehouse" FORCE ROW LEVEL SECURITY;
CREATE POLICY warehouse_company_isolation ON "Warehouse"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

-- Backfill: the main warehouse of every existing company
INSERT INTO "Warehouse" (id, "companyId", name, "isMain", "createdAt")
SELECT gen_random_uuid(), c.id, 'Principal', true, now() FROM "Company" c
ON CONFLICT DO NOTHING;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Company" c WHERE NOT EXISTS (SELECT 1 FROM "Warehouse" w WHERE w."companyId" = c.id AND w."isMain")) THEN
    RAISE EXCEPTION 'A company has no main warehouse after the backfill';
  END IF;
END
$$;
COMMIT;
