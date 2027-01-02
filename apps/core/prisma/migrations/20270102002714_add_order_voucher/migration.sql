-- The voucher that marked an order as sent: the courier and the number come together, and only the reader of vouchers fills them.
-- Both constraints are added NOT VALID and validated by the next migration; the indexes are built by the ones after it.
-- It alters one existing table, in its own short transaction with a bounded wait.
-- Recovery from a timeout: prisma migrate resolve --rolled-back <migration>; deploy again.
BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE "Order" ADD COLUMN "voucherCourierId" UUID,
  ADD COLUMN "voucherNumber" VARCHAR(40);
ALTER TABLE "Order" ADD CONSTRAINT "Order_voucher_check" CHECK (("voucherCourierId" IS NULL) = ("voucherNumber" IS NULL)) NOT VALID;
ALTER TABLE "Order" ADD CONSTRAINT "Order_voucherCourierId_fkey" FOREIGN KEY ("voucherCourierId") REFERENCES "Courier"("id") ON DELETE RESTRICT ON UPDATE NO ACTION NOT VALID;
COMMIT;
