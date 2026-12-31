-- Alone in its file and without a function body: CONCURRENTLY cannot run inside a transaction.
-- Both timeouts are reset because the build waits for every older transaction; an inherited timeout would cancel it and leave an INVALID index.
-- Recovery from a failed build: DROP INDEX CONCURRENTLY IF EXISTS "ChatMessage_unpublished_idx"; prisma migrate resolve --rolled-back <migration>; deploy again.
RESET lock_timeout;
RESET statement_timeout;

-- The new messages of a chat that are not published yet, in the order they were received.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ChatMessage_unpublished_idx"
  ON "ChatMessage" ("companyId", "chatId", "receivedAt") WHERE "eventDispatchedAt" IS NULL AND NOT "fromHistory";
