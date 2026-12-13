BEGIN;
SET LOCAL lock_timeout = '5s';

-- Read payments hold the sender name encrypted with pgp_sym_encrypt (key in WALLET_PAYMENT_SENDER_KEY, passed as a query parameter).
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- CreateTable
-- A used row keeps only id, companyId and the times: amount, senderName and code are NULL (see the CHECK).
CREATE TABLE "WalletPaymentEvent" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "provider" TEXT NOT NULL,
    "amount" DECIMAL(15,2),
    "currency" TEXT NOT NULL,
    "senderName" BYTEA,
    "code" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),

    CONSTRAINT "WalletPaymentEvent_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "WalletPaymentEvent_available_data_check" CHECK (
      ("consumedAt" IS NULL AND "amount" IS NOT NULL AND "amount" > 0 AND "senderName" IS NOT NULL)
      OR ("consumedAt" IS NOT NULL AND "amount" IS NULL AND "senderName" IS NULL AND "code" IS NULL))
);

-- CreateIndex
CREATE UNIQUE INDEX "WalletPaymentEvent_companyId_id_key" ON "WalletPaymentEvent"("companyId", "id");

-- CreateIndex: only the available rows, which are the few that matching reads. Not expressible in schema.prisma (WHERE).
CREATE INDEX "WalletPaymentEvent_available_idx" ON "WalletPaymentEvent"("companyId", "amount", "occurredAt") WHERE "consumedAt" IS NULL;

-- CreateIndex
CREATE INDEX "WalletPaymentEvent_occurredAt_idx" ON "WalletPaymentEvent"("occurredAt");

-- AddForeignKey
ALTER TABLE "WalletPaymentEvent" ADD CONSTRAINT "WalletPaymentEvent_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Tenant isolation
ALTER TABLE "WalletPaymentEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WalletPaymentEvent" FORCE ROW LEVEL SECURITY;
CREATE POLICY wallet_payment_event_isolation ON "WalletPaymentEvent"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

-- Returns only company ids so the retention job can delete per company under RLS.
CREATE FUNCTION public.companies_with_expired_wallet_payments(p_cutoff timestamptz)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$ SELECT DISTINCT "companyId" FROM public."WalletPaymentEvent" WHERE "occurredAt" < p_cutoff $$;
REVOKE ALL ON FUNCTION public.companies_with_expired_wallet_payments(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.companies_with_expired_wallet_payments(timestamptz) TO core_app;

COMMIT;
