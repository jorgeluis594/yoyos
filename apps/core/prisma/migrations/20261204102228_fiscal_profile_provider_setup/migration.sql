-- AlterTable
ALTER TABLE "FiscalProfile" ADD COLUMN     "providerDataSent" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "providerEstablishmentCreated" BOOLEAN NOT NULL DEFAULT false,
ALTER COLUMN "providerToken" DROP NOT NULL;

-- AlterTable
ALTER TABLE "ReceiptSeries" ADD COLUMN     "providerCreated" BOOLEAN NOT NULL DEFAULT false;

-- Profiles saved before the provider onboarding were connected by hand: every step counts as done.
UPDATE "FiscalProfile" SET "providerDataSent" = true, "providerEstablishmentCreated" = true WHERE "providerToken" IS NOT NULL;
UPDATE "ReceiptSeries" SET "providerCreated" = true WHERE "companyId" IN (SELECT "companyId" FROM "FiscalProfile" WHERE "providerToken" IS NOT NULL);
