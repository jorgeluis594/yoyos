-- Names only: the receipt vocabulary becomes the sale document and tax submission vocabulary. Production holds issued documents, their
-- series and XML, so everything is renamed in place and nothing is deleted. A rename rewrites the references inside CHECKs, indexes, keys
-- and policies but keeps their names, and never rewrites a function body, so those are renamed or recreated below.
-- The invoicing tables hold a few hundred rows; the Order statements are last and touch only orders that have a document.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- Fail closed: the tables are FORCE ROW LEVEL SECURITY and this runs with no app.company_id, so a role that does not bypass it would
-- rewrite no order lock and leave every existing lock with the old key.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'The migration role must bypass row level security';
  END IF;
END
$$;

-- Tables and columns
ALTER TABLE "ElectronicReceipt" RENAME TO "SaleDocument";
ALTER TABLE "SaleDocument" RENAME COLUMN "receiptKind" TO "kind";
ALTER TABLE "ElectronicReceiptXml" RENAME TO "TaxSubmissionXml";
ALTER TABLE "TaxSubmissionXml" RENAME COLUMN "receiptId" TO "saleDocumentId";
ALTER TABLE "ReceiptSeries" RENAME TO "DocumentSeries";
ALTER TABLE "DocumentSeries" RENAME COLUMN "receiptKind" TO "kind";
-- The frozen snapshot carries the same name as a top-level key and its strict reader now requires `kind`; only that key moves (the buyer's own `kind` is nested).
UPDATE "SaleDocument" SET "document" = ("document" - 'receiptKind') || jsonb_build_object('kind', "document" -> 'receiptKind') WHERE "document" ? 'receiptKind';

-- Primary keys and foreign keys (constraints; their indexes follow)
ALTER TABLE "SaleDocument" RENAME CONSTRAINT "ElectronicReceipt_pkey" TO "SaleDocument_pkey";
ALTER TABLE "SaleDocument" RENAME CONSTRAINT "ElectronicReceipt_companyId_fkey" TO "SaleDocument_companyId_fkey";
ALTER TABLE "SaleDocument" RENAME CONSTRAINT "ElectronicReceipt_companyId_orderId_fkey" TO "SaleDocument_companyId_orderId_fkey";
ALTER TABLE "TaxSubmissionXml" RENAME CONSTRAINT "ElectronicReceiptXml_pkey" TO "TaxSubmissionXml_pkey";
ALTER TABLE "TaxSubmissionXml" RENAME CONSTRAINT "ElectronicReceiptXml_companyId_fkey" TO "TaxSubmissionXml_companyId_fkey";
ALTER TABLE "TaxSubmissionXml" RENAME CONSTRAINT "ElectronicReceiptXml_companyId_receiptId_fkey" TO "TaxSubmissionXml_companyId_saleDocumentId_fkey";
ALTER TABLE "DocumentSeries" RENAME CONSTRAINT "ReceiptSeries_pkey" TO "DocumentSeries_pkey";
ALTER TABLE "DocumentSeries" RENAME CONSTRAINT "ReceiptSeries_companyId_fkey" TO "DocumentSeries_companyId_fkey";

-- Indexes
ALTER INDEX "ElectronicReceipt_companyId_orderId_requestedAt_idx" RENAME TO "SaleDocument_companyId_orderId_requestedAt_idx";
ALTER INDEX "ElectronicReceipt_companyId_id_key" RENAME TO "SaleDocument_companyId_id_key";
ALTER INDEX "ElectronicReceipt_companyId_series_number_key" RENAME TO "SaleDocument_companyId_series_number_key";
ALTER INDEX "ElectronicReceipt_live_order_key" RENAME TO "SaleDocument_live_order_key";
ALTER INDEX "ElectronicReceipt_own_order_key" RENAME TO "SaleDocument_own_order_key";
ALTER INDEX "ElectronicReceipt_due_check_idx" RENAME TO "SaleDocument_due_check_idx";

-- CHECKs
ALTER TABLE "SaleDocument" RENAME CONSTRAINT "ElectronicReceipt_receiptKind_check" TO "SaleDocument_kind_check";
ALTER TABLE "SaleDocument" RENAME CONSTRAINT "ElectronicReceipt_number_check" TO "SaleDocument_number_check";
ALTER TABLE "SaleDocument" RENAME CONSTRAINT "ElectronicReceipt_status_check" TO "SaleDocument_status_check";
ALTER TABLE "SaleDocument" RENAME CONSTRAINT "ElectronicReceipt_issuedAt_check" TO "SaleDocument_issuedAt_check";
ALTER TABLE "SaleDocument" RENAME CONSTRAINT "ElectronicReceipt_currency_supported" TO "SaleDocument_currency_supported";
ALTER TABLE "SaleDocument" RENAME CONSTRAINT "ElectronicReceipt_amounts_check" TO "SaleDocument_amounts_check";
ALTER TABLE "SaleDocument" RENAME CONSTRAINT "ElectronicReceipt_amountsCheck_check" TO "SaleDocument_amountsCheck_check";
ALTER TABLE "SaleDocument" RENAME CONSTRAINT "ElectronicReceipt_taxAuthorityStatus_check" TO "SaleDocument_taxAuthorityStatus_check";
ALTER TABLE "SaleDocument" RENAME CONSTRAINT "ElectronicReceipt_taxAuthorityCode_check" TO "SaleDocument_taxAuthorityCode_check";
ALTER TABLE "SaleDocument" RENAME CONSTRAINT "ElectronicReceipt_rejectionReason_check" TO "SaleDocument_rejectionReason_check";
ALTER TABLE "SaleDocument" RENAME CONSTRAINT "ElectronicReceipt_providerMessage_check" TO "SaleDocument_providerMessage_check";
ALTER TABLE "SaleDocument" RENAME CONSTRAINT "ElectronicReceipt_xmlStoredAt_check" TO "SaleDocument_xmlStoredAt_check";
ALTER TABLE "SaleDocument" RENAME CONSTRAINT "ElectronicReceipt_pdfSource_check" TO "SaleDocument_pdfSource_check";
ALTER TABLE "TaxSubmissionXml" RENAME CONSTRAINT "ElectronicReceiptXml_byteSize_check" TO "TaxSubmissionXml_byteSize_check";
ALTER TABLE "DocumentSeries" RENAME CONSTRAINT "ReceiptSeries_receiptKind_check" TO "DocumentSeries_kind_check";
ALTER TABLE "DocumentSeries" RENAME CONSTRAINT "ReceiptSeries_series_check" TO "DocumentSeries_series_check";
ALTER TABLE "DocumentSeries" RENAME CONSTRAINT "ReceiptSeries_nextNumber_check" TO "DocumentSeries_nextNumber_check";

-- Constraints this file does not name: PostgreSQL 18 stores NOT NULL as named constraints (`ReceiptSeries_companyId_not_null`), which a table rename keeps.
-- Whatever still carries an old table name gets the new one; the same rename applies to the renamed columns in a name.
DO $$
DECLARE
  entry record;
  renamed text;
BEGIN
  FOR entry IN
    SELECT c.conname, c.conrelid::regclass::text AS relation FROM pg_constraint c
    WHERE c.conrelid IN ('public."SaleDocument"'::regclass, 'public."TaxSubmissionXml"'::regclass, 'public."DocumentSeries"'::regclass)
      AND (c.conname LIKE 'ElectronicReceipt%' OR c.conname LIKE 'ReceiptSeries%')
  LOOP
    renamed := replace(replace(replace(replace(replace(entry.conname, 'ElectronicReceiptXml', 'TaxSubmissionXml'), 'ElectronicReceipt', 'SaleDocument'), 'ReceiptSeries', 'DocumentSeries'),
      '_receiptKind_', '_kind_'), '_receiptId_', '_saleDocumentId_');
    EXECUTE format('ALTER TABLE %s RENAME CONSTRAINT %I TO %I', entry.relation, entry.conname, renamed);
  END LOOP;
END
$$;

-- Policies (the grants follow the tables)
ALTER POLICY electronic_receipt_company_isolation ON "SaleDocument" RENAME TO sale_document_company_isolation;
ALTER POLICY electronic_receipt_xml_company_isolation ON "TaxSubmissionXml" RENAME TO tax_submission_xml_company_isolation;
ALTER POLICY receipt_series_company_isolation ON "DocumentSeries" RENAME TO document_series_company_isolation;

-- The cross-company listing for the scheduled checks: same name, signature and privileges, body over the renamed table.
CREATE OR REPLACE FUNCTION public.invoicing_companies_with_due_checks(check_time timestamptz)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT DISTINCT d."companyId" FROM public."SaleDocument" d
  WHERE d."nextCheckAt" IS NOT NULL AND d."nextCheckAt" <= check_time
    AND (d."checkClaimedUntil" IS NULL OR d."checkClaimedUntil" <= check_time)
  ORDER BY d."companyId"
$$;
REVOKE ALL ON FUNCTION public.invoicing_companies_with_due_checks(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.invoicing_companies_with_due_checks(timestamptz) TO core_app;

-- Order, last: the column rename is catalog-only and holds its lock until commit, so the key rewrite is driven from the documents and
-- touches only the orders that have one (the (companyId, id) unique index of Order).
ALTER TABLE "Order" RENAME COLUMN "receiptLock" TO "taxSubmissionLock";
UPDATE "Order" o SET "taxSubmissionLock" = ("taxSubmissionLock" - 'receiptId') || jsonb_build_object('saleDocumentId', "taxSubmissionLock" -> 'receiptId')
  FROM (SELECT DISTINCT "companyId", "orderId" FROM "SaleDocument") d
  WHERE o."companyId" = d."companyId" AND o.id = d."orderId" AND o."taxSubmissionLock" IS NOT NULL AND o."taxSubmissionLock" ? 'receiptId';

COMMIT;
