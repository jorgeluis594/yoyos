-- Alone in its file and without a function body: CONCURRENTLY cannot run inside a transaction.
-- Both timeouts are reset because the build waits for every older transaction; an inherited timeout would cancel it and leave an INVALID index.
-- Recovery from a failed build: DROP INDEX CONCURRENTLY IF EXISTS "ChatMessage_buyer_reception_idx"; prisma migrate resolve --rolled-back <migration>; deploy again.
RESET lock_timeout;
RESET statement_timeout;

-- The buyer's messages received after the read mark of a chat.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ChatMessage_buyer_reception_idx"
  ON "ChatMessage" ("companyId", "chatId", "receivedAt") WHERE "direction" = 'incoming' AND NOT "fromHistory";
