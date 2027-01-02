-- What a buyer's words about having their order leave on it: the message that delivered it and the doubts the team already heard of.
-- A nullable column and an array with a constant default only change the catalog, but take ACCESS EXCLUSIVE on "Order": the wait is bounded.
-- Recovery from a timeout: prisma migrate resolve --rolled-back <migration>; deploy again.
BEGIN;
SET LOCAL lock_timeout = '3s';

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "deliveredMessageId" UUID,
ADD COLUMN     "toldDoubts" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

COMMIT;
