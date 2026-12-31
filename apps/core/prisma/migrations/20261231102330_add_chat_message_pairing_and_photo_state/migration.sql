-- A message the provider brought: no uploader, the other way's identifier and the state of a photo without its file.
-- The check is added NOT VALID and validated by a later migration.
-- It alters one existing table, in its own short transaction: holding the lock of one table while waiting for another would deadlock
-- with a message being stored. The wait is bounded. Recovery from a timeout: prisma migrate resolve --rolled-back <migration>; deploy again.
BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE "ChatMessage"
  ADD COLUMN "pairedMessageId" TEXT,
  ADD COLUMN "photoState" VARCHAR(20),
  ALTER COLUMN "uploadedByUserId" DROP NOT NULL;

-- An image has its file or a photo state, never both; a text has neither. "IS NOT NULL" keeps a null state from passing as unknown.
ALTER TABLE "ChatMessage" DROP CONSTRAINT "ChatMessage_content_check";
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_content_check" CHECK (
  ("type" = 'text' AND "text" IS NOT NULL AND "caption" IS NULL AND "imageId" IS NULL AND "photoState" IS NULL)
  OR ("type" = 'image' AND "text" IS NULL AND (
    ("imageId" IS NOT NULL AND "photoState" IS NULL)
    OR ("imageId" IS NULL AND "photoState" IS NOT NULL AND "photoState" IN ('pending', 'unavailable'))
  ))
) NOT VALID;
COMMIT;
