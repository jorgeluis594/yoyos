-- One file, as the design requires; the new tables are empty. Adding Order.receiptLock and the foreign key to Order lock Order, so the wait is bounded.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "receiptLock" JSONB;

-- CreateTable
CREATE TABLE "FiscalProfile" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "taxId" TEXT NOT NULL,
    "legalName" TEXT NOT NULL,
    "tradeName" TEXT,
    "address" TEXT NOT NULL,
    "districtCode" TEXT NOT NULL,
    "establishmentCode" TEXT NOT NULL,
    "providerToken" BYTEA NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedBy" TEXT NOT NULL,

    CONSTRAINT "FiscalProfile_pkey" PRIMARY KEY ("companyId")
);

-- CreateTable
CREATE TABLE "ReceiptSeries" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "receiptKind" TEXT NOT NULL,
    "series" TEXT NOT NULL,
    "nextNumber" BIGINT NOT NULL,

    CONSTRAINT "ReceiptSeries_pkey" PRIMARY KEY ("companyId","receiptKind")
);

-- CreateTable
CREATE TABLE "ElectronicReceipt" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "orderId" UUID NOT NULL,
    "receiptKind" TEXT NOT NULL,
    "series" TEXT NOT NULL,
    "number" BIGINT NOT NULL,
    "status" TEXT NOT NULL,
    "requestedAt" TIMESTAMPTZ(3) NOT NULL,
    "issuedAt" TIMESTAMPTZ(3),
    "unconfirmedAt" TIMESTAMPTZ(3),
    "rejectedAt" TIMESTAMPTZ(3),
    "taxableAmount" DECIMAL(15,2) NOT NULL,
    "taxAmount" DECIMAL(15,2) NOT NULL,
    "totalAmount" DECIMAL(15,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "amountsCheck" TEXT,
    "document" JSONB NOT NULL,
    "provider" JSONB,
    "taxAuthorityStatus" TEXT,
    "taxAuthorityCode" TEXT,
    "taxAuthorityDescription" TEXT,
    "rejectionReason" TEXT,
    "providerMessage" TEXT,
    "nextCheckAt" TIMESTAMPTZ(3),
    "checkClaimedUntil" TIMESTAMPTZ(3),
    "xmlStoredAt" TIMESTAMPTZ(3),

    CONSTRAINT "ElectronicReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ElectronicReceiptXml" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "receiptId" UUID NOT NULL,
    "content" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "fetchedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ElectronicReceiptXml_pkey" PRIMARY KEY ("companyId","receiptId")
);

-- CreateIndex
CREATE INDEX "ElectronicReceipt_companyId_orderId_requestedAt_idx" ON "ElectronicReceipt"("companyId", "orderId", "requestedAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "ElectronicReceipt_companyId_id_key" ON "ElectronicReceipt"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ElectronicReceipt_companyId_series_number_key" ON "ElectronicReceipt"("companyId", "series", "number");

-- AddForeignKey
ALTER TABLE "FiscalProfile" ADD CONSTRAINT "FiscalProfile_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReceiptSeries" ADD CONSTRAINT "ReceiptSeries_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "FiscalProfile"("companyId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ElectronicReceipt" ADD CONSTRAINT "ElectronicReceipt_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ElectronicReceipt" ADD CONSTRAINT "ElectronicReceipt_companyId_orderId_fkey" FOREIGN KEY ("companyId", "orderId") REFERENCES "Order"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ElectronicReceiptXml" ADD CONSTRAINT "ElectronicReceiptXml_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ElectronicReceiptXml" ADD CONSTRAINT "ElectronicReceiptXml_companyId_receiptId_fkey" FOREIGN KEY ("companyId", "receiptId") REFERENCES "ElectronicReceipt"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- Order.receiptLock is { receiptId, status } or null; orders parses it strictly on read.

-- Constraints
-- General bounds only: the country's module validates the formats (tax id, district, establishment code, receipt number).
ALTER TABLE "FiscalProfile"
  ADD CONSTRAINT "FiscalProfile_taxId_check" CHECK (length("taxId") BETWEEN 1 AND 20),
  ADD CONSTRAINT "FiscalProfile_legalName_check" CHECK (length("legalName") BETWEEN 1 AND 200),
  ADD CONSTRAINT "FiscalProfile_address_check" CHECK (length("address") BETWEEN 1 AND 200),
  ADD CONSTRAINT "FiscalProfile_tradeName_check" CHECK ("tradeName" IS NULL OR length("tradeName") <= 200),
  ADD CONSTRAINT "FiscalProfile_districtCode_check" CHECK (length("districtCode") BETWEEN 1 AND 20),
  ADD CONSTRAINT "FiscalProfile_establishmentCode_check" CHECK (length("establishmentCode") BETWEEN 1 AND 10);

ALTER TABLE "ReceiptSeries"
  ADD CONSTRAINT "ReceiptSeries_receiptKind_check" CHECK ("receiptKind" IN ('consumer', 'business')),
  -- A general bound: the country's module validates the format.
  ADD CONSTRAINT "ReceiptSeries_series_check" CHECK ("series" ~ '^[A-Z0-9]{1,8}$'),
  ADD CONSTRAINT "ReceiptSeries_nextNumber_check" CHECK ("nextNumber" >= 1);

ALTER TABLE "ElectronicReceipt"
  ADD CONSTRAINT "ElectronicReceipt_receiptKind_check" CHECK ("receiptKind" IN ('consumer', 'business')),
  ADD CONSTRAINT "ElectronicReceipt_number_check" CHECK ("number" >= 1),
  ADD CONSTRAINT "ElectronicReceipt_status_check" CHECK ("status" IN ('pending', 'issued', 'rejected', 'unconfirmed')),
  -- A rejected receipt may keep issuedAt: the tax authority rejected it after the issue. An unconfirmed one found rejected by the tax authority, or never registered, has none.
  ADD CONSTRAINT "ElectronicReceipt_issuedAt_check" CHECK (
    ("status" = 'issued' AND "issuedAt" IS NOT NULL) OR ("status" IN ('pending', 'unconfirmed') AND "issuedAt" IS NULL) OR "status" = 'rejected'),
  ADD CONSTRAINT "ElectronicReceipt_currency_supported" CHECK ("currency" IN ('PEN', 'USD', 'COP', 'ARS', 'CLP', 'BRL')),
  ADD CONSTRAINT "ElectronicReceipt_amounts_check" CHECK ("taxableAmount" + "taxAmount" = "totalAmount"),
  ADD CONSTRAINT "ElectronicReceipt_amountsCheck_check" CHECK ("amountsCheck" IS NULL OR "amountsCheck" IN ('matches', 'tax_adjusted', 'total_differs')),
  -- The status is the core's own vocabulary and is constrained; the provider's code and text are opaque data (the code is bounded in length only).
  ADD CONSTRAINT "ElectronicReceipt_taxAuthorityStatus_check" CHECK ("taxAuthorityStatus" IS NULL OR "taxAuthorityStatus" IN ('pending', 'accepted', 'voided')),
  ADD CONSTRAINT "ElectronicReceipt_taxAuthorityCode_check" CHECK ("taxAuthorityCode" IS NULL OR length("taxAuthorityCode") <= 50),
  ADD CONSTRAINT "ElectronicReceipt_rejectionReason_check" CHECK (
    "rejectionReason" IS NULL OR "rejectionReason" IN ('provider_rejected', 'duplicate_number', 'tax_authority_rejected', 'not_registered')),
  ADD CONSTRAINT "ElectronicReceipt_providerMessage_check" CHECK ("providerMessage" IS NULL OR length("providerMessage") <= 2000),
  -- A receipt the tax authority rejects later keeps its XML.
  ADD CONSTRAINT "ElectronicReceipt_xmlStoredAt_check" CHECK ("xmlStoredAt" IS NULL OR "status" IN ('issued', 'rejected'));

ALTER TABLE "ElectronicReceiptXml"
  ADD CONSTRAINT "ElectronicReceiptXml_byteSize_check" CHECK ("byteSize" BETWEEN 1 AND 2097152);

-- Partial indexes: Prisma cannot declare them, so they exist only here.
-- At most one live receipt per order; after a rejection the order can be issued again.
CREATE UNIQUE INDEX "ElectronicReceipt_live_order_key" ON "ElectronicReceipt"("companyId", "orderId")
  WHERE "status" IN ('pending', 'issued', 'unconfirmed');
-- The scheduled checks: every due receipt has a nextCheckAt.
CREATE INDEX "ElectronicReceipt_due_check_idx" ON "ElectronicReceipt"("companyId", "nextCheckAt")
  WHERE "nextCheckAt" IS NOT NULL;

-- Tenant isolation (new tables: RLS is configured before anything is granted by default privileges)
ALTER TABLE "FiscalProfile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FiscalProfile" FORCE ROW LEVEL SECURITY;
CREATE POLICY fiscal_profile_company_isolation ON "FiscalProfile"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

ALTER TABLE "ReceiptSeries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReceiptSeries" FORCE ROW LEVEL SECURITY;
CREATE POLICY receipt_series_company_isolation ON "ReceiptSeries"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

ALTER TABLE "ElectronicReceipt" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ElectronicReceipt" FORCE ROW LEVEL SECURITY;
CREATE POLICY electronic_receipt_company_isolation ON "ElectronicReceipt"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

ALTER TABLE "ElectronicReceiptXml" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ElectronicReceiptXml" FORCE ROW LEVEL SECURITY;
CREATE POLICY electronic_receipt_xml_company_isolation ON "ElectronicReceiptXml"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

-- Cross-company listing for the scheduled checks: returns only company ids, so each check runs under RLS.
CREATE FUNCTION public.invoicing_companies_with_due_checks(check_time timestamptz)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT DISTINCT r."companyId" FROM public."ElectronicReceipt" r
  WHERE r."nextCheckAt" IS NOT NULL AND r."nextCheckAt" <= check_time
    AND (r."checkClaimedUntil" IS NULL OR r."checkClaimedUntil" <= check_time)
  ORDER BY r."companyId"
$$;
REVOKE ALL ON FUNCTION public.invoicing_companies_with_due_checks(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.invoicing_companies_with_due_checks(timestamptz) TO core_app;

COMMIT;
