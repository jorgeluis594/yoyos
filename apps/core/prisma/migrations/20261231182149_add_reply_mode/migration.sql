-- The option of «Respuestas automáticas»: on becomes «Atiende solo». One small table, in its own short transaction.
-- Recovery from a timeout: prisma migrate resolve --rolled-back <migration>; deploy again.
BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE "AutomaticReplySettings" ADD COLUMN     "keyword" VARCHAR(30),
ADD COLUMN     "mode" VARCHAR(20) NOT NULL DEFAULT 'off';

UPDATE "AutomaticReplySettings" SET "mode" = 'attends' WHERE "switchedOnAt" IS NOT NULL;

ALTER TABLE "AutomaticReplySettings" ADD CONSTRAINT "AutomaticReplySettings_mode_check"
  CHECK ("mode" IN ('off', 'takes_order', 'attends') AND ("mode" = 'off') = ("switchedOnAt" IS NULL));
COMMIT;
