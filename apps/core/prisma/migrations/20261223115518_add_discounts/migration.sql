-- Discounts: product promotions, free delivery, the sellers' cap and what an order stores of them. Only new tables, new nullable or
-- defaulted columns (no rewrite) and replaced checks; no row is converted. The new tables are created and RLS-enabled in one
-- transaction because default privileges give core_app access immediately. The new checks on existing tables enter NOT VALID and are
-- validated in a second transaction, which does not block writes. Both transactions bound their lock wait to 5 s.
-- Recovery:
-- - The first transaction fails: nothing was applied. Run `prisma migrate resolve --rolled-back 20261223115518_add_discounts`,
--   then deploy again.
-- - The second transaction fails: the first is committed. Run the whole second transaction by hand, then
--   `prisma migrate resolve --applied 20261223115518_add_discounts`.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "deliveryZoneId" UUID,
ADD COLUMN     "discount" JSONB,
ADD COLUMN     "discountAmount" DECIMAL(15,2) NOT NULL DEFAULT 0,
ADD COLUMN     "freeDelivery" JSONB;

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "discounts" JSONB,
ADD COLUMN     "orderDiscountShare" DECIMAL(15,2) NOT NULL DEFAULT 0,
ADD COLUMN     "regularUnitPrice" DECIMAL(11,2);

-- AlterTable
ALTER TABLE "OrderMessage" ADD COLUMN     "discountsBefore" JSONB;

-- CreateTable
CREATE TABLE "ProductPromotion" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "name" VARCHAR(60) NOT NULL,
    "percent" INTEGER,
    "amount" DECIMAL(11,2),
    "currency" TEXT NOT NULL,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE NOT NULL,
    "switchedOff" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ProductPromotion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductPromotionProduct" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "promotionId" UUID NOT NULL,
    "productId" UUID NOT NULL,

    CONSTRAINT "ProductPromotionProduct_pkey" PRIMARY KEY ("companyId","promotionId","productId")
);

-- CreateTable
CREATE TABLE "FreeDelivery" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "name" VARCHAR(60) NOT NULL,
    "minimum" DECIMAL(11,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "allZones" BOOLEAN NOT NULL,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE,
    "switchedOff" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "FreeDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FreeDeliveryZone" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "freeDeliveryId" UUID NOT NULL,
    "zoneId" UUID NOT NULL,

    CONSTRAINT "FreeDeliveryZone_pkey" PRIMARY KEY ("companyId","freeDeliveryId","zoneId")
);

-- CreateTable
CREATE TABLE "SellerDiscountCap" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "percent" INTEGER,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "SellerDiscountCap_pkey" PRIMARY KEY ("companyId")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProductPromotion_companyId_id_key" ON "ProductPromotion"("companyId", "id");

-- CreateIndex
CREATE INDEX "ProductPromotionProduct_companyId_productId_idx" ON "ProductPromotionProduct"("companyId", "productId");

-- CreateIndex
CREATE UNIQUE INDEX "FreeDelivery_companyId_id_key" ON "FreeDelivery"("companyId", "id");

-- CreateIndex
CREATE INDEX "FreeDeliveryZone_companyId_zoneId_idx" ON "FreeDeliveryZone"("companyId", "zoneId");

-- AddForeignKey
ALTER TABLE "ProductPromotion" ADD CONSTRAINT "ProductPromotion_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductPromotionProduct" ADD CONSTRAINT "ProductPromotionProduct_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductPromotionProduct" ADD CONSTRAINT "ProductPromotionProduct_companyId_promotionId_fkey" FOREIGN KEY ("companyId", "promotionId") REFERENCES "ProductPromotion"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductPromotionProduct" ADD CONSTRAINT "ProductPromotionProduct_companyId_productId_fkey" FOREIGN KEY ("companyId", "productId") REFERENCES "Product"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FreeDelivery" ADD CONSTRAINT "FreeDelivery_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FreeDeliveryZone" ADD CONSTRAINT "FreeDeliveryZone_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FreeDeliveryZone" ADD CONSTRAINT "FreeDeliveryZone_companyId_freeDeliveryId_fkey" FOREIGN KEY ("companyId", "freeDeliveryId") REFERENCES "FreeDelivery"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FreeDeliveryZone" ADD CONSTRAINT "FreeDeliveryZone_companyId_zoneId_fkey" FOREIGN KEY ("companyId", "zoneId") REFERENCES "DeliveryZone"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SellerDiscountCap" ADD CONSTRAINT "SellerDiscountCap_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Checks of the new tables
ALTER TABLE "ProductPromotion" ADD CONSTRAINT "ProductPromotion_value_check"
  CHECK (("percent" IS NULL) <> ("amount" IS NULL) AND ("percent" IS NULL OR "percent" BETWEEN 1 AND 99) AND ("amount" IS NULL OR "amount" > 0));
ALTER TABLE "ProductPromotion" ADD CONSTRAINT "ProductPromotion_period_check" CHECK ("endsOn" >= "startsOn");
ALTER TABLE "FreeDelivery" ADD CONSTRAINT "FreeDelivery_minimum_check" CHECK ("minimum" > 0);
ALTER TABLE "FreeDelivery" ADD CONSTRAINT "FreeDelivery_period_check" CHECK ("endsOn" IS NULL OR "endsOn" >= "startsOn");
ALTER TABLE "SellerDiscountCap" ADD CONSTRAINT "SellerDiscountCap_percent_check" CHECK ("percent" BETWEEN 1 AND 100);

-- Tenant isolation
ALTER TABLE "ProductPromotion" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProductPromotion" FORCE ROW LEVEL SECURITY;
CREATE POLICY product_promotion_company_isolation ON "ProductPromotion"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);
ALTER TABLE "ProductPromotionProduct" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProductPromotionProduct" FORCE ROW LEVEL SECURITY;
CREATE POLICY product_promotion_product_company_isolation ON "ProductPromotionProduct"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);
ALTER TABLE "FreeDelivery" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FreeDelivery" FORCE ROW LEVEL SECURITY;
CREATE POLICY free_delivery_company_isolation ON "FreeDelivery"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);
ALTER TABLE "FreeDeliveryZone" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FreeDeliveryZone" FORCE ROW LEVEL SECURITY;
CREATE POLICY free_delivery_zone_company_isolation ON "FreeDeliveryZone"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);
ALTER TABLE "SellerDiscountCap" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SellerDiscountCap" FORCE ROW LEVEL SECURITY;
CREATE POLICY seller_discount_cap_company_isolation ON "SellerDiscountCap"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

-- A line may now cost 0.00 (100 % off), never more than its regular price, and its share of the order discount fits in its subtotal.
ALTER TABLE "OrderItem" DROP CONSTRAINT "OrderItem_unit_price_positive";
ALTER TABLE "OrderItem" DROP CONSTRAINT "OrderItem_subtotal_positive";
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_unit_price_not_negative" CHECK ("unitPrice" >= 0) NOT VALID;
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_subtotal_not_negative" CHECK ("subtotal" >= 0) NOT VALID;
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_regularUnitPrice_check"
  CHECK ("regularUnitPrice" IS NULL OR ("regularUnitPrice" > 0 AND "regularUnitPrice" >= "unitPrice")) NOT VALID;
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_orderDiscountShare_check" CHECK ("orderDiscountShare" BETWEEN 0 AND "subtotal") NOT VALID;

-- The products always charge something after the order discount; the discount is stored exactly when it takes something off; a
-- given delivery is charged nothing and had a cost; the total subtracts the order discount.
ALTER TABLE "Order" DROP CONSTRAINT "Order_items_total_positive";
ALTER TABLE "Order" ADD CONSTRAINT "Order_discount_amount_valid" CHECK ("discountAmount" >= 0 AND "itemsTotal" > "discountAmount") NOT VALID;
ALTER TABLE "Order" ADD CONSTRAINT "Order_discount_presence" CHECK (("discount" IS NULL) = ("discountAmount" = 0)) NOT VALID;
ALTER TABLE "Order" ADD CONSTRAINT "Order_free_delivery_valid"
  CHECK ("freeDelivery" IS NULL OR ("deliveryCharge" = 0 AND "deliveryCost" IS NOT NULL AND "deliveryCost" > 0)) NOT VALID;
ALTER TABLE "Order" DROP CONSTRAINT "Order_delivery_amounts_valid";
ALTER TABLE "Order" ADD CONSTRAINT "Order_delivery_amounts_valid" CHECK (("deliveryCost" IS NULL OR "deliveryCost" >= 0) AND "deliveryCharge" >= 0 AND "extraFeeCharge" >= 0 AND ("deliveryCharge" = 0 OR ("deliveryCost" IS NOT NULL AND "deliveryCharge" = "deliveryCost")) AND "total" = "itemsTotal" - "discountAmount" + "deliveryCharge" + "extraFeeCharge") NOT VALID;
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE "OrderItem" VALIDATE CONSTRAINT "OrderItem_unit_price_not_negative";
ALTER TABLE "OrderItem" VALIDATE CONSTRAINT "OrderItem_subtotal_not_negative";
ALTER TABLE "OrderItem" VALIDATE CONSTRAINT "OrderItem_regularUnitPrice_check";
ALTER TABLE "OrderItem" VALIDATE CONSTRAINT "OrderItem_orderDiscountShare_check";
ALTER TABLE "Order" VALIDATE CONSTRAINT "Order_discount_amount_valid";
ALTER TABLE "Order" VALIDATE CONSTRAINT "Order_discount_presence";
ALTER TABLE "Order" VALIDATE CONSTRAINT "Order_free_delivery_valid";
ALTER TABLE "Order" VALIDATE CONSTRAINT "Order_delivery_amounts_valid";
COMMIT;
