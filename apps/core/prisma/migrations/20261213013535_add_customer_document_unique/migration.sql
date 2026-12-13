-- Alone in its file and without a function body: CONCURRENTLY cannot run inside a transaction.
-- Both timeouts are reset because the build waits for every older transaction; an inherited timeout would cancel it and leave an INVALID index.
-- Recovery from a failed build: DROP INDEX CONCURRENTLY IF EXISTS "Customer_companyId_documentType_documentNumber_key"; prisma migrate resolve --rolled-back <migration>; deploy again.
-- IF NOT EXISTS keeps an INVALID index left by a failed build and the planner ignores it: check pg_index.indisvalid after deploying.
RESET lock_timeout;
RESET statement_timeout;

-- One customer per personal document in a company. Every existing row has a NULL document, and NULLs are distinct, so the build cannot fail on duplicates.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "Customer_companyId_documentType_documentNumber_key" ON "Customer" ("companyId", "documentType", "documentNumber");
