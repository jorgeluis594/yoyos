-- AlterTable
ALTER TABLE "DeliveryOption" ADD COLUMN     "deliveryPayment" TEXT NOT NULL DEFAULT 'prepaid';

-- AlterTable
ALTER TABLE "DeliveryRate" ADD COLUMN     "deliveryPayment" TEXT NOT NULL DEFAULT 'prepaid';

ALTER TABLE "DeliveryOption" ADD CONSTRAINT "DeliveryOption_deliveryPayment_check" CHECK ("deliveryPayment" IN ('prepaid', 'at_destination'));
ALTER TABLE "DeliveryRate" ADD CONSTRAINT "DeliveryRate_deliveryPayment_check" CHECK ("deliveryPayment" IN ('prepaid', 'at_destination'));

-- The order delivery snapshots are parsed strictly: stored rated deliveries record the agreement they were made under.
UPDATE "Order"
SET delivery = jsonb_set(delivery, '{pricing,deliveryPayment}', '"prepaid"')
WHERE jsonb_typeof(delivery -> 'pricing') = 'object';
