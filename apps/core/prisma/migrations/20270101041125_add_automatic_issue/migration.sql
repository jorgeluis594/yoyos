-- Automatic issue: the setting, the request an order delivered with it on leaves, the public link of the issued document and when a factura was asked.
-- The columns are nullable without default, so they only need a brief catalog lock; the foreign keys take SHARE ROW EXCLUSIVE on the referenced
-- tables: the wait is bounded. Recovery from a timeout: prisma migrate resolve --rolled-back <migration>; deploy again.
-- The tables are created and RLS-enabled in one transaction because default privileges give core_app access immediately.
BEGIN;
SET LOCAL lock_timeout = '3s';

-- AlterTable
ALTER TABLE "Chat" ADD COLUMN     "invoiceRequestedAt" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "automaticIssueSince" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "invoiceRequestedAt" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "OrderDocumentRequest" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "orderId" UUID NOT NULL,
    "state" VARCHAR(20) NOT NULL,
    "reason" VARCHAR(40),
    "kind" VARCHAR(20),
    "attended" BOOLEAN NOT NULL,
    "dueAt" TIMESTAMPTZ(3),
    "firstFailedAt" TIMESTAMPTZ(3),
    "settledAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderDocumentRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SaleDocumentShare" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "saleDocumentId" UUID NOT NULL,
    "handedOverAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SaleDocumentShare_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OrderDocumentRequest_companyId_orderId_key" ON "OrderDocumentRequest"("companyId", "orderId");

-- CreateIndex
CREATE UNIQUE INDEX "SaleDocumentShare_companyId_saleDocumentId_key" ON "SaleDocumentShare"("companyId", "saleDocumentId");

-- AddForeignKey
ALTER TABLE "OrderDocumentRequest" ADD CONSTRAINT "OrderDocumentRequest_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderDocumentRequest" ADD CONSTRAINT "OrderDocumentRequest_companyId_orderId_fkey" FOREIGN KEY ("companyId", "orderId") REFERENCES "Order"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "SaleDocumentShare" ADD CONSTRAINT "SaleDocumentShare_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaleDocumentShare" ADD CONSTRAINT "SaleDocumentShare_companyId_saleDocumentId_fkey" FOREIGN KEY ("companyId", "saleDocumentId") REFERENCES "SaleDocument"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "OrderDocumentRequest" ADD CONSTRAINT "OrderDocumentRequest_state_check" CHECK ("state" IN ('waiting', 'due', 'issued', 'not_issued', 'skipped'));
ALTER TABLE "OrderDocumentRequest" ADD CONSTRAINT "OrderDocumentRequest_due_check" CHECK (("state" = 'due') = ("dueAt" IS NOT NULL));
ALTER TABLE "OrderDocumentRequest" ADD CONSTRAINT "OrderDocumentRequest_reason_check"
  CHECK (("state" = 'not_issued') = ("reason" IS NOT NULL) AND ("state" = 'not_issued') = ("kind" IS NOT NULL));

CREATE INDEX "OrderDocumentRequest_company_due_idx" ON "OrderDocumentRequest"("companyId", "dueAt") WHERE "state" = 'due';
CREATE INDEX "OrderDocumentRequest_due_company_idx" ON "OrderDocumentRequest"("dueAt", "companyId") WHERE "state" = 'due';

-- Tenant isolation
ALTER TABLE "OrderDocumentRequest" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OrderDocumentRequest" FORCE ROW LEVEL SECURITY;
CREATE POLICY order_document_request_company_isolation ON "OrderDocumentRequest"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);
ALTER TABLE "SaleDocumentShare" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SaleDocumentShare" FORCE ROW LEVEL SECURITY;
CREATE POLICY sale_document_share_company_isolation ON "SaleDocumentShare"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

-- The minute job lists the companies outside any of them; ids only.
CREATE FUNCTION public.orders_companies_with_due_documents(check_time timestamptz)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT DISTINCT r."companyId" FROM public."OrderDocumentRequest" r WHERE r."state" = 'due' AND r."dueAt" <= check_time ORDER BY 1
$$;
REVOKE ALL ON FUNCTION public.orders_companies_with_due_documents(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.orders_companies_with_due_documents(timestamptz) TO core_app;

-- The public link has no session: the unguessable id of the share says which company and document.
CREATE FUNCTION public.sale_document_of_share(share_id uuid)
RETURNS TABLE("companyId" uuid, "saleDocumentId" uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT s."companyId", s."saleDocumentId" FROM public."SaleDocumentShare" s WHERE s.id = share_id
$$;
REVOKE ALL ON FUNCTION public.sale_document_of_share(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sale_document_of_share(uuid) TO core_app;
COMMIT;
