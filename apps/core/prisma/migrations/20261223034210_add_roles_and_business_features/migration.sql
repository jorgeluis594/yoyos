BEGIN;
SET LOCAL lock_timeout = '5s';
-- CreateEnum
CREATE TYPE "CompanyRole" AS ENUM ('admin', 'seller');

-- AlterTable
ALTER TABLE "user" ADD COLUMN     "companyAccessActive" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "companyRole" "CompanyRole";

-- Everyone already linked to a business is its administrator. "user" has no RLS, so this reaches every row.
UPDATE "user" SET "companyRole" = 'admin' WHERE "companyId" IS NOT NULL;

-- An account is never linked without a role, nor keeps a role without a business.
ALTER TABLE "user" ADD CONSTRAINT "user_company_role_presence" CHECK (("companyId" IS NULL) = ("companyRole" IS NULL));

-- CreateTable
CREATE TABLE "BusinessFeature" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "feature" TEXT NOT NULL,
    "switchedOnAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BusinessFeature_pkey" PRIMARY KEY ("companyId","feature")
);

-- AddForeignKey
ALTER TABLE "BusinessFeature" ADD CONSTRAINT "BusinessFeature_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "BusinessFeature" ADD CONSTRAINT "BusinessFeature_feature_check" CHECK ("feature" ~ '^[a-z][a-z0-9_]{0,59}$');

ALTER TABLE "BusinessFeature" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BusinessFeature" FORCE ROW LEVEL SECURITY;
CREATE POLICY business_feature_company_isolation ON "BusinessFeature"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

-- Switched on by an operator command, never by the app: the application role only reads it.
REVOKE INSERT, UPDATE, DELETE ON "BusinessFeature" FROM core_app;
COMMIT;
