-- Customer «Pago favorito»: a nullable reference to one of the company's payment methods, through the composite (companyId, id) key so it never points to another company's method.
-- "Customer" holds production rows. ADD COLUMN is catalog-only; the foreign key is added NOT VALID (no scan under the lock, enforced on new writes at once)
-- and validated in a second transaction, which takes SHARE UPDATE EXCLUSIVE and blocks no read or write. Every existing row is NULL, so the validation has nothing to check.
-- Recovery: a failure in the second transaction leaves the column and the unvalidated key; run its VALIDATE by hand, then prisma migrate resolve --applied <this migration>.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15s';

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "favoritePaymentMethodId" UUID;

-- AddForeignKey
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_companyId_favoritePaymentMethodId_fkey" FOREIGN KEY ("companyId", "favoritePaymentMethodId") REFERENCES "CompanyPaymentMethod"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION NOT VALID;
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE "Customer" VALIDATE CONSTRAINT "Customer_companyId_favoritePaymentMethodId_fkey";
COMMIT;
