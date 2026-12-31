-- Alone in its file and without a function body: CONCURRENTLY cannot run inside a transaction.
-- Both timeouts are reset because the build waits for every older transaction; an inherited timeout would cancel it and leave an INVALID index.
-- Recovery from a failed build: DROP INDEX CONCURRENTLY IF EXISTS "Contact_companyId_externalStorePhone_externalUserId_key"; prisma migrate resolve --rolled-back <migration>; deploy again.
RESET lock_timeout;
RESET statement_timeout;

-- One contact per person the provider knows, within the store number they wrote to.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "Contact_companyId_externalStorePhone_externalUserId_key"
  ON "Contact" ("companyId", "externalStorePhone", "externalUserId");
