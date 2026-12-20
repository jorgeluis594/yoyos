-- Nullable columns without default do not rewrite Contact; both CHECKs validate columns that are all null, so one short scan under the lock is enough (no NOT VALID needed). The existing company policy covers the new columns.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- AlterTable
ALTER TABLE "Contact" ADD COLUMN "phone" VARCHAR(16), ADD COLUMN "username" VARCHAR(64);

-- AddCheck
ALTER TABLE "Contact" ADD CONSTRAINT "Contact_phone_check" CHECK ("phone" IS NULL OR "phone" ~ '^\+[1-9][0-9]{7,14}$');
ALTER TABLE "Contact" ADD CONSTRAINT "Contact_username_check" CHECK ("username" IS NULL OR (octet_length("username") BETWEEN 1 AND 64 AND "username" !~ '\s' AND left("username", 1) <> '@'));

COMMIT;
