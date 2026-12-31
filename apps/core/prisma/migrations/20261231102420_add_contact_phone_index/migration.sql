-- Alone in its file and without a function body: CONCURRENTLY cannot run inside a transaction.
-- Both timeouts are reset because the build waits for every older transaction; an inherited timeout would cancel it and leave an INVALID index.
-- Recovery from a failed build: DROP INDEX CONCURRENTLY IF EXISTS "Contact_companyId_phone_idx"; prisma migrate resolve --rolled-back <migration>; deploy again.
RESET lock_timeout;
RESET statement_timeout;

-- The search of the contact with a number, to join what both ways know about a person.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Contact_companyId_phone_idx" ON "Contact" ("companyId", "phone");
