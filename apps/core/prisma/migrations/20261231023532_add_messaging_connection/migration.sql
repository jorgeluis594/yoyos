-- The official messaging connection of each company. New empty table: no backfill and no CONCURRENTLY.
-- The foreign key takes SHARE ROW EXCLUSIVE on "Company": the wait is bounded and a timeout fails the migration cleanly (run it again).
-- The table is created and RLS-enabled in one transaction because default privileges give core_app access immediately.
BEGIN;
SET LOCAL lock_timeout = '3s';

-- CreateTable
CREATE TABLE "MessagingConnection" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "phoneNumber" VARCHAR(16) NOT NULL,
    "externalAccountId" VARCHAR(64) NOT NULL,
    "externalNumberId" VARCHAR(64) NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "access" BYTEA,
    "connectedAt" TIMESTAMPTZ(3) NOT NULL,
    "disconnectedAt" TIMESTAMPTZ(3),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "MessagingConnection_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "MessagingConnection_status_check" CHECK ("status" IN ('connected', 'disconnected')),
    CONSTRAINT "MessagingConnection_access_check" CHECK (("status" = 'connected') = ("access" IS NOT NULL)),
    CONSTRAINT "MessagingConnection_disconnectedAt_check" CHECK (("status" = 'connected') = ("disconnectedAt" IS NULL)),
    CONSTRAINT "MessagingConnection_phoneNumber_check" CHECK (char_length("phoneNumber") >= 1),
    CONSTRAINT "MessagingConnection_externalAccountId_check" CHECK (char_length("externalAccountId") >= 1),
    CONSTRAINT "MessagingConnection_externalNumberId_check" CHECK (char_length("externalNumberId") >= 1)
);

-- CreateIndex
CREATE UNIQUE INDEX "MessagingConnection_companyId_key" ON "MessagingConnection"("companyId");

-- One company at a time per number. Row level security does not limit index checks, so it works across companies.
CREATE UNIQUE INDEX "MessagingConnection_phoneNumber_connected_key" ON "MessagingConnection"("phoneNumber") WHERE status = 'connected';

-- The search of a provider notice goes across companies, so it does not start with "companyId". Not unique: two companies can hold numbers of one account.
CREATE INDEX "MessagingConnection_externalAccountId_connected_idx" ON "MessagingConnection"("externalAccountId") WHERE status = 'connected';

-- AddForeignKey
ALTER TABLE "MessagingConnection" ADD CONSTRAINT "MessagingConnection_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant isolation
ALTER TABLE "MessagingConnection" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MessagingConnection" FORCE ROW LEVEL SECURITY;
CREATE POLICY messaging_connection_company_isolation ON "MessagingConnection"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

-- Connected companies of a provider account: only ids, so each cut runs under its company's isolation.
CREATE FUNCTION public.find_connected_messaging_accounts(external_account text)
RETURNS TABLE ("companyId" uuid, "connectionId" uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ SELECT c."companyId", c.id FROM public."MessagingConnection" c
      WHERE c.status = 'connected' AND c."externalAccountId" = external_account $$;
REVOKE ALL ON FUNCTION public.find_connected_messaging_accounts(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.find_connected_messaging_accounts(text) TO core_app;
COMMIT;
