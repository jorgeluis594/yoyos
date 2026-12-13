-- Prisma runs this file in one transaction: the locks on "Payment" last the whole migration. Acceptable while no business operates in production (docs/drafts/medios-de-pago-como-tabla-varios-medios-technical.md §7).
SET lock_timeout = '5s';

-- DropIndex
DROP INDEX "Payment_companyId_orderId_covering_idx";

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "paymentMethodId" UUID,
ADD COLUMN     "paymentMethodName" VARCHAR(80);

-- CreateTable
CREATE TABLE "CompanyPaymentMethod" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "kind" TEXT NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "nameKey" TEXT NOT NULL,
    "visibleToBuyers" BOOLEAN NOT NULL,
    "position" INTEGER NOT NULL,
    "walletProvider" TEXT,
    "imageId" UUID,
    "details" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(6) NOT NULL,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    "deletedAt" TIMESTAMPTZ(6),

    CONSTRAINT "CompanyPaymentMethod_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
-- Two current methods of a company cannot share a name key; a deleted one frees it. Not expressible in schema.prisma (WHERE).
CREATE UNIQUE INDEX "CompanyPaymentMethod_companyId_nameKey_current_key" ON "CompanyPaymentMethod"("companyId", "nameKey") WHERE "deletedAt" IS NULL;

-- CreateIndex
CREATE INDEX "CompanyPaymentMethod_companyId_position_current_idx" ON "CompanyPaymentMethod"("companyId", "position") WHERE "deletedAt" IS NULL;

-- CreateIndex
CREATE UNIQUE INDEX "CompanyPaymentMethod_companyId_id_key" ON "CompanyPaymentMethod"("companyId", "id");

-- CreateIndex
-- The sales summary reads payments of a window index-only; the copied method name joins the INCLUDE list (docs/assistants.md). Not expressible in schema.prisma (INCLUDE).
CREATE INDEX "Payment_companyId_orderId_covering_idx" ON "Payment" ("companyId", "orderId") INCLUDE (status, amount, method, "walletProvider", "paymentMethodName");

-- AddForeignKey
ALTER TABLE "CompanyPaymentMethod" ADD CONSTRAINT "CompanyPaymentMethod_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyPaymentMethod" ADD CONSTRAINT "CompanyPaymentMethod_companyId_imageId_fkey" FOREIGN KEY ("companyId", "imageId") REFERENCES "Image"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_companyId_paymentMethodId_fkey" FOREIGN KEY ("companyId", "paymentMethodId") REFERENCES "CompanyPaymentMethod"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- Constraints of the list
ALTER TABLE "CompanyPaymentMethod" ADD CONSTRAINT "CompanyPaymentMethod_kind_valid" CHECK ("kind" IN ('digital_wallet', 'bank_transfer', 'cash'));
ALTER TABLE "CompanyPaymentMethod" ADD CONSTRAINT "CompanyPaymentMethod_position_valid" CHECK ("position" >= 0);
ALTER TABLE "CompanyPaymentMethod" ADD CONSTRAINT "CompanyPaymentMethod_wallet_provider_valid" CHECK ("walletProvider" IS NULL OR "kind" = 'digital_wallet');
ALTER TABLE "CompanyPaymentMethod" ADD CONSTRAINT "CompanyPaymentMethod_cash_shape_valid" CHECK ("kind" <> 'cash' OR ("visibleToBuyers" = false AND "imageId" IS NULL));
ALTER TABLE "CompanyPaymentMethod" ADD CONSTRAINT "CompanyPaymentMethod_wallet_image_valid" CHECK ("kind" <> 'digital_wallet' OR "imageId" IS NOT NULL);

-- A payment keeps the method id and the copied name together or neither, and only once confirmed (or voided afterwards).
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_payment_method_pair_valid" CHECK (("paymentMethodId" IS NULL) = ("paymentMethodName" IS NULL));
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_payment_method_status_valid" CHECK ("paymentMethodId" IS NULL OR "status" IN ('confirmed', 'voided'));

-- Tenant isolation
ALTER TABLE "CompanyPaymentMethod" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CompanyPaymentMethod" FORCE ROW LEVEL SECURITY;
CREATE POLICY company_payment_method_company_isolation ON "CompanyPaymentMethod"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

RESET lock_timeout;
