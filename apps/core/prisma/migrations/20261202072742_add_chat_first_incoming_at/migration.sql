-- The send time of a contact's earliest incoming message, kept by `chats` in the transaction that stores it. Nullable without a default:
-- a metadata-only change, with bounded locks. It is never part of a unique constraint.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE "Chat" ADD COLUMN "firstIncomingAt" TIMESTAMPTZ(3);
COMMIT;

-- Development data only: the earliest incoming message of each chat, at the time rule of the store (WhatsApp's send time, never later than the stored time).
-- Separate from the DDL above and idempotent: it only fills chats still unset. `sentAt` and `receivedAt` hold UTC.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

UPDATE "Chat" c SET "firstIncomingAt" = m.first AT TIME ZONE 'UTC'
FROM (SELECT "companyId", "chatId", MIN(LEAST(COALESCE("sentAt", "receivedAt"), "receivedAt")) AS first
      FROM "ChatMessage" WHERE "direction" = 'incoming' GROUP BY "companyId", "chatId") m
WHERE c."companyId" = m."companyId" AND c."id" = m."chatId" AND c."firstIncomingAt" IS NULL;
COMMIT;
