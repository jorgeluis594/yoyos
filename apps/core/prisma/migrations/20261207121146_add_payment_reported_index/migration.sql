-- Alone in its file and without a function body: CONCURRENTLY cannot run inside a transaction.
-- Both timeouts are reset because the build waits for every older transaction; an inherited timeout would cancel it and leave an INVALID index.
-- Recovery from a failed build: DROP INDEX CONCURRENTLY IF EXISTS "Payment_companyId_reported_idx"; prisma migrate resolve --rolled-back <migration>; deploy again.
RESET lock_timeout;
RESET statement_timeout;

-- Matching reads the few pending reports of a company instead of its whole payment history. Not expressible in schema.prisma (WHERE),
-- which declares a plain index on the same name, like Payment_companyId_orderId_covering_idx.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Payment_companyId_reported_idx" ON "Payment" ("companyId") WHERE status = 'reported';
