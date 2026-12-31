-- The hash of the stored bytes of an image.
-- It alters one existing table, in its own short transaction: holding the lock of one table while waiting for another would deadlock
-- with a message being stored. The wait is bounded. Recovery from a timeout: prisma migrate resolve --rolled-back <migration>; deploy again.
BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE "Image" ADD COLUMN "contentHash" VARCHAR(64);
COMMIT;
