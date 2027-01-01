-- Validation scans the existing rows without blocking writes.
-- Recovery from a timeout: prisma migrate resolve --rolled-back <migration>; deploy again.
SET lock_timeout = '3s';

ALTER TABLE "Contact" VALIDATE CONSTRAINT "Contact_whatsapp_identity_check";
ALTER TABLE "Contact" VALIDATE CONSTRAINT "Contact_external_identity_check";
ALTER TABLE "Contact" VALIDATE CONSTRAINT "Contact_identity_present";
ALTER TABLE "ChatMessage" VALIDATE CONSTRAINT "ChatMessage_content_check";
ALTER TABLE "Order" VALIDATE CONSTRAINT "Order_seller_present";

RESET lock_timeout;
