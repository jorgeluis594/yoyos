-- Alone in its file and without a function body: CONCURRENTLY cannot run inside a transaction. The statement is IF NOT EXISTS, so the file can be run again.
-- Both timeouts are reset because the build waits for every older transaction; an inherited timeout would cancel it and leave an INVALID index.
-- Recovery from a failed build: DROP INDEX CONCURRENTLY IF EXISTS "<index>"; prisma migrate resolve --rolled-back <migration>; deploy again.
RESET lock_timeout;
RESET statement_timeout;

-- New chats per week: the chats whose first incoming message falls in a range.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Chat_companyId_firstIncomingAt_idx" ON "Chat"("companyId", "firstIncomingAt");
