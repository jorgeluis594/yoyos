SET lock_timeout = '5s';

-- The previous payment settings were replaced by CompanyPaymentMethod; no data migration (no business operates in production).
-- DropForeignKey
ALTER TABLE "CompanyPaymentSettings" DROP CONSTRAINT "CompanyPaymentSettings_companyId_fkey";

-- DropTable
DROP TABLE "CompanyPaymentSettings";

RESET lock_timeout;
