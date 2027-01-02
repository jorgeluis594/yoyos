-- Validation scans the existing rows without blocking writes.
-- Recovery from a timeout: prisma migrate resolve --rolled-back <migration>; deploy again.
SET lock_timeout = '3s';

ALTER TABLE "Order" VALIDATE CONSTRAINT "Order_voucher_check";
ALTER TABLE "Order" VALIDATE CONSTRAINT "Order_voucherCourierId_fkey";

RESET lock_timeout;
