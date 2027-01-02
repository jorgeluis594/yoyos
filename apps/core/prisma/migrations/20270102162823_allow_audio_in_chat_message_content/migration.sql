-- An audio has its provider identifier, and its file once it is brought. Texts and images keep their rule and have neither.
-- The check is added NOT VALID and validated by the next migration. One table, in a short transaction with a bounded wait.
-- Recovery from a timeout: prisma migrate resolve --rolled-back <migration>; deploy again.
BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE "ChatMessage" DROP CONSTRAINT "ChatMessage_content_check";
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_content_check" CHECK (
  ("type" = 'text' AND "text" IS NOT NULL AND "caption" IS NULL AND "imageId" IS NULL AND "photoState" IS NULL
    AND "audioMediaId" IS NULL AND "audioKey" IS NULL)
  OR ("type" = 'image' AND "text" IS NULL AND "audioMediaId" IS NULL AND "audioKey" IS NULL AND (
    ("imageId" IS NOT NULL AND "photoState" IS NULL)
    OR ("imageId" IS NULL AND "photoState" IS NOT NULL AND "photoState" IN ('pending', 'unavailable'))
  ))
  OR ("type" = 'audio' AND "text" IS NULL AND "caption" IS NULL AND "imageId" IS NULL AND "photoState" IS NULL AND "audioMediaId" IS NOT NULL)
) NOT VALID;
COMMIT;
