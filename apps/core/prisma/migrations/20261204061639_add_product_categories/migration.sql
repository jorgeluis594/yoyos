-- Product categories and their ordered assignment to products. New empty tables: no backfill, no CONCURRENTLY.
-- The composite foreign keys take SHARE ROW EXCLUSIVE on "Company" and "Product"; a long transaction on either would queue
-- every company and product write behind this migration, so the wait is bounded and a timeout fails it cleanly (run it again).
-- The tables are created and RLS-enabled in one transaction because default privileges give core_app access immediately.
BEGIN;
SET LOCAL lock_timeout = '3s';

-- CreateTable
CREATE TABLE "ProductCategory" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "name" VARCHAR(40) NOT NULL,
    "normalizedName" VARCHAR(80) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ProductCategory_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ProductCategory_name_check" CHECK (char_length("name") BETWEEN 1 AND 40),
    CONSTRAINT "ProductCategory_normalizedName_check" CHECK ("normalizedName" <> '')
);

-- CreateTable
CREATE TABLE "ProductCategoryAssignment" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "productId" UUID NOT NULL,
    "categoryId" UUID NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "ProductCategoryAssignment_pkey" PRIMARY KEY ("companyId","productId","position"),
    CONSTRAINT "ProductCategoryAssignment_position_check" CHECK ("position" BETWEEN 0 AND 9)
);

-- CreateIndex
CREATE UNIQUE INDEX "ProductCategory_companyId_id_key" ON "ProductCategory"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ProductCategory_companyId_normalizedName_key" ON "ProductCategory"("companyId", "normalizedName");

-- CreateIndex
CREATE INDEX "ProductCategoryAssignment_companyId_categoryId_productId_idx" ON "ProductCategoryAssignment"("companyId", "categoryId", "productId");

-- CreateIndex
CREATE UNIQUE INDEX "ProductCategoryAssignment_companyId_productId_categoryId_key" ON "ProductCategoryAssignment"("companyId", "productId", "categoryId");

-- AddForeignKey
ALTER TABLE "ProductCategory" ADD CONSTRAINT "ProductCategory_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductCategoryAssignment" ADD CONSTRAINT "ProductCategoryAssignment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductCategoryAssignment" ADD CONSTRAINT "ProductCategoryAssignment_companyId_productId_fkey" FOREIGN KEY ("companyId", "productId") REFERENCES "Product"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductCategoryAssignment" ADD CONSTRAINT "ProductCategoryAssignment_companyId_categoryId_fkey" FOREIGN KEY ("companyId", "categoryId") REFERENCES "ProductCategory"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Tenant isolation
ALTER TABLE "ProductCategory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProductCategory" FORCE ROW LEVEL SECURITY;
CREATE POLICY product_category_company_isolation ON "ProductCategory"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

ALTER TABLE "ProductCategoryAssignment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProductCategoryAssignment" FORCE ROW LEVEL SECURITY;
CREATE POLICY product_category_assignment_company_isolation ON "ProductCategoryAssignment"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);
COMMIT;
