-- Validation scans the existing rows without blocking writes.
-- Recovery from a timeout: prisma migrate resolve --rolled-back <migration>; deploy again.
SET lock_timeout = '3s';

ALTER TABLE "ChatMessage" VALIDATE CONSTRAINT "ChatMessage_content_check";

RESET lock_timeout;
