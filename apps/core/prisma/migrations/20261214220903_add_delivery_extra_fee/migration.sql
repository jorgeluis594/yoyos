-- Extra fee on delivery options: an optional named amount with its own payment agreement, copied into rates and, as the part the store collects, into Order.extraFeeCharge.
-- Only development and demo data exists, so the checks validate under a bounded lock wait and the snapshot update touches few rows.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- AlterTable
ALTER TABLE "DeliveryRate" ADD COLUMN     "extraFeeAmount" DECIMAL(15,2),
ADD COLUMN     "extraFeeName" VARCHAR(40),
ADD COLUMN     "extraFeePayment" TEXT;

-- AlterTable
ALTER TABLE "DeliveryOption" ADD COLUMN     "extraFeeAmount" DECIMAL(15,2),
ADD COLUMN     "extraFeeName" VARCHAR(40),
ADD COLUMN     "extraFeePayment" TEXT;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "extraFeeCharge" DECIMAL(15,2) NOT NULL DEFAULT 0;

ALTER TABLE "DeliveryOption" ADD CONSTRAINT "DeliveryOption_extraFee_valid" CHECK (
  ("extraFeeName" IS NULL AND "extraFeeAmount" IS NULL AND "extraFeePayment" IS NULL) OR
  ("extraFeeName" IS NOT NULL AND "extraFeeAmount" IS NOT NULL AND "extraFeePayment" IS NOT NULL
    AND "extraFeeAmount" > 0 AND "extraFeePayment" IN ('prepaid', 'at_destination') AND btrim("extraFeeName") <> ''));
ALTER TABLE "DeliveryRate" ADD CONSTRAINT "DeliveryRate_extraFee_valid" CHECK (
  ("extraFeeName" IS NULL AND "extraFeeAmount" IS NULL AND "extraFeePayment" IS NULL) OR
  ("extraFeeName" IS NOT NULL AND "extraFeeAmount" IS NOT NULL AND "extraFeePayment" IS NOT NULL
    AND "extraFeeAmount" > 0 AND "extraFeePayment" IN ('prepaid', 'at_destination') AND btrim("extraFeeName") <> ''));

-- The total now adds the fee the store collects.
ALTER TABLE "Order" DROP CONSTRAINT "Order_delivery_amounts_valid";
ALTER TABLE "Order" ADD CONSTRAINT "Order_delivery_amounts_valid" CHECK ("deliveryCost" >= 0 AND "deliveryCharge" >= 0 AND "extraFeeCharge" >= 0 AND ("deliveryCharge" = 0 OR "deliveryCharge" = "deliveryCost") AND "total" = "itemsTotal" + "deliveryCharge" + "extraFeeCharge");

-- The order delivery snapshots are parsed strictly: stored rated deliveries record that they carry no fee.
UPDATE "Order"
SET delivery = jsonb_set(delivery, '{pricing,extraFee}', 'null')
WHERE jsonb_typeof(delivery -> 'pricing') = 'object';

COMMIT;
