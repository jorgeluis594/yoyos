-- The table is small and the column is nullable without a default, so nothing is rewritten. Every existing row has "deletedAt" NULL, so the check holds for all of them.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- AlterTable
ALTER TABLE "user" ADD COLUMN     "deletedAt" TIMESTAMPTZ(3);

-- The row of a deleted person keeps no name, image or access, and stays in its company.
ALTER TABLE "user" ADD CONSTRAINT "user_deleted_is_empty" CHECK ("deletedAt" IS NULL OR ("name" = '' AND "image" IS NULL AND NOT "companyAccessActive" AND "companyId" IS NOT NULL));

COMMIT;
