-- Alone in its file and without a function body: CONCURRENTLY cannot run inside a transaction.
-- Both timeouts are reset because the build waits for every older transaction; an inherited timeout would cancel it and leave an INVALID index.
-- Recovery from a failed build: DROP INDEX CONCURRENTLY IF EXISTS "Order_companyId_recipientDocument_idx"; prisma migrate resolve --rolled-back <migration>; deploy again.
RESET lock_timeout;
RESET statement_timeout;

-- A voucher finds the orders of whoever collects the package, in any chat, however their document was written.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Order_companyId_recipientDocument_idx"
  ON "Order" ("companyId", (upper(regexp_replace("delivery" #>> '{recipient,identity,document}', '[^[:alnum:]]', '', 'g')))) WHERE "delivery" ->> 'method' = 'agency';
