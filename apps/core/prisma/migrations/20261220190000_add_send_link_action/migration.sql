-- ADD VALUE takes a short lock on the type only; no statement in this migration uses the new value.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- AlterEnum
ALTER TYPE "OrderLinkActionKind" ADD VALUE 'send';

COMMIT;
