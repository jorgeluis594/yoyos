-- An order taken from a chat may have no seller.
-- The check is added NOT VALID and validated by a later migration.
-- It alters one existing table, in its own short transaction: holding the lock of one table while waiting for another would deadlock
-- with a message being stored. The wait is bounded. Recovery from a timeout: prisma migrate resolve --rolled-back <migration>; deploy again.
BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE "Order" DROP CONSTRAINT "Order_seller_present";
ALTER TABLE "Order" ADD CONSTRAINT "Order_seller_present" CHECK ("sellerId" IS NOT NULL OR "fromCatalog" OR "chatId" IS NOT NULL) NOT VALID;
COMMIT;
