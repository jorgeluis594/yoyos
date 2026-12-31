-- A constant default does not rewrite "Company", which already has row isolation by its own "id"; the lock is brief and its wait is bounded.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "OrderClosing" AS ENUM ('confirmation_or_payment', 'dispatch');

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "orderClosing" "OrderClosing" NOT NULL DEFAULT 'confirmation_or_payment';

COMMIT;
