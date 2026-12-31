-- Alone in its file and without a function body: CONCURRENTLY cannot run inside a transaction.
-- Both timeouts are reset because the build waits for every older transaction; an inherited timeout would cancel it and leave an INVALID index.
-- Recovery from a failed build: DROP INDEX CONCURRENTLY IF EXISTS "MessagingConnection_externalNumberId_idx"; prisma migrate resolve --rolled-back <migration>; deploy again.
RESET lock_timeout;
RESET statement_timeout;

-- The search of the holders of a provider number goes across companies.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "MessagingConnection_externalNumberId_idx" ON "MessagingConnection" ("externalNumberId");
