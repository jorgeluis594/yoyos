-- Validation scans the existing rows without blocking writes.
-- Recovery from a timeout: prisma migrate resolve --rolled-back <migration>; deploy again.
SET lock_timeout = '3s';

ALTER TABLE "StockMovement" VALIDATE CONSTRAINT "StockMovement_user_check";

RESET lock_timeout;
