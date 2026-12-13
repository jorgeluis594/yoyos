-- Volume prices (tiers) per variant, one row per tier. New empty table: no backfill, no CONCURRENTLY.
-- CREATE TABLE ... REFERENCES takes SHARE ROW EXCLUSIVE on "ProductVariant" and "Company"; a long transaction on either would
-- queue every variant and company write behind this migration, so the wait is bounded and a timeout fails it cleanly (run it again).
-- The table is created and RLS-enabled in one transaction because default privileges give core_app access immediately.
BEGIN;
SET LOCAL lock_timeout = '3s';

-- CreateTable
CREATE TABLE "ProductVariantVolumePrice" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "productId" UUID NOT NULL,
    "variantId" UUID NOT NULL,
    "minQuantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL(11,2) NOT NULL,

    CONSTRAINT "ProductVariantVolumePrice_pkey" PRIMARY KEY ("companyId","variantId","minQuantity"),
    CONSTRAINT "ProductVariantVolumePrice_minQuantity_check" CHECK ("minQuantity" BETWEEN 2 AND 9999),
    CONSTRAINT "ProductVariantVolumePrice_unitPrice_check" CHECK ("unitPrice" > 0)
);

-- CreateIndex
CREATE INDEX "ProductVariantVolumePrice_companyId_productId_idx" ON "ProductVariantVolumePrice"("companyId", "productId");

-- AddForeignKey
ALTER TABLE "ProductVariantVolumePrice" ADD CONSTRAINT "ProductVariantVolumePrice_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductVariantVolumePrice" ADD CONSTRAINT "ProductVariantVolumePrice_companyId_productId_variantId_fkey" FOREIGN KEY ("companyId", "productId", "variantId") REFERENCES "ProductVariant"("companyId", "productId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Tenant isolation
ALTER TABLE "ProductVariantVolumePrice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProductVariantVolumePrice" FORCE ROW LEVEL SECURITY;
CREATE POLICY product_variant_volume_price_company_isolation ON "ProductVariantVolumePrice"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);
COMMIT;
