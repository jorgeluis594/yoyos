-- The server commands that list and check documents with a problem: the submission keeps when a check last looked it up, and one function lists the
-- companies that have a problem. Additive.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- AlterTable
ALTER TABLE "TaxSubmission" ADD COLUMN     "lastCheckedAt" TIMESTAMPTZ(3);

-- The companies the list has to visit. Only ids leave it, so each company is read under its RLS. The problem states are the same text as in
-- `invoicing_companies_with_due_alerts`; an issued submission with a live claim is between its lookup and its XML step: its check still runs.
CREATE FUNCTION public.invoicing_companies_with_tax_document_problems(check_time timestamptz)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT DISTINCT s."companyId" FROM public."TaxSubmission" s
  WHERE (s.status = 'rejected'
      OR (s.status = 'unconfirmed' AND s."failureReason" IS NOT NULL)
      OR (s.status = 'queued' AND s."nextCheckAt" IS NULL)
      OR (s.status = 'issued' AND s."nextCheckAt" IS NULL AND (s."taxAuthorityStatus" = 'pending' OR s."xmlStoredAt" IS NULL)))
    AND NOT (s.status = 'issued' AND s."checkClaimedUntil" IS NOT NULL AND s."checkClaimedUntil" > check_time)
  ORDER BY 1
$$;
REVOKE ALL ON FUNCTION public.invoicing_companies_with_tax_document_problems(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.invoicing_companies_with_tax_document_problems(timestamptz) TO core_app;

COMMIT;
