-- When the contacts and the history of a connection were, and are next, asked for.
-- It alters one existing table, in its own short transaction: holding the lock of one table while waiting for another would deadlock
-- with a message being stored. The wait is bounded. Recovery from a timeout: prisma migrate resolve --rolled-back <migration>; deploy again.
BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE "MessagingConnection"
  ADD COLUMN "contactsRequestedAt" TIMESTAMPTZ(3),
  ADD COLUMN "historyRequestedAt" TIMESTAMPTZ(3),
  ADD COLUMN "historyRequestDueAt" TIMESTAMPTZ(3);
COMMIT;
