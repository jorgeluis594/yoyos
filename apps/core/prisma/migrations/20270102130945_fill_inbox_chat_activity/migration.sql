-- The chats that exist: the time of their newest item, and the copies of what Yoyos wrote. scripts/inbox-second-fill.sql runs the same after the
-- deploy for what the running version stores meanwhile. One short update per buyer.
BEGIN;
SET LOCAL lock_timeout = '3s';

-- Fail closed: these tables are FORCE ROW LEVEL SECURITY and this runs with no app.company_id.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'The migration role must bypass row level security';
  END IF;
END
$$;

-- `ChatMessage` times are UTC without a zone.
UPDATE "Chat" c SET "lastActivityAt" = newest."at"
FROM (
  SELECT "companyId", "chatId", max("at") AS "at" FROM (
    SELECT "companyId", "chatId", LEAST("sentAt", "receivedAt") AT TIME ZONE 'UTC' AS "at" FROM "ChatMessage"
    UNION ALL
    SELECT "companyId", "chatId", COALESCE("sentAt", "settledAt") FROM "BuyerReply" WHERE "state" IN ('sent', 'in_doubt', 'not_sent')
  ) items GROUP BY "companyId", "chatId"
) newest
WHERE c."companyId" = newest."companyId" AND c."id" = newest."chatId";

UPDATE "ChatMessage" m SET "copyOfReply" = true FROM "BuyerReply" r
WHERE r."externalMessageId" IS NOT NULL AND m."companyId" = r."companyId" AND m."chatId" = r."chatId"
  AND m."whatsappMessageId" = r."externalMessageId";

COMMIT;
