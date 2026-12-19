-- Adds the sales note kind to the sale document and moves the series foreign key from the fiscal profile to the company, so a company without a fiscal profile has its sales note series.
-- Production holds boletas, facturas and both tax series: nothing is rewritten or deleted and no sales note series row is created here (it is created on first use). The tables hold a few hundred rows,
-- so the constraints are validated in the same short transaction, under a bounded lock wait.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- SaleDocument: the kind, the amounts a sales note does not have, and one note per order.
ALTER TABLE "SaleDocument" DROP CONSTRAINT "SaleDocument_kind_check";
ALTER TABLE "SaleDocument" ADD CONSTRAINT "SaleDocument_kind_check" CHECK ("kind" IN ('consumer', 'business', 'sales_note'));
ALTER TABLE "SaleDocument" ALTER COLUMN "taxableAmount" DROP NOT NULL,
ALTER COLUMN "taxAmount" DROP NOT NULL;
ALTER TABLE "SaleDocument" DROP CONSTRAINT "SaleDocument_amounts_check";
ALTER TABLE "SaleDocument" ADD CONSTRAINT "SaleDocument_amounts_check" CHECK (
  ("kind" = 'sales_note' AND "taxableAmount" IS NULL AND "taxAmount" IS NULL)
  OR ("kind" <> 'sales_note' AND "taxableAmount" IS NOT NULL AND "taxAmount" IS NOT NULL AND "taxableAmount" + "taxAmount" = "totalAmount"));
-- Partial unique index: Prisma cannot declare it.
CREATE UNIQUE INDEX "SaleDocument_sales_note_order_key" ON "SaleDocument"("companyId", "orderId") WHERE "kind" = 'sales_note';

-- DocumentSeries: belongs to the company, three kinds, and `providerCreated` only for the tax kinds.
ALTER TABLE "DocumentSeries" DROP CONSTRAINT "DocumentSeries_companyId_fkey";
ALTER TABLE "DocumentSeries" ADD CONSTRAINT "DocumentSeries_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DocumentSeries" ALTER COLUMN "providerCreated" DROP NOT NULL,
ALTER COLUMN "providerCreated" DROP DEFAULT;
ALTER TABLE "DocumentSeries" DROP CONSTRAINT "DocumentSeries_kind_check";
ALTER TABLE "DocumentSeries" ADD CONSTRAINT "DocumentSeries_kind_check" CHECK ("kind" IN ('consumer', 'business', 'sales_note'));
ALTER TABLE "DocumentSeries" ADD CONSTRAINT "DocumentSeries_provider_created_check" CHECK (("kind" = 'sales_note') = ("providerCreated" IS NULL));

COMMIT;
