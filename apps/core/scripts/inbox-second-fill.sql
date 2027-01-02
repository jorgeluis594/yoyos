-- Web inbox: run once after the deploy, by whoever deploys, with the migration role:
--   psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/inbox-second-fill.sql
-- It completes the chats for what the earlier version stored between the migration and the start of the new one. It can be repeated.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'The role must bypass row level security';
  END IF;
END
$$;

-- The copies of what Yoyos wrote.
UPDATE "ChatMessage" m SET "copyOfReply" = true FROM "BuyerReply" r
WHERE r."externalMessageId" IS NOT NULL AND m."companyId" = r."companyId" AND m."chatId" = r."chatId"
  AND m."whatsappMessageId" = r."externalMessageId" AND NOT m."copyOfReply";

-- The time of the newest item of each chat.
UPDATE "Chat" c SET "lastActivityAt" = GREATEST(c."lastActivityAt", newest."at")
FROM (
  SELECT "companyId", "chatId", max("at") AS "at" FROM (
    SELECT "companyId", "chatId", LEAST("sentAt", "receivedAt") AT TIME ZONE 'UTC' AS "at" FROM "ChatMessage"
    UNION ALL
    SELECT "companyId", "chatId", COALESCE("sentAt", "settledAt") FROM "BuyerReply" WHERE "state" IN ('sent', 'in_doubt', 'not_sent')
  ) items GROUP BY "companyId", "chatId"
) newest
WHERE c."companyId" = newest."companyId" AND c."id" = newest."chatId" AND c."lastActivityAt" IS DISTINCT FROM GREATEST(c."lastActivityAt", newest."at");

-- The buyer's messages received after the read mark.
UPDATE "Chat" c SET "unreadCount" = counted."unread"
FROM (
  SELECT "companyId", "id" AS "chatId",
    (SELECT count(*) FROM "ChatMessage" m WHERE m."companyId" = chat."companyId" AND m."chatId" = chat."id" AND m."direction" = 'incoming'
      AND NOT m."fromHistory" AND (chat."readAt" IS NULL OR m."receivedAt" > (chat."readAt" AT TIME ZONE 'UTC')))
    + (SELECT count(*) FROM "UnshownMessage" u WHERE u."companyId" = chat."companyId" AND u."chatId" = chat."id"
      AND (chat."readAt" IS NULL OR u."receivedAt" > chat."readAt")) AS "unread"
  FROM "Chat" chat
) counted
WHERE c."companyId" = counted."companyId" AND c."id" = counted."chatId" AND c."unreadCount" <> counted."unread";

COMMIT;
