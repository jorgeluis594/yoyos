-- Customer identity: the personal document, name, phone, last delivery and last billing of a customer, and the date of its last change.
-- "Customer" holds production rows (one per WhatsApp contact that got a chat order), so no step may hold a strong lock during a scan or an index build.
--
-- Group 1: every ADD COLUMN is catalog-only (the default of "updatedAt" is a non-volatile now()), so the ACCESS EXCLUSIVE lock lasts milliseconds;
-- lock_timeout bounds the wait behind open transactions. The CHECKs are added NOT VALID, so adding them scans nothing.
-- Group 2: VALIDATE takes SHARE UPDATE EXCLUSIVE, which blocks no read, insert or foreign key check.
-- The two unique indexes are the next two migrations, each built CONCURRENTLY alone in its file.
--
-- Recovery: a failure in group 2 leaves this migration half-applied (group 1 committed), and a redeploy would fail on ADD COLUMN.
-- Run the VALIDATE CONSTRAINT statements of group 2 by hand, then: prisma migrate resolve --applied <this migration>.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15s';

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "documentNumber" TEXT,
ADD COLUMN     "documentType" TEXT,
ADD COLUMN     "lastBilling" JSONB,
ADD COLUMN     "lastDelivery" JSONB,
ADD COLUMN     "name" TEXT,
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT now();

ALTER TABLE "Customer" ADD CONSTRAINT "Customer_documentType_check" CHECK ("documentType" IN ('national_id', 'foreign_id', 'passport')) NOT VALID;
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_document_pair_check" CHECK (("documentType" IS NULL) = ("documentNumber" IS NULL)) NOT VALID;
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_documentNumber_check" CHECK ("documentNumber" ~ '^[A-Z0-9]{1,12}$') NOT VALID;
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_name_check" CHECK (char_length("name") BETWEEN 1 AND 120) NOT VALID;
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_phone_check" CHECK ("phone" ~ '^\+[1-9][0-9]{7,14}$') NOT VALID;

COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE "Customer" VALIDATE CONSTRAINT "Customer_documentType_check";
ALTER TABLE "Customer" VALIDATE CONSTRAINT "Customer_document_pair_check";
ALTER TABLE "Customer" VALIDATE CONSTRAINT "Customer_documentNumber_check";
ALTER TABLE "Customer" VALIDATE CONSTRAINT "Customer_name_check";
ALTER TABLE "Customer" VALIDATE CONSTRAINT "Customer_phone_check";

COMMIT;
