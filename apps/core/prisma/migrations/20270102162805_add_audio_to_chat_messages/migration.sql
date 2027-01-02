-- The audios the provider brings. The content check allows them in the next migration, because a new enum value cannot be used
-- in the transaction that adds it. Additive: no existing row is read or changed. The wait for the lock is bounded.
-- Recovery from a timeout: prisma migrate resolve --rolled-back <migration>; deploy again.
BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TYPE "MessageType" ADD VALUE 'audio';
ALTER TABLE "ChatMessage"
  ADD COLUMN "audioMediaId" TEXT,
  ADD COLUMN "audioKey" TEXT;
COMMIT;
