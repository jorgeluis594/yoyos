-- Alone in its file and without a function body: CONCURRENTLY cannot run inside a transaction.
-- Both timeouts are reset because the build waits for every older transaction; an inherited timeout would cancel it and leave an INVALID index.
-- Recovery from a failed build: DROP INDEX CONCURRENTLY IF EXISTS "BuyerReply_companyId_messageId_key"; prisma migrate resolve --rolled-back <migration>; deploy again.
RESET lock_timeout;
RESET statement_timeout;

-- A buyer message never has two answers. It takes over from the primary key, which moves to the id in the next migration.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "BuyerReply_companyId_messageId_key"
  ON "BuyerReply" ("companyId", "messageId");
