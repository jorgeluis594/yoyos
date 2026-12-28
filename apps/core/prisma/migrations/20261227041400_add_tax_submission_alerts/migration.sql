-- One row per boleta or factura and problem records that the founder was told about it, and the submission keeps why its last send or lookup gave no
-- verdict. Additive. TaxSubmission holds a few hundred rows, so columns, table, indexes and existing rows go in one short transaction.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- Fail closed: TaxSubmission is FORCE ROW LEVEL SECURITY and this runs with no app.company_id, so a role that does not bypass it would mark no existing
-- problem and every old one would be emailed after the deploy.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'The migration role must bypass row level security';
  END IF;
END
$$;

-- AlterTable
ALTER TABLE "TaxSubmission" ADD COLUMN     "failureReason" TEXT;
ALTER TABLE "TaxSubmission" ADD CONSTRAINT "TaxSubmission_failureReason_check" CHECK ("failureReason" IS NULL OR "failureReason" IN
  ('no_response', 'error_response', 'other_number', 'number_taken', 'access_refused', 'access_unreadable', 'no_connection', 'not_recorded'));

-- CreateTable, secured in the same transaction
CREATE TABLE "TaxSubmissionAlert" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "saleDocumentId" UUID NOT NULL,
    "problem" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "startedAt" TIMESTAMPTZ(3) NOT NULL,
    "status" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "TaxSubmissionAlert_pkey" PRIMARY KEY ("companyId","saleDocumentId","problem"),
    CONSTRAINT "TaxSubmissionAlert_problem_check" CHECK ("problem" IN ('unconfirmed', 'rejected', 'checks_stopped', 'send_stopped')),
    CONSTRAINT "TaxSubmissionAlert_reason_check" CHECK ("reason" IN
      ('no_response', 'error_response', 'other_number', 'number_taken', 'access_refused', 'access_unreadable', 'no_connection', 'not_recorded',
       'provider_rejected', 'duplicate_number', 'tax_authority_rejected', 'tax_authority_rejected_after_issue',
       'tax_authority_silent', 'xml_missing', 'tax_authority_silent_and_xml_missing')),
    CONSTRAINT "TaxSubmissionAlert_status_check" CHECK ("status" IN ('pending', 'sent', 'failed', 'skipped'))
);

-- AddForeignKey
ALTER TABLE "TaxSubmissionAlert" ADD CONSTRAINT "TaxSubmissionAlert_companyId_saleDocumentId_fkey" FOREIGN KEY ("companyId", "saleDocumentId") REFERENCES "TaxSubmission"("companyId", "saleDocumentId") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "TaxSubmissionAlert" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TaxSubmissionAlert" FORCE ROW LEVEL SECURITY;
CREATE POLICY tax_submission_alert_company_isolation ON "TaxSubmissionAlert"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

-- Partial indexes: Prisma cannot declare them.
CREATE INDEX "TaxSubmissionAlert_pending_idx" ON "TaxSubmissionAlert"("companyId") WHERE "status" = 'pending';

-- Existing doubts get a reason, so they are problems like the new ones.
UPDATE "TaxSubmission" SET "failureReason" = 'not_recorded' WHERE "status" = 'unconfirmed';

-- The problem states: the same text in the index, the function and the repository.
CREATE INDEX "TaxSubmission_problem_idx" ON "TaxSubmission"("companyId") WHERE
  status = 'rejected'
  OR (status = 'unconfirmed' AND "failureReason" IS NOT NULL)
  OR (status = 'queued' AND "nextCheckAt" IS NULL)
  OR (status = 'issued' AND "nextCheckAt" IS NULL AND ("taxAuthorityStatus" = 'pending' OR "xmlStoredAt" IS NULL));

-- Nothing from before this migration is emailed: every problem that exists already has its alert, as skipped.
INSERT INTO "TaxSubmissionAlert" ("companyId", "saleDocumentId", "problem", "reason", "startedAt", "status")
SELECT s."companyId", s."saleDocumentId",
  CASE s.status WHEN 'rejected' THEN 'rejected' WHEN 'unconfirmed' THEN 'unconfirmed' WHEN 'queued' THEN 'send_stopped' ELSE 'checks_stopped' END,
  CASE s.status
    WHEN 'rejected' THEN CASE
      WHEN s."rejectionReason" = 'tax_authority_rejected' AND s."issuedAt" IS NOT NULL THEN 'tax_authority_rejected_after_issue'
      WHEN s."rejectionReason" IN ('duplicate_number', 'tax_authority_rejected') THEN s."rejectionReason"
      ELSE 'provider_rejected' END
    WHEN 'issued' THEN CASE
      WHEN s."taxAuthorityStatus" = 'pending' AND s."xmlStoredAt" IS NULL THEN 'tax_authority_silent_and_xml_missing'
      WHEN s."taxAuthorityStatus" = 'pending' THEN 'tax_authority_silent'
      ELSE 'xml_missing' END
    ELSE coalesce(s."failureReason", 'not_recorded') END,
  coalesce(CASE s.status WHEN 'rejected' THEN s."rejectedAt" WHEN 'unconfirmed' THEN s."unconfirmedAt" WHEN 'issued' THEN s."issuedAt" + interval '3 days' END, d."requestedAt"),
  'skipped'
FROM "TaxSubmission" s JOIN "SaleDocument" d ON d."companyId" = s."companyId" AND d.id = s."saleDocumentId"
WHERE s.status = 'rejected'
  OR (s.status = 'unconfirmed' AND s."failureReason" IS NOT NULL)
  OR (s.status = 'queued' AND s."nextCheckAt" IS NULL)
  OR (s.status = 'issued' AND s."nextCheckAt" IS NULL AND (s."taxAuthorityStatus" = 'pending' OR s."xmlStoredAt" IS NULL));

-- The companies the alert job has to visit: a problem without its alert, or an alert still to be sent. Only ids leave it, so each company is read under its
-- RLS. An issued submission with a live claim is between its lookup and its XML step: it looks stopped while the check still runs.
CREATE FUNCTION public.invoicing_companies_with_due_alerts(check_time timestamptz)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT s."companyId" FROM public."TaxSubmission" s
  WHERE (s.status = 'rejected'
      OR (s.status = 'unconfirmed' AND s."failureReason" IS NOT NULL)
      OR (s.status = 'queued' AND s."nextCheckAt" IS NULL)
      OR (s.status = 'issued' AND s."nextCheckAt" IS NULL AND (s."taxAuthorityStatus" = 'pending' OR s."xmlStoredAt" IS NULL)))
    AND NOT (s.status = 'issued' AND s."checkClaimedUntil" IS NOT NULL AND s."checkClaimedUntil" > check_time)
    AND NOT EXISTS (SELECT 1 FROM public."TaxSubmissionAlert" a WHERE a."companyId" = s."companyId" AND a."saleDocumentId" = s."saleDocumentId"
      AND a.problem = CASE s.status WHEN 'rejected' THEN 'rejected' WHEN 'unconfirmed' THEN 'unconfirmed' WHEN 'queued' THEN 'send_stopped' ELSE 'checks_stopped' END)
  UNION
  SELECT a."companyId" FROM public."TaxSubmissionAlert" a WHERE a.status = 'pending'
  ORDER BY 1
$$;
REVOKE ALL ON FUNCTION public.invoicing_companies_with_due_alerts(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.invoicing_companies_with_due_alerts(timestamptz) TO core_app;

COMMIT;
