-- Alone in its file and without a function body: CONCURRENTLY cannot run inside a transaction.
-- Both timeouts are reset because the build waits for every older transaction; an inherited timeout would cancel it and leave an INVALID index.
-- Recovery from a failed build: DROP INDEX CONCURRENTLY IF EXISTS "Order_companyId_voucherCourierId_voucherNumber_key"; prisma migrate resolve --rolled-back <migration>; deploy again.
RESET lock_timeout;
RESET statement_timeout;

-- One voucher ships one order.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "Order_companyId_voucherCourierId_voucherNumber_key"
  ON "Order" ("companyId", "voucherCourierId", "voucherNumber") WHERE "voucherNumber" IS NOT NULL;
