-- The list row a buyer touched. The check is added NOT VALID and validated by a later migration.
-- It alters one existing table, in its own short transaction, with a bounded wait. Recovery from a timeout: prisma migrate resolve --rolled-back <migration>; deploy again.
BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE "ChatMessage" ADD COLUMN     "chosenOption" VARCHAR(200);

ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_chosen_option_check"
  CHECK ("chosenOption" IS NULL OR ("direction" = 'incoming' AND "type" = 'text')) NOT VALID;
COMMIT;
