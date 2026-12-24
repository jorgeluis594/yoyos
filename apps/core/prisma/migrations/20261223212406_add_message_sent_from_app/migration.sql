-- A nullable column without default only changes the catalog: no rewrite and no backfill. The wait for the lock is bounded.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- AlterTable
ALTER TABLE "ChatMessage" ADD COLUMN     "sentFromAppByUserId" TEXT;

COMMIT;
