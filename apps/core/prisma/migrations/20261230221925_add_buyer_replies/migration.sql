-- The three tables are new and empty, so no concurrent index build is needed; they get their row level security in this one transaction, before anyone can use them.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- CreateEnum
CREATE TYPE "ReplyTurnState" AS ENUM ('open', 'waiting', 'replied', 'closed');

-- CreateEnum
CREATE TYPE "BuyerReplyState" AS ENUM ('saved', 'sent', 'not_sent', 'in_doubt', 'cancelled');

-- CreateEnum
CREATE TYPE "BuyerReplyReason" AS ENUM ('window_closed', 'unknown_time', 'out_of_stock', 'refused', 'disconnected', 'other', 'seller_wrote', 'switched_off', 'superseded');

-- CreateEnum
CREATE TYPE "BuyerReplyWriter" AS ENUM ('ai', 'fixed');

-- AlterTable
ALTER TABLE "ChatMessageOutcome" ADD COLUMN     "noticeDecision" JSONB;

-- AlterTable
ALTER TABLE "OrderLinkAction" ALTER COLUMN "userId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "AutomaticReplySettings" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "switchedOnAt" TIMESTAMPTZ(3),
    "pauseMinutes" INTEGER NOT NULL DEFAULT 30,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AutomaticReplySettings_pkey" PRIMARY KEY ("companyId")
);

-- CreateTable
CREATE TABLE "ReplyTurn" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "messageId" UUID NOT NULL,
    "chatId" UUID NOT NULL,
    "reading" JSONB NOT NULL,
    "state" "ReplyTurnState" NOT NULL,
    "replyMessageId" UUID,
    "dueAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReplyTurn_pkey" PRIMARY KEY ("companyId","messageId")
);

-- CreateTable
CREATE TABLE "BuyerReply" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "messageId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "chatId" UUID NOT NULL,
    "orderId" UUID,
    "content" JSONB NOT NULL,
    "text" TEXT NOT NULL,
    "writtenBy" "BuyerReplyWriter" NOT NULL,
    "state" "BuyerReplyState" NOT NULL,
    "reason" "BuyerReplyReason",
    "sendStartedAt" TIMESTAMPTZ(3),
    "sentAt" TIMESTAMPTZ(3),
    "externalMessageId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settledAt" TIMESTAMPTZ(3),

    CONSTRAINT "BuyerReply_pkey" PRIMARY KEY ("companyId","messageId")
);

-- CreateIndex
CREATE INDEX "ReplyTurn_companyId_chatId_state_idx" ON "ReplyTurn"("companyId", "chatId", "state");

-- CreateIndex
CREATE INDEX "ReplyTurn_companyId_replyMessageId_idx" ON "ReplyTurn"("companyId", "replyMessageId");

-- CreateIndex
CREATE UNIQUE INDEX "BuyerReply_id_key" ON "BuyerReply"("id");

-- CreateIndex
CREATE INDEX "BuyerReply_companyId_chatId_createdAt_idx" ON "BuyerReply"("companyId", "chatId", "createdAt");

-- CreateIndex
CREATE INDEX "BuyerReply_companyId_orderId_idx" ON "BuyerReply"("companyId", "orderId");

-- CreateIndex
CREATE UNIQUE INDEX "BuyerReply_companyId_externalMessageId_key" ON "BuyerReply"("companyId", "externalMessageId");

-- AddForeignKey
ALTER TABLE "AutomaticReplySettings" ADD CONSTRAINT "AutomaticReplySettings_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReplyTurn" ADD CONSTRAINT "ReplyTurn_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReplyTurn" ADD CONSTRAINT "ReplyTurn_companyId_messageId_fkey" FOREIGN KEY ("companyId", "messageId") REFERENCES "ChatMessage"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ReplyTurn" ADD CONSTRAINT "ReplyTurn_companyId_chatId_fkey" FOREIGN KEY ("companyId", "chatId") REFERENCES "Chat"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ReplyTurn" ADD CONSTRAINT "ReplyTurn_companyId_replyMessageId_fkey" FOREIGN KEY ("companyId", "replyMessageId") REFERENCES "BuyerReply"("companyId", "messageId") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "BuyerReply" ADD CONSTRAINT "BuyerReply_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuyerReply" ADD CONSTRAINT "BuyerReply_companyId_messageId_fkey" FOREIGN KEY ("companyId", "messageId") REFERENCES "ChatMessage"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "BuyerReply" ADD CONSTRAINT "BuyerReply_companyId_chatId_fkey" FOREIGN KEY ("companyId", "chatId") REFERENCES "Chat"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "BuyerReply" ADD CONSTRAINT "BuyerReply_companyId_orderId_fkey" FOREIGN KEY ("companyId", "orderId") REFERENCES "Order"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- One reply waiting to leave per chat.
CREATE UNIQUE INDEX "BuyerReply_saved_chat_key" ON "BuyerReply"("companyId", "chatId") WHERE "state" = 'saved';

-- The chats of a company with a due turn, and the companies with one (the function below filters on the time alone).
CREATE INDEX "ReplyTurn_company_due_idx" ON "ReplyTurn"("companyId", "dueAt") WHERE "dueAt" IS NOT NULL;
CREATE INDEX "ReplyTurn_due_company_idx" ON "ReplyTurn"("dueAt", "companyId") WHERE "dueAt" IS NOT NULL;

ALTER TABLE "AutomaticReplySettings" ADD CONSTRAINT "AutomaticReplySettings_pauseMinutes_range" CHECK ("pauseMinutes" BETWEEN 1 AND 1440);
ALTER TABLE "ReplyTurn" ADD CONSTRAINT "ReplyTurn_dueAt_until_closed" CHECK (("dueAt" IS NULL) = ("state" = 'closed'));
ALTER TABLE "ReplyTurn" ADD CONSTRAINT "ReplyTurn_replied_has_reply" CHECK ("state" <> 'replied' OR "replyMessageId" IS NOT NULL);
ALTER TABLE "BuyerReply" ADD CONSTRAINT "BuyerReply_reason_matches_state" CHECK (CASE "state"
  WHEN 'not_sent' THEN "reason" IS NOT NULL AND "reason" IN ('window_closed', 'unknown_time', 'out_of_stock', 'refused', 'disconnected', 'other')
  WHEN 'cancelled' THEN "reason" IS NOT NULL AND "reason" IN ('seller_wrote', 'switched_off', 'superseded')
  ELSE "reason" IS NULL END);
ALTER TABLE "BuyerReply" ADD CONSTRAINT "BuyerReply_sentAt_when_sent" CHECK (("sentAt" IS NOT NULL) = ("state" = 'sent'));
ALTER TABLE "BuyerReply" ADD CONSTRAINT "BuyerReply_sent_has_external_id" CHECK ("state" <> 'sent' OR "externalMessageId" IS NOT NULL);

ALTER TABLE "AutomaticReplySettings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AutomaticReplySettings" FORCE ROW LEVEL SECURITY;
CREATE POLICY automatic_reply_settings_company_isolation ON "AutomaticReplySettings"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

ALTER TABLE "ReplyTurn" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReplyTurn" FORCE ROW LEVEL SECURITY;
CREATE POLICY reply_turn_company_isolation ON "ReplyTurn"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

ALTER TABLE "BuyerReply" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BuyerReply" FORCE ROW LEVEL SECURITY;
CREATE POLICY buyer_reply_company_isolation ON "BuyerReply"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

-- The minute job runs outside any company: it only learns which companies have a due turn.
CREATE FUNCTION public.automatic_replies_companies_with_due_turns(check_time timestamptz)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT DISTINCT t."companyId" FROM public."ReplyTurn" t
  WHERE t."dueAt" IS NOT NULL AND t."dueAt" <= check_time
  ORDER BY t."companyId"
$$;
REVOKE ALL ON FUNCTION public.automatic_replies_companies_with_due_turns(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.automatic_replies_companies_with_due_turns(timestamptz) TO core_app;

-- A link without a person is one Yoyos sent. NOT VALID keeps the exclusive lock short.
ALTER TABLE "OrderLinkAction" ADD CONSTRAINT "OrderLinkAction_user_unless_sent" CHECK ("userId" IS NOT NULL OR "action" = 'send') NOT VALID;

COMMIT;

-- Validation reads the existing rows without blocking writes, in its own transaction.
ALTER TABLE "OrderLinkAction" VALIDATE CONSTRAINT "OrderLinkAction_user_unless_sent";
