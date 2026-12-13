-- Alone in its file and without a function body: CONCURRENTLY cannot run inside a transaction. The statement is IF NOT EXISTS, so the file can be run again.
-- Both timeouts are reset because the build waits for every older transaction; an inherited timeout would cancel it and leave an INVALID index.
-- Recovery from a failed build: DROP INDEX CONCURRENTLY IF EXISTS "<index>"; prisma migrate resolve --rolled-back <migration>; deploy again.
RESET lock_timeout;
RESET statement_timeout;

-- The first message that reached Yoyos is the earliest chat creation: a top-1 read.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Chat_companyId_createdAt_idx" ON "Chat"("companyId", "createdAt");
