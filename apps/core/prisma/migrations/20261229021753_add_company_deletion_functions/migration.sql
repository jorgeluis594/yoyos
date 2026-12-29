-- Functions only: no table is locked.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- The worker finds the businesses being deleted across companies. Only ids and dates leave, so each one is then read and deleted under its own RLS.
CREATE FUNCTION public.list_companies_marked_for_deletion()
RETURNS TABLE ("companyId" uuid, "requestedAt" timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT c.id, c."deletionRequestedAt" FROM public."Company" c
  WHERE c."deletionRequestedAt" IS NOT NULL
  ORDER BY c."deletionRequestedAt", c.id
$$;
REVOKE ALL ON FUNCTION public.list_companies_marked_for_deletion() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_companies_marked_for_deletion() TO core_app;

-- core_app has no DELETE on these three tables (stock history is append-only in daily use), so this is the only way to delete them, and only for a marked company.
CREATE FUNCTION public.delete_marked_company_records(company uuid, batch int)
RETURNS int
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  deleted int;
  total int;
BEGIN
  PERFORM 1 FROM public."Company" c WHERE c.id = company AND c."deletionRequestedAt" IS NOT NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The company is not marked for deletion';
  END IF;

  DELETE FROM public."StockMovement" WHERE ctid IN (SELECT ctid FROM public."StockMovement" WHERE "companyId" = company LIMIT batch);
  GET DIAGNOSTICS total = ROW_COUNT;
  DELETE FROM public."StockAdjustment" WHERE ctid IN (SELECT ctid FROM public."StockAdjustment" WHERE "companyId" = company LIMIT batch - total);
  GET DIAGNOSTICS deleted = ROW_COUNT;
  total := total + deleted;
  DELETE FROM public."BusinessFeature" WHERE ctid IN (SELECT ctid FROM public."BusinessFeature" WHERE "companyId" = company LIMIT batch - total);
  GET DIAGNOSTICS deleted = ROW_COUNT;
  RETURN total + deleted;
END
$$;
REVOKE ALL ON FUNCTION public.delete_marked_company_records(uuid, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_marked_company_records(uuid, int) TO core_app;

-- The lists of companies for background work leave out the ones being deleted. Same signatures, so their grants stay.
CREATE OR REPLACE FUNCTION public.list_companies_with_expired_catalog_orders(cutoff timestamptz)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT DISTINCT o."companyId" FROM public."Order" o
  WHERE NOT EXISTS (SELECT 1 FROM public."Company" c WHERE c.id = o."companyId" AND c."deletionRequestedAt" IS NOT NULL)
    AND o."fromCatalog" AND o."checkoutConfirmedAt" IS NULL AND o."createdAt" < cutoff
    AND NOT EXISTS (SELECT 1 FROM public."Payment" p WHERE p."orderId" = o.id)
$$;

CREATE OR REPLACE FUNCTION public.companies_with_expired_message_traces(p_cutoff timestamptz)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT t."companyId" FROM (
    SELECT "companyId" FROM public."MessageTrace" WHERE "expiresAt" < p_cutoff
    UNION
    SELECT "companyId" FROM public."MessageMaskedText" WHERE "expiresAt" < p_cutoff
  ) t
  WHERE NOT EXISTS (SELECT 1 FROM public."Company" c WHERE c.id = t."companyId" AND c."deletionRequestedAt" IS NOT NULL)
$$;

CREATE OR REPLACE FUNCTION public.companies_with_expired_wallet_payments(p_cutoff timestamptz)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$ SELECT DISTINCT w."companyId" FROM public."WalletPaymentEvent" w WHERE w."occurredAt" < p_cutoff AND NOT EXISTS (SELECT 1 FROM public."Company" c WHERE c.id = w."companyId" AND c."deletionRequestedAt" IS NOT NULL) $$;

CREATE OR REPLACE FUNCTION public.companies_with_expired_screenshot_cases(p_cutoff timestamptz)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT DISTINCT s."companyId" FROM public."ScreenshotCase" s WHERE s."expiresAt" < p_cutoff AND NOT EXISTS (SELECT 1 FROM public."Company" c WHERE c.id = s."companyId" AND c."deletionRequestedAt" IS NOT NULL)
$$;

CREATE OR REPLACE FUNCTION public.list_companies_with_overdue_stock_deductions()
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT DISTINCT o."companyId" FROM public."Order" o
  JOIN public."BranchStockWarehouse" v ON v."companyId" = o."companyId" AND v."branchId" = o."branchId"
  WHERE NOT EXISTS (SELECT 1 FROM public."Company" c WHERE c.id = o."companyId" AND c."deletionRequestedAt" IS NOT NULL)
    AND NOT o.cancelled AND o."deliveryStatus" = 'pending'
    AND ((NOT o."stockDeducted"
      AND (
        (SELECT coalesce(sum(p.amount), 0) FROM public."Payment" p
           WHERE p."companyId" = o."companyId" AND p."orderId" = o.id AND p.status = 'confirmed') >= o.total
        OR EXISTS (SELECT 1 FROM public."Payment" p WHERE p."companyId" = o."companyId" AND p."orderId" = o.id
           AND p.status = 'confirmed' AND p."deductStockIfPartial")
      )
      AND NOT EXISTS (SELECT 1 FROM public."OrderItem" i
           LEFT JOIN public."WarehouseStock" s
             ON s."warehouseId" = v."warehouseId" AND s."variantId" = i."variantId" AND s."companyId" = i."companyId"
           WHERE i."companyId" = o."companyId" AND i."orderId" = o.id AND coalesce(s.quantity, 0) < i.quantity))
    OR (o."stockDeducted"
      AND EXISTS (SELECT 1 FROM public."OrderItem" i
           WHERE i."companyId" = o."companyId" AND i."orderId" = o.id AND i."stockDeductedQuantity" < i.quantity)
      AND NOT EXISTS (SELECT 1 FROM public."OrderItem" i
           LEFT JOIN public."WarehouseStock" s
             ON s."warehouseId" = o."stockWarehouseId" AND s."variantId" = i."variantId" AND s."companyId" = i."companyId"
           WHERE i."companyId" = o."companyId" AND i."orderId" = o.id AND i."stockDeductedQuantity" < i.quantity
             AND coalesce(s.quantity, 0) < i.quantity - i."stockDeductedQuantity")))
$$;

CREATE OR REPLACE FUNCTION public.invoicing_companies_with_due_checks(check_time timestamptz)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT DISTINCT s."companyId" FROM public."TaxSubmission" s
  WHERE NOT EXISTS (SELECT 1 FROM public."Company" c WHERE c.id = s."companyId" AND c."deletionRequestedAt" IS NOT NULL)
    AND s."nextCheckAt" IS NOT NULL AND s."nextCheckAt" <= check_time
    AND (s."checkClaimedUntil" IS NULL OR s."checkClaimedUntil" <= check_time)
  ORDER BY s."companyId"
$$;

CREATE OR REPLACE FUNCTION public.invoicing_companies_with_due_alerts(check_time timestamptz)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT t."companyId" FROM (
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
  ) t
  WHERE NOT EXISTS (SELECT 1 FROM public."Company" c WHERE c.id = t."companyId" AND c."deletionRequestedAt" IS NOT NULL)
  ORDER BY 1
$$;

CREATE OR REPLACE FUNCTION public.list_connected_social_accounts(not_imported_since timestamptz)
RETURNS TABLE ("companyId" uuid, "connectionId" uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ SELECT c."companyId", c.id FROM public."SocialAccountConnection" c
      WHERE NOT EXISTS (SELECT 1 FROM public."Company" m WHERE m.id = c."companyId" AND m."deletionRequestedAt" IS NOT NULL)
        AND c.status = 'connected' AND (c."lastImportSucceededAt" IS NULL OR c."lastImportSucceededAt" < not_imported_since) $$;

COMMIT;
