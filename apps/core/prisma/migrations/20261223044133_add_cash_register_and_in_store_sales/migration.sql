-- Cash register, shifts and expenses, the two columns that make an order an in-store sale, and the payment kind "card".
-- "Order" and "CompanyPaymentMethod" hold rows, so their constraints are added NOT VALID in the first transaction (no scan under its
-- strong locks) and validated in the second one. The index on "Order" is the next migration, built CONCURRENTLY alone in its file.
--
-- Recovery: a failure in the second transaction leaves this migration half-applied (the first one committed). Run its VALIDATE CONSTRAINT
-- statements by hand, then: prisma migrate resolve --applied <this migration>.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15s';

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "cashierId" TEXT,
ADD COLUMN     "registerShiftId" UUID;

-- CreateTable
CREATE TABLE "CashRegister" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "isMain" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CashRegister_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RegisterShift" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "registerId" UUID NOT NULL,
    "currency" TEXT NOT NULL,
    "openingAmount" DECIMAL(15,2) NOT NULL,
    "openedAt" TIMESTAMPTZ(3) NOT NULL,
    "openedByUserId" TEXT NOT NULL,
    "closedAt" TIMESTAMPTZ(3),
    "closedByUserId" TEXT,
    "countedAmount" DECIMAL(15,2),
    "expectedCash" DECIMAL(15,2),
    "difference" DECIMAL(15,2),
    "summary" JSONB,

    CONSTRAINT "RegisterShift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RegisterExpense" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "shiftId" UUID NOT NULL,
    "amount" DECIMAL(15,2) NOT NULL,
    "motive" VARCHAR(200) NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL,
    "recordedByUserId" TEXT NOT NULL,
    "voidedAt" TIMESTAMPTZ(3),
    "voidedByUserId" TEXT,

    CONSTRAINT "RegisterExpense_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CashRegister_companyId_id_key" ON "CashRegister"("companyId", "id");

-- CreateIndex
CREATE INDEX "RegisterShift_companyId_closedAt_id_idx" ON "RegisterShift"("companyId", "closedAt" DESC, "id");

-- CreateIndex
CREATE UNIQUE INDEX "RegisterShift_companyId_id_key" ON "RegisterShift"("companyId", "id");

-- CreateIndex
CREATE INDEX "RegisterExpense_companyId_shiftId_recordedAt_idx" ON "RegisterExpense"("companyId", "shiftId", "recordedAt");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_companyId_registerShiftId_fkey" FOREIGN KEY ("companyId", "registerShiftId") REFERENCES "RegisterShift"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION NOT VALID;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_companyId_cashierId_fkey" FOREIGN KEY ("companyId", "cashierId") REFERENCES "user"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION NOT VALID;

-- AddForeignKey
ALTER TABLE "CashRegister" ADD CONSTRAINT "CashRegister_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegisterShift" ADD CONSTRAINT "RegisterShift_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegisterShift" ADD CONSTRAINT "RegisterShift_companyId_registerId_fkey" FOREIGN KEY ("companyId", "registerId") REFERENCES "CashRegister"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "RegisterShift" ADD CONSTRAINT "RegisterShift_companyId_openedByUserId_fkey" FOREIGN KEY ("companyId", "openedByUserId") REFERENCES "user"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "RegisterShift" ADD CONSTRAINT "RegisterShift_companyId_closedByUserId_fkey" FOREIGN KEY ("companyId", "closedByUserId") REFERENCES "user"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "RegisterExpense" ADD CONSTRAINT "RegisterExpense_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegisterExpense" ADD CONSTRAINT "RegisterExpense_companyId_shiftId_fkey" FOREIGN KEY ("companyId", "shiftId") REFERENCES "RegisterShift"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "RegisterExpense" ADD CONSTRAINT "RegisterExpense_companyId_recordedByUserId_fkey" FOREIGN KEY ("companyId", "recordedByUserId") REFERENCES "user"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "RegisterExpense" ADD CONSTRAINT "RegisterExpense_companyId_voidedByUserId_fkey" FOREIGN KEY ("companyId", "voidedByUserId") REFERENCES "user"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- Constraints Prisma cannot declare
CREATE UNIQUE INDEX "CashRegister_companyId_main_key" ON "CashRegister"("companyId") WHERE "isMain";
CREATE UNIQUE INDEX "RegisterShift_companyId_registerId_open_key" ON "RegisterShift"("companyId", "registerId") WHERE "closedAt" IS NULL;

ALTER TABLE "RegisterShift" ADD CONSTRAINT "RegisterShift_amounts_valid" CHECK ("openingAmount" >= 0 AND ("countedAmount" IS NULL OR "countedAmount" >= 0));
ALTER TABLE "RegisterShift" ADD CONSTRAINT "RegisterShift_closing_complete" CHECK (num_nonnulls("closedAt", "closedByUserId", "countedAmount", "expectedCash", "difference", "summary") IN (0, 6));
ALTER TABLE "RegisterShift" ADD CONSTRAINT "RegisterShift_difference_valid" CHECK ("difference" = "countedAmount" - "expectedCash");
ALTER TABLE "RegisterExpense" ADD CONSTRAINT "RegisterExpense_amount_valid" CHECK ("amount" > 0);
ALTER TABLE "RegisterExpense" ADD CONSTRAINT "RegisterExpense_void_complete" CHECK (("voidedAt" IS NULL) = ("voidedByUserId" IS NULL));

ALTER TABLE "Order" ADD CONSTRAINT "Order_in_store_pair_valid" CHECK (("registerShiftId" IS NULL) = ("cashierId" IS NULL)) NOT VALID;
ALTER TABLE "Order" ADD CONSTRAINT "Order_in_store_shape_valid" CHECK ("registerShiftId" IS NULL OR ("sellerId" IS NOT NULL AND NOT "fromCatalog" AND "chatId" IS NULL)) NOT VALID;

-- A card has the shape of cash: a name only, never shown to buyers.
ALTER TABLE "CompanyPaymentMethod" DROP CONSTRAINT "CompanyPaymentMethod_kind_valid";
ALTER TABLE "CompanyPaymentMethod" ADD CONSTRAINT "CompanyPaymentMethod_kind_valid" CHECK ("kind" IN ('digital_wallet', 'bank_transfer', 'cash', 'card')) NOT VALID;
ALTER TABLE "CompanyPaymentMethod" DROP CONSTRAINT "CompanyPaymentMethod_cash_shape_valid";
ALTER TABLE "CompanyPaymentMethod" ADD CONSTRAINT "CompanyPaymentMethod_cash_shape_valid" CHECK ("kind" NOT IN ('cash', 'card') OR ("visibleToBuyers" = false AND "imageId" IS NULL)) NOT VALID;

-- Tenant isolation
ALTER TABLE "CashRegister" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CashRegister" FORCE ROW LEVEL SECURITY;
CREATE POLICY cash_register_company_isolation ON "CashRegister"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);
ALTER TABLE "RegisterShift" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RegisterShift" FORCE ROW LEVEL SECURITY;
CREATE POLICY register_shift_company_isolation ON "RegisterShift"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);
ALTER TABLE "RegisterExpense" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RegisterExpense" FORCE ROW LEVEL SECURITY;
CREATE POLICY register_expense_company_isolation ON "RegisterExpense"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE "Order" VALIDATE CONSTRAINT "Order_companyId_registerShiftId_fkey";
ALTER TABLE "Order" VALIDATE CONSTRAINT "Order_companyId_cashierId_fkey";
ALTER TABLE "Order" VALIDATE CONSTRAINT "Order_in_store_pair_valid";
ALTER TABLE "Order" VALIDATE CONSTRAINT "Order_in_store_shape_valid";
ALTER TABLE "CompanyPaymentMethod" VALIDATE CONSTRAINT "CompanyPaymentMethod_kind_valid";
ALTER TABLE "CompanyPaymentMethod" VALIDATE CONSTRAINT "CompanyPaymentMethod_cash_shape_valid";

COMMIT;
