-- Alone in its file and without a function body: CONCURRENTLY cannot run inside a transaction.
-- Both timeouts are reset because the build waits for every older transaction; an inherited timeout would cancel it and leave an INVALID index.
-- Recovery from a failed build: DROP INDEX CONCURRENTLY IF EXISTS "Chat_companyId_lastActivityAt_id_idx"; prisma migrate resolve --rolled-back <migration>; deploy again.
RESET lock_timeout;
RESET statement_timeout;

-- The list of the inbox, newest first.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Chat_companyId_lastActivityAt_id_idx" ON "Chat" ("companyId", "lastActivityAt" DESC, "id");
