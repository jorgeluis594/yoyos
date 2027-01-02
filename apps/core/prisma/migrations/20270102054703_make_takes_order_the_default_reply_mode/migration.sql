-- «Solo toma el pedido» is the option of every business that chose none. Rows that are `off` come from the old switch, which no customer used,
-- and take it too, with no date: since the beginning. One small table, in its own short transaction.
-- While the previous version of core runs: it reads a `takes_order` row with a null date as switched off (it reads and sends nothing), and
-- its settings screen shows the option chosen. A row it creates after this runs, for a pause or a keyword, may still be `off` and stays so.
-- Recovery from a timeout: prisma migrate resolve --rolled-back <migration>; deploy again.
BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE "AutomaticReplySettings" ALTER COLUMN "mode" SET DEFAULT 'takes_order';

ALTER TABLE "AutomaticReplySettings" DROP CONSTRAINT "AutomaticReplySettings_mode_check";

UPDATE "AutomaticReplySettings" SET "mode" = 'takes_order' WHERE "mode" = 'off';

ALTER TABLE "AutomaticReplySettings" ADD CONSTRAINT "AutomaticReplySettings_mode_check"
  CHECK ("mode" IN ('off', 'takes_order', 'attends') AND ("mode" <> 'off' OR "switchedOnAt" IS NULL) AND ("mode" <> 'attends' OR "switchedOnAt" IS NOT NULL));
COMMIT;
