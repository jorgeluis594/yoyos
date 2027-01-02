-- Alone in its file and without a function body: CONCURRENTLY cannot run inside a transaction.
-- Both timeouts are reset because the build waits for every older transaction; an inherited timeout would cancel it and leave an INVALID index.
-- Recovery from a failed build: DROP INDEX CONCURRENTLY IF EXISTS "BuyerReply_conversation_idx"; prisma migrate resolve --rolled-back <migration>; deploy again.
RESET lock_timeout;
RESET statement_timeout;

-- The messages of Yoyos in the order of a conversation, by the time they are shown at.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "BuyerReply_conversation_idx"
  ON "BuyerReply" ("companyId", "chatId", (COALESCE("sentAt", "settledAt")), "id");
