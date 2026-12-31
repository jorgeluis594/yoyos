-- Validation scans the existing rows without blocking writes.
-- Recovery from a timeout: prisma migrate resolve --rolled-back <migration>; deploy again.
SET lock_timeout = '3s';

ALTER TABLE "ChatMessage" VALIDATE CONSTRAINT "ChatMessage_chosen_option_check";
ALTER TABLE "ReplyTurn" VALIDATE CONSTRAINT "ReplyTurn_companyId_replyMessageId_fkey";
ALTER TABLE "BuyerReply" VALIDATE CONSTRAINT "BuyerReply_companyId_takingId_fkey";
ALTER TABLE "BuyerReply" VALIDATE CONSTRAINT "BuyerReply_message_or_taking";
ALTER TABLE "BuyerReply" VALIDATE CONSTRAINT "BuyerReply_purpose_with_taking";
ALTER TABLE "BuyerReply" VALIDATE CONSTRAINT "BuyerReply_reason_matches_state";

RESET lock_timeout;
