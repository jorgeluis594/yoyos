-- The notices to the team, and the minute job's list of companies with work.
-- The foreign keys take SHARE ROW EXCLUSIVE on the referenced tables: the wait is bounded. Recovery from a timeout: prisma migrate resolve --rolled-back <migration>; deploy again.
-- The table is created and RLS-enabled in one transaction because default privileges give core_app access immediately.
BEGIN;
SET LOCAL lock_timeout = '3s';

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

CREATE INDEX "TeamNotice_companyId_orderId_idx" ON "TeamNotice"("companyId", "orderId");
CREATE INDEX "TeamNotice_companyId_messageId_idx" ON "TeamNotice"("companyId", "messageId");
CREATE UNIQUE INDEX "TeamNotice_companyId_dedupeKey_key" ON "TeamNotice"("companyId", "dedupeKey");
CREATE INDEX "TeamNotice_company_unsent_idx" ON "TeamNotice"("companyId", "createdAt") WHERE "sentAt" IS NULL;
CREATE INDEX "TeamNotice_unsent_company_idx" ON "TeamNotice"("createdAt", "companyId") WHERE "sentAt" IS NULL;

ALTER TABLE "TeamNotice" ADD CONSTRAINT "TeamNotice_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TeamNotice" ADD CONSTRAINT "TeamNotice_companyId_orderId_fkey" FOREIGN KEY ("companyId", "orderId") REFERENCES "Order"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "TeamNotice" ADD CONSTRAINT "TeamNotice_companyId_messageId_fkey" FOREIGN KEY ("companyId", "messageId") REFERENCES "ChatMessage"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- Tenant isolation
ALTER TABLE "TeamNotice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TeamNotice" FORCE ROW LEVEL SECURITY;
CREATE POLICY team_notice_company_isolation ON "TeamNotice"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

CREATE OR REPLACE FUNCTION public.automatic_replies_companies_with_due_turns(check_time timestamptz)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT t."companyId" FROM public."ReplyTurn" t WHERE t."dueAt" IS NOT NULL AND t."dueAt" <= check_time
  -- A notice is published when it is written: only one still unsent a minute later was lost.
  UNION SELECT n."companyId" FROM public."TeamNotice" n WHERE n."sentAt" IS NULL AND n."createdAt" <= check_time - interval '1 minute'
  ORDER BY 1
$$;
COMMIT;
