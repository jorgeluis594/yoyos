-- An order edit made by a buyer's message that nobody uploaded moves stock without a user.
-- The check is added NOT VALID and validated by the next migration.
-- It alters one existing table, in its own short transaction with a bounded wait.
-- Recovery from a timeout: prisma migrate resolve --rolled-back <migration>; deploy again.
BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE "StockMovement" DROP CONSTRAINT "StockMovement_user_check";
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_user_check" CHECK (
  (kind = 'sale' AND "userId" IS NULL)
  OR (kind IN ('adjustment', 'count_edit', 'cancellation') AND "userId" IS NOT NULL)
  OR kind IN ('order_edit', 'initial_stock')) NOT VALID;
COMMIT;
