-- Alone in its file and without a function body: CONCURRENTLY cannot run inside a transaction.
-- Both timeouts are reset because the build waits for every older transaction; an inherited timeout would cancel it and leave an INVALID index.
-- Recovery from a failed build: DROP INDEX CONCURRENTLY IF EXISTS "ChatMessage_companyId_chatId_pairedMessageId_key"; prisma migrate resolve --rolled-back <migration>; deploy again.
RESET lock_timeout;
RESET statement_timeout;

-- The other way's identifier of a message belongs to one row of its chat.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "ChatMessage_companyId_chatId_pairedMessageId_key"
  ON "ChatMessage" ("companyId", "chatId", "pairedMessageId") WHERE "pairedMessageId" IS NOT NULL;
