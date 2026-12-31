-- A reply becomes a message of Yoyos: keyed by its id, it may answer no buyer message and may belong to an order taking.
-- The foreign key of "ReplyTurn" rests on the old primary key, so it is dropped and added again on the unique index of the previous
-- migration. New constraints are NOT VALID and validated later. Recovery from a timeout: prisma migrate resolve --rolled-back <migration>; deploy again.
BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE "ReplyTurn" DROP CONSTRAINT "ReplyTurn_companyId_replyMessageId_fkey";

ALTER TABLE "BuyerReply"
  DROP CONSTRAINT "BuyerReply_pkey",
  ADD CONSTRAINT "BuyerReply_pkey" PRIMARY KEY USING INDEX "BuyerReply_id_key",
  ALTER COLUMN "messageId" DROP NOT NULL,
  ADD COLUMN "takingId" UUID,
  ADD COLUMN "purpose" VARCHAR(20),
  ADD COLUMN "options" JSONB,
  ADD COLUMN "deliveredAt" TIMESTAMPTZ(3),
  ADD COLUMN "readAt" TIMESTAMPTZ(3);

ALTER TABLE "ReplyTurn" ADD CONSTRAINT "ReplyTurn_companyId_replyMessageId_fkey" FOREIGN KEY ("companyId", "replyMessageId")
  REFERENCES "BuyerReply"("companyId", "messageId") ON DELETE CASCADE ON UPDATE NO ACTION NOT VALID;
ALTER TABLE "BuyerReply" ADD CONSTRAINT "BuyerReply_companyId_takingId_fkey" FOREIGN KEY ("companyId", "takingId")
  REFERENCES "OrderTaking"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION NOT VALID;

ALTER TABLE "BuyerReply" ADD CONSTRAINT "BuyerReply_message_or_taking" CHECK ("messageId" IS NOT NULL OR "takingId" IS NOT NULL) NOT VALID;
ALTER TABLE "BuyerReply" ADD CONSTRAINT "BuyerReply_purpose_with_taking" CHECK (("purpose" IS NULL) = ("takingId" IS NULL)) NOT VALID;

ALTER TABLE "BuyerReply" DROP CONSTRAINT "BuyerReply_reason_matches_state";
ALTER TABLE "BuyerReply" ADD CONSTRAINT "BuyerReply_reason_matches_state" CHECK (CASE "state"
  WHEN 'not_sent' THEN "reason" IS NOT NULL AND "reason" IN ('window_closed', 'unknown_time', 'out_of_stock', 'refused', 'disconnected', 'other', 'monthly_limit')
  WHEN 'cancelled' THEN "reason" IS NOT NULL AND "reason" IN ('seller_wrote', 'switched_off', 'superseded')
  ELSE "reason" IS NULL END) NOT VALID;
COMMIT;
