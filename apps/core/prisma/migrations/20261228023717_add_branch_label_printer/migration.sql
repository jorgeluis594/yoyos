-- The table and its isolation appear together.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- CreateTable
CREATE TABLE "BranchLabelPrinter" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "branchId" UUID NOT NULL,
    "printer" JSONB NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "BranchLabelPrinter_pkey" PRIMARY KEY ("companyId","branchId")
);

-- AddForeignKey
ALTER TABLE "BranchLabelPrinter" ADD CONSTRAINT "BranchLabelPrinter_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BranchLabelPrinter" ADD CONSTRAINT "BranchLabelPrinter_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "BranchLabelPrinter" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BranchLabelPrinter" FORCE ROW LEVEL SECURITY;
CREATE POLICY branch_label_printer_company_isolation ON "BranchLabelPrinter"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

COMMIT;
