-- The time zone of the provider account. One existing table, in its own short transaction, with a bounded wait. Recovery from a timeout: prisma migrate resolve --rolled-back <migration>; deploy again.
BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE "MessagingConnection" ADD COLUMN     "timeZone" VARCHAR(64);
COMMIT;
