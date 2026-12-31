-- Order takings, the notices to the team and the count of sent messages, and the minute job's list of companies with work.
-- The foreign keys take SHARE ROW EXCLUSIVE on the referenced tables: the wait is bounded. Recovery from a timeout: prisma migrate resolve --rolled-back <migration>; deploy again.
-- The tables are created and RLS-enabled in one transaction because default privileges give core_app access immediately.
BEGIN;
SET LOCAL lock_timeout = '3s';

CREATE TABLE "OrderTaking" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "id" UUID NOT NULL,
    "chatId" UUID NOT NULL,
    "contactId" UUID NOT NULL,
    "orderId" UUID,
    "handoverMessageId" UUID NOT NULL,
    "handedOverAt" TIMESTAMPTZ(3) NOT NULL,
    "data" JSONB NOT NULL,
    "savedDay" DATE,
    "returnedAt" TIMESTAMPTZ(3),
    "finishedAt" TIMESTAMPTZ(3),
    "captureWithoutOrderAt" TIMESTAMPTZ(3),
    "missingNotifiedAt" TIMESTAMPTZ(3),
    "dueAt" TIMESTAMPTZ(3),
    "firstSentAt" TIMESTAMPTZ(3),
    "paidAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderTaking_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "OrderTaking_finished_is_not_due" CHECK ("finishedAt" IS NULL OR "dueAt" IS NULL)
);

CREATE TABLE "TeamNotice" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "id" UUID NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "data" JSONB NOT NULL,
    "orderId" UUID,
    "messageId" UUID,
    "dedupeKey" VARCHAR(120) NOT NULL,
    "sentAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeamNotice_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProviderMessageCount" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "externalNumberId" VARCHAR(64) NOT NULL,
    "month" CHAR(7) NOT NULL,
    "sent" INTEGER NOT NULL,
    "noticed800At" TIMESTAMPTZ(3),
    "noticed1000At" TIMESTAMPTZ(3),
    "stoppedAt" TIMESTAMPTZ(3),

    CONSTRAINT "ProviderMessageCount_pkey" PRIMARY KEY ("companyId","externalNumberId","month"),
    CONSTRAINT "ProviderMessageCount_sent_check" CHECK ("sent" >= 0)
);

CREATE INDEX "OrderTaking_companyId_handoverMessageId_idx" ON "OrderTaking"("companyId", "handoverMessageId");
CREATE UNIQUE INDEX "OrderTaking_companyId_id_key" ON "OrderTaking"("companyId", "id");
CREATE UNIQUE INDEX "OrderTaking_companyId_orderId_key" ON "OrderTaking"("companyId", "orderId");
CREATE INDEX "TeamNotice_companyId_orderId_idx" ON "TeamNotice"("companyId", "orderId");
CREATE INDEX "TeamNotice_companyId_messageId_idx" ON "TeamNotice"("companyId", "messageId");
CREATE UNIQUE INDEX "TeamNotice_companyId_dedupeKey_key" ON "TeamNotice"("companyId", "dedupeKey");

-- One taking without an order per chat, and the lookup of the unfinished takings of a chat.
CREATE UNIQUE INDEX "OrderTaking_unfinished_chat_without_order_key" ON "OrderTaking"("companyId", "chatId") WHERE "orderId" IS NULL AND "finishedAt" IS NULL;
CREATE INDEX "OrderTaking_unfinished_chat_idx" ON "OrderTaking"("companyId", "chatId") WHERE "finishedAt" IS NULL;

-- The due takings and unsent notices of a company, and the companies with one.
CREATE INDEX "OrderTaking_company_due_idx" ON "OrderTaking"("companyId", "dueAt") WHERE "dueAt" IS NOT NULL;
CREATE INDEX "OrderTaking_due_company_idx" ON "OrderTaking"("dueAt", "companyId") WHERE "dueAt" IS NOT NULL;
CREATE INDEX "TeamNotice_company_unsent_idx" ON "TeamNotice"("companyId", "createdAt") WHERE "sentAt" IS NULL;
CREATE INDEX "TeamNotice_unsent_company_idx" ON "TeamNotice"("createdAt", "companyId") WHERE "sentAt" IS NULL;

ALTER TABLE "OrderTaking" ADD CONSTRAINT "OrderTaking_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OrderTaking" ADD CONSTRAINT "OrderTaking_companyId_chatId_fkey" FOREIGN KEY ("companyId", "chatId") REFERENCES "Chat"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "OrderTaking" ADD CONSTRAINT "OrderTaking_companyId_orderId_fkey" FOREIGN KEY ("companyId", "orderId") REFERENCES "Order"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "OrderTaking" ADD CONSTRAINT "OrderTaking_companyId_handoverMessageId_fkey" FOREIGN KEY ("companyId", "handoverMessageId") REFERENCES "ChatMessage"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "TeamNotice" ADD CONSTRAINT "TeamNotice_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TeamNotice" ADD CONSTRAINT "TeamNotice_companyId_orderId_fkey" FOREIGN KEY ("companyId", "orderId") REFERENCES "Order"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "TeamNotice" ADD CONSTRAINT "TeamNotice_companyId_messageId_fkey" FOREIGN KEY ("companyId", "messageId") REFERENCES "ChatMessage"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "ProviderMessageCount" ADD CONSTRAINT "ProviderMessageCount_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant isolation
ALTER TABLE "OrderTaking" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OrderTaking" FORCE ROW LEVEL SECURITY;
CREATE POLICY order_taking_company_isolation ON "OrderTaking"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);
ALTER TABLE "TeamNotice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TeamNotice" FORCE ROW LEVEL SECURITY;
CREATE POLICY team_notice_company_isolation ON "TeamNotice"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);
ALTER TABLE "ProviderMessageCount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProviderMessageCount" FORCE ROW LEVEL SECURITY;
CREATE POLICY provider_message_count_company_isolation ON "ProviderMessageCount"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

CREATE OR REPLACE FUNCTION public.automatic_replies_companies_with_due_turns(check_time timestamptz)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT t."companyId" FROM public."ReplyTurn" t WHERE t."dueAt" IS NOT NULL AND t."dueAt" <= check_time
  UNION SELECT k."companyId" FROM public."OrderTaking" k WHERE k."dueAt" IS NOT NULL AND k."dueAt" <= check_time
  -- A notice is published when it is written: only one still unsent a minute later was lost.
  UNION SELECT n."companyId" FROM public."TeamNotice" n WHERE n."sentAt" IS NULL AND n."createdAt" <= check_time - interval '1 minute'
  ORDER BY 1
$$;
COMMIT;
