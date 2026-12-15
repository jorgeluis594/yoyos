-- A home or agency option paid at destination may have no price: the option, the rate and the order cost accept NULL ("no price agreed", never 0).
-- Only development and demo data exists, so the checks validate under a bounded lock wait.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- AlterTable
ALTER TABLE "DeliveryOption" ALTER COLUMN "priceAmount" DROP NOT NULL;

-- AlterTable
ALTER TABLE "DeliveryRate" ALTER COLUMN "priceAmount" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Order" ALTER COLUMN "deliveryCost" DROP NOT NULL;

-- The existing *_price_check keep validating a price when there is one (a NULL passes them).
ALTER TABLE "DeliveryOption" ADD CONSTRAINT "DeliveryOption_price_required" CHECK ("priceAmount" IS NOT NULL OR "deliveryPayment" = 'at_destination');
ALTER TABLE "DeliveryRate" ADD CONSTRAINT "DeliveryRate_price_required" CHECK ("priceAmount" IS NOT NULL OR "deliveryPayment" = 'at_destination');

-- A comparison with NULL passes a CHECK, so a charge needs an explicit cost.
ALTER TABLE "Order" DROP CONSTRAINT "Order_delivery_amounts_valid";
ALTER TABLE "Order" ADD CONSTRAINT "Order_delivery_amounts_valid" CHECK (("deliveryCost" IS NULL OR "deliveryCost" >= 0) AND "deliveryCharge" >= 0 AND "extraFeeCharge" >= 0 AND ("deliveryCharge" = 0 OR ("deliveryCost" IS NOT NULL AND "deliveryCharge" = "deliveryCost")) AND "total" = "itemsTotal" + "deliveryCharge" + "extraFeeCharge");

-- A null cost only on a rated snapshot paid at destination. No delivery and store pickup carry no pricing, so
-- the comparison is NULL there and a CHECK accepts NULL: COALESCE turns it into false.
ALTER TABLE "Order" ADD CONSTRAINT "Order_delivery_cost_presence" CHECK ("deliveryCost" IS NOT NULL OR COALESCE("delivery" -> 'pricing' ->> 'deliveryPayment' = 'at_destination', false));

COMMIT;
