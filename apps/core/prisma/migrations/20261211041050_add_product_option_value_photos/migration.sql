BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- CreateTable
CREATE TABLE "ProductOptionValuePhoto" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "productId" UUID NOT NULL,
    "optionId" UUID NOT NULL,
    "valueId" UUID NOT NULL,
    "imageId" UUID NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "ProductOptionValuePhoto_pkey" PRIMARY KEY ("companyId","valueId","position"),
    CONSTRAINT "ProductOptionValuePhoto_position_valid" CHECK ("position" BETWEEN 0 AND 7)
);

-- CreateIndex
CREATE INDEX "ProductOptionValuePhoto_companyId_imageId_idx" ON "ProductOptionValuePhoto"("companyId", "imageId");

-- CreateIndex
CREATE UNIQUE INDEX "ProductOptionValuePhoto_companyId_productId_imageId_key" ON "ProductOptionValuePhoto"("companyId", "productId", "imageId");

-- AddForeignKey
ALTER TABLE "ProductOptionValuePhoto" ADD CONSTRAINT "ProductOptionValuePhoto_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductOptionValuePhoto" ADD CONSTRAINT "ProductOptionValuePhoto_companyId_productId_fkey" FOREIGN KEY ("companyId", "productId") REFERENCES "Product"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductOptionValuePhoto" ADD CONSTRAINT "ProductOptionValuePhoto_companyId_optionId_valueId_fkey" FOREIGN KEY ("companyId", "optionId", "valueId") REFERENCES "ProductOptionValue"("companyId", "optionId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductOptionValuePhoto" ADD CONSTRAINT "ProductOptionValuePhoto_companyId_imageId_fkey" FOREIGN KEY ("companyId", "imageId") REFERENCES "Image"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row level security, in the same transaction as the table
ALTER TABLE "ProductOptionValuePhoto" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProductOptionValuePhoto" FORCE ROW LEVEL SECURITY;
CREATE POLICY product_option_value_photo_company_isolation ON "ProductOptionValuePhoto"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

COMMIT;
