-- Social account connections (one sealed access per company and network) and the changes SocialPublication needs to import videos:
-- the duration in seconds and the network's own id. New empty table and small existing table: no backfill beyond the ×60 below, no CONCURRENTLY.
-- The foreign key takes SHARE ROW EXCLUSIVE on "Company": the wait is bounded and a timeout fails the migration cleanly (run it again).
-- The table is created and RLS-enabled in one transaction because default privileges give core_app access immediately.
BEGIN;
SET LOCAL lock_timeout = '3s';

-- SocialPublication: durationMinutes becomes durationSeconds in place. Prisma generates DROP COLUMN + ADD COLUMN for a rename; this order keeps the data.
-- The old check goes first: a 90-minute live becomes 5 400, which violates BETWEEN 1 AND 1440.
ALTER TABLE "SocialPublication" DROP CONSTRAINT "SocialPublication_durationMinutes_check";
ALTER TABLE "SocialPublication" RENAME COLUMN "durationMinutes" TO "durationSeconds";
UPDATE "SocialPublication" SET "durationSeconds" = "durationSeconds" * 60 WHERE "durationSeconds" IS NOT NULL;
ALTER TABLE "SocialPublication" ADD CONSTRAINT "SocialPublication_durationSeconds_check" CHECK ("durationSeconds" IS NULL OR "durationSeconds" BETWEEN 1 AND 86400);

-- SocialPublication: the network's id of an imported publication; manual rows keep NULL.
ALTER TABLE "SocialPublication" ADD COLUMN "externalId" VARCHAR(64);
ALTER TABLE "SocialPublication" ADD CONSTRAINT "SocialPublication_externalId_check" CHECK ("externalId" IS NULL OR char_length("externalId") >= 1);

-- CreateTable
CREATE TABLE "SocialAccountConnection" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "channel" VARCHAR(40) NOT NULL,
    "accountId" VARCHAR(128) NOT NULL,
    "displayName" VARCHAR(200) NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "access" BYTEA,
    "connectedByUserId" TEXT NOT NULL,
    "connectedAt" TIMESTAMPTZ(3) NOT NULL,
    "firstImportCompletedAt" TIMESTAMPTZ(3),
    "lastImportSucceededAt" TIMESTAMPTZ(3),
    "lastImportFailedAt" TIMESTAMPTZ(3),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SocialAccountConnection_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SocialAccountConnection_status_check" CHECK ("status" IN ('connected', 'reconnect')),
    CONSTRAINT "SocialAccountConnection_access_check" CHECK (("status" = 'connected') = ("access" IS NOT NULL)),
    CONSTRAINT "SocialAccountConnection_displayName_check" CHECK (char_length("displayName") BETWEEN 1 AND 200),
    CONSTRAINT "SocialAccountConnection_accountId_check" CHECK (char_length("accountId") BETWEEN 1 AND 128)
);

-- CreateIndex
CREATE UNIQUE INDEX "SocialAccountConnection_companyId_channel_key" ON "SocialAccountConnection"("companyId", "channel");

-- CreateIndex
CREATE UNIQUE INDEX "SocialPublication_companyId_channel_externalId_key" ON "SocialPublication"("companyId", "channel", "externalId");

-- AddForeignKey
ALTER TABLE "SocialAccountConnection" ADD CONSTRAINT "SocialAccountConnection_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant isolation
ALTER TABLE "SocialAccountConnection" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SocialAccountConnection" FORCE ROW LEVEL SECURITY;
CREATE POLICY social_account_connection_company_isolation ON "SocialAccountConnection"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

-- Connected accounts for the daily import: only ids, so each import runs under its company's isolation.
CREATE FUNCTION public.list_connected_social_accounts(not_imported_since timestamptz)
RETURNS TABLE ("companyId" uuid, "connectionId" uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ SELECT c."companyId", c.id FROM public."SocialAccountConnection" c
      WHERE c.status = 'connected' AND (c."lastImportSucceededAt" IS NULL OR c."lastImportSucceededAt" < not_imported_since) $$;
REVOKE ALL ON FUNCTION public.list_connected_social_accounts(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_connected_social_accounts(timestamptz) TO core_app;
COMMIT;
