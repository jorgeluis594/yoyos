-- The delivery to the tax authority leaves the sale document: every boleta and factura gets one TaxSubmission row that owns the states, sends, lookups,
-- schedule, provider record and tax authority answer, and the SaleDocument keeps only the document. Production holds issued documents, so the delivery
-- columns are copied, checked value by value and only then dropped. The tables hold a few hundred rows, so copy and DDL share one short transaction.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- Fail closed: SaleDocument is FORCE ROW LEVEL SECURITY and this runs with no app.company_id, so a role that does not bypass it would copy nothing
-- and the drop below would lose every document's delivery state.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'The migration role must bypass row level security';
  END IF;
END
$$;

-- Both tables the migration changes are locked up front: an old worker's XML transaction writes both and would otherwise deadlock with the later DROP COLUMN.
LOCK TABLE "SaleDocument", "TaxSubmissionXml" IN ACCESS EXCLUSIVE MODE;
-- The new foreign key to "Company" takes a lock on it too: taken here, an old instance holding a Company row lock cannot deadlock with the migration.
LOCK TABLE "Company" IN SHARE ROW EXCLUSIVE MODE;

-- CreateTable, secured before any row exists
CREATE TABLE "TaxSubmission" (
    "saleDocumentId" UUID NOT NULL,
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "status" TEXT NOT NULL,
    "issuedAt" TIMESTAMPTZ(3),
    "unconfirmedAt" TIMESTAMPTZ(3),
    "rejectedAt" TIMESTAMPTZ(3),
    "amountsCheck" TEXT,
    "provider" JSONB,
    "taxAuthorityStatus" TEXT,
    "taxAuthorityCode" TEXT,
    "taxAuthorityDescription" TEXT,
    "rejectionReason" TEXT,
    "providerMessage" TEXT,
    "nextCheckAt" TIMESTAMPTZ(3),
    "checkClaimedUntil" TIMESTAMPTZ(3),
    "xmlStoredAt" TIMESTAMPTZ(3),
    "lastSentAt" TIMESTAMPTZ(3),
    "overdueLoggedAt" TIMESTAMPTZ(3),

    CONSTRAINT "TaxSubmission_pkey" PRIMARY KEY ("saleDocumentId")
);

-- CreateIndex
CREATE UNIQUE INDEX "TaxSubmission_companyId_saleDocumentId_key" ON "TaxSubmission"("companyId", "saleDocumentId");

-- AddForeignKey
ALTER TABLE "TaxSubmission" ADD CONSTRAINT "TaxSubmission_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TaxSubmission" ADD CONSTRAINT "TaxSubmission_companyId_saleDocumentId_fkey" FOREIGN KEY ("companyId", "saleDocumentId") REFERENCES "SaleDocument"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "TaxSubmission" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TaxSubmission" FORCE ROW LEVEL SECURITY;
CREATE POLICY tax_submission_company_isolation ON "TaxSubmission"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

-- Copy: every column by name on both sides. Only boletas and facturas have a delivery.
INSERT INTO "TaxSubmission" ("saleDocumentId", "companyId", "status", "issuedAt", "unconfirmedAt", "rejectedAt", "amountsCheck", "provider", "taxAuthorityStatus", "taxAuthorityCode",
  "taxAuthorityDescription", "rejectionReason", "providerMessage", "nextCheckAt", "checkClaimedUntil", "xmlStoredAt", "lastSentAt", "overdueLoggedAt")
SELECT "id", "companyId", "status", "issuedAt", "unconfirmedAt", "rejectedAt", "amountsCheck", "provider", "taxAuthorityStatus", "taxAuthorityCode",
  "taxAuthorityDescription", "rejectionReason", "providerMessage", "nextCheckAt", "checkClaimedUntil", "xmlStoredAt", "lastSentAt", "overdueLoggedAt"
FROM "SaleDocument" WHERE "kind" IN ('consumer', 'business');

-- Verify values, not only counts: a mistake in a column list would shift data a count cannot see.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "SaleDocument" d LEFT JOIN "TaxSubmission" s ON s."saleDocumentId" = d."id"
    WHERE d."kind" IN ('consumer', 'business') AND (
      s."saleDocumentId" IS NULL OR s."companyId" IS DISTINCT FROM d."companyId" OR s."status" IS DISTINCT FROM d."status" OR s."issuedAt" IS DISTINCT FROM d."issuedAt"
      OR s."unconfirmedAt" IS DISTINCT FROM d."unconfirmedAt" OR s."rejectedAt" IS DISTINCT FROM d."rejectedAt" OR s."amountsCheck" IS DISTINCT FROM d."amountsCheck"
      OR s."provider" IS DISTINCT FROM d."provider" OR s."taxAuthorityStatus" IS DISTINCT FROM d."taxAuthorityStatus" OR s."taxAuthorityCode" IS DISTINCT FROM d."taxAuthorityCode"
      OR s."taxAuthorityDescription" IS DISTINCT FROM d."taxAuthorityDescription" OR s."rejectionReason" IS DISTINCT FROM d."rejectionReason"
      OR s."providerMessage" IS DISTINCT FROM d."providerMessage" OR s."nextCheckAt" IS DISTINCT FROM d."nextCheckAt" OR s."checkClaimedUntil" IS DISTINCT FROM d."checkClaimedUntil"
      OR s."xmlStoredAt" IS DISTINCT FROM d."xmlStoredAt" OR s."lastSentAt" IS DISTINCT FROM d."lastSentAt" OR s."overdueLoggedAt" IS DISTINCT FROM d."overdueLoggedAt")
  ) OR EXISTS (SELECT 1 FROM "TaxSubmission" s LEFT JOIN "SaleDocument" d ON d."id" = s."saleDocumentId" WHERE d."id" IS NULL) THEN
    RAISE EXCEPTION 'The copy of the delivery state into TaxSubmission does not match SaleDocument';
  END IF;
END
$$;

-- The CHECKs move with the columns, added after the copy so they validate the copied rows.
ALTER TABLE "TaxSubmission"
  ADD CONSTRAINT "TaxSubmission_status_check" CHECK ("status" IN ('queued', 'unconfirmed', 'issued', 'rejected')),
  -- A rejected submission may keep issuedAt: the tax authority rejected it after the issue.
  ADD CONSTRAINT "TaxSubmission_issuedAt_check" CHECK (
    ("status" = 'issued' AND "issuedAt" IS NOT NULL) OR ("status" IN ('queued', 'unconfirmed') AND "issuedAt" IS NULL) OR "status" = 'rejected'),
  ADD CONSTRAINT "TaxSubmission_amountsCheck_check" CHECK ("amountsCheck" IS NULL OR "amountsCheck" IN ('matches', 'tax_adjusted', 'total_differs')),
  ADD CONSTRAINT "TaxSubmission_taxAuthorityStatus_check" CHECK ("taxAuthorityStatus" IS NULL OR "taxAuthorityStatus" IN ('pending', 'accepted', 'voided')),
  ADD CONSTRAINT "TaxSubmission_taxAuthorityCode_check" CHECK ("taxAuthorityCode" IS NULL OR length("taxAuthorityCode") <= 50),
  ADD CONSTRAINT "TaxSubmission_rejectionReason_check" CHECK (
    "rejectionReason" IS NULL OR "rejectionReason" IN ('provider_rejected', 'duplicate_number', 'tax_authority_rejected', 'not_registered')),
  ADD CONSTRAINT "TaxSubmission_providerMessage_check" CHECK ("providerMessage" IS NULL OR length("providerMessage") <= 2000),
  -- A submission the tax authority rejects later keeps its XML.
  ADD CONSTRAINT "TaxSubmission_xmlStoredAt_check" CHECK ("xmlStoredAt" IS NULL OR "status" IN ('issued', 'rejected'));

-- The XML belongs to its submission.
ALTER TABLE "TaxSubmissionXml" DROP CONSTRAINT "TaxSubmissionXml_companyId_saleDocumentId_fkey";
ALTER TABLE "TaxSubmissionXml" ADD CONSTRAINT "TaxSubmissionXml_companyId_saleDocumentId_fkey" FOREIGN KEY ("companyId", "saleDocumentId") REFERENCES "TaxSubmission"("companyId", "saleDocumentId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- Partial indexes: Prisma cannot declare them.
CREATE INDEX "TaxSubmission_due_check_idx" ON "TaxSubmission"("companyId", "nextCheckAt") WHERE "nextCheckAt" IS NOT NULL;
DROP INDEX "SaleDocument_due_check_idx";
DROP INDEX "SaleDocument_live_order_key";
-- One own-PDF boleta or factura per order, whatever its state. Orders issued before the own PDF may hold several attempts, which stay valid.
DROP INDEX "SaleDocument_own_order_key";
CREATE UNIQUE INDEX "SaleDocument_tax_order_key" ON "SaleDocument"("companyId", "orderId") WHERE "kind" IN ('consumer', 'business') AND "pdfSource" = 'own';

-- The cross-company listing for the scheduled checks now reads one table.
CREATE OR REPLACE FUNCTION public.invoicing_companies_with_due_checks(check_time timestamptz)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT DISTINCT s."companyId" FROM public."TaxSubmission" s
  WHERE s."nextCheckAt" IS NOT NULL AND s."nextCheckAt" <= check_time
    AND (s."checkClaimedUntil" IS NULL OR s."checkClaimedUntil" <= check_time)
  ORDER BY s."companyId"
$$;
REVOKE ALL ON FUNCTION public.invoicing_companies_with_due_checks(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.invoicing_companies_with_due_checks(timestamptz) TO core_app;

-- Drop from SaleDocument: the moved CHECKs, then the columns (catalog-only).
ALTER TABLE "SaleDocument"
  DROP CONSTRAINT "SaleDocument_status_check",
  DROP CONSTRAINT "SaleDocument_issuedAt_check",
  DROP CONSTRAINT "SaleDocument_amountsCheck_check",
  DROP CONSTRAINT "SaleDocument_taxAuthorityStatus_check",
  DROP CONSTRAINT "SaleDocument_taxAuthorityCode_check",
  DROP CONSTRAINT "SaleDocument_rejectionReason_check",
  DROP CONSTRAINT "SaleDocument_providerMessage_check",
  DROP CONSTRAINT "SaleDocument_xmlStoredAt_check";
ALTER TABLE "SaleDocument"
  DROP COLUMN "status", DROP COLUMN "issuedAt", DROP COLUMN "unconfirmedAt", DROP COLUMN "rejectedAt", DROP COLUMN "amountsCheck", DROP COLUMN "provider",
  DROP COLUMN "taxAuthorityStatus", DROP COLUMN "taxAuthorityCode", DROP COLUMN "taxAuthorityDescription", DROP COLUMN "rejectionReason", DROP COLUMN "providerMessage",
  DROP COLUMN "nextCheckAt", DROP COLUMN "checkClaimedUntil", DROP COLUMN "xmlStoredAt", DROP COLUMN "lastSentAt", DROP COLUMN "overdueLoggedAt";

COMMIT;
