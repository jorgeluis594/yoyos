-- A default for rows the application inserts without a code. No row is rewritten; each table takes a brief exclusive lock.
SET LOCAL lock_timeout = '5s';

-- AlterTable
ALTER TABLE "Product" ALTER COLUMN "qrCode" SET DEFAULT (gen_random_uuid())::text;

-- AlterTable
ALTER TABLE "ProductVariant" ALTER COLUMN "qrCode" SET DEFAULT (gen_random_uuid())::text;
