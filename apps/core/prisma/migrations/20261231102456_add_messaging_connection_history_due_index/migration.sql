-- Alone in its file and without a function body: CONCURRENTLY cannot run inside a transaction.
-- Both timeouts are reset because the build waits for every older transaction; an inherited timeout would cancel it and leave an INVALID index.
-- Recovery from a failed build: DROP INDEX CONCURRENTLY IF EXISTS "MessagingConnection_historyRequestDueAt_idx"; prisma migrate resolve --rolled-back <migration>; deploy again.
RESET lock_timeout;
RESET statement_timeout;

-- The minute job lists the connections that still have something to ask for.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "MessagingConnection_historyRequestDueAt_idx"
  ON "MessagingConnection" ("historyRequestDueAt") WHERE "historyRequestDueAt" IS NOT NULL;
