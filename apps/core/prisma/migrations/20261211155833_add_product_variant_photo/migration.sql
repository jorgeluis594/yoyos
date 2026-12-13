-- A variant's chosen photo: one of its product's photos (an image id of its ProductPhoto rows), or none. The domain checks the membership under the
-- product row lock; there is no foreign key to ProductPhoto, whose rows are rewritten on every photo save. The key to Image keeps a chosen photo's file.
-- Everything runs in one transaction bounded by lock_timeout; at today's size (demo data only) it takes milliseconds.
-- A product may now have 12 photos: the position check ProductPhoto_position_valid goes from 0..7 to 0..11 (Prisma does not model checks).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- AlterTable
ALTER TABLE "ProductVariant" ADD COLUMN     "photoId" UUID;

-- CreateIndex
CREATE INDEX "ProductVariant_companyId_photoId_idx" ON "ProductVariant"("companyId", "photoId");

-- AddForeignKey: RESTRICT, never SET NULL, which would try to null companyId as well.
ALTER TABLE "ProductVariant" ADD CONSTRAINT "ProductVariant_companyId_photoId_fkey" FOREIGN KEY ("companyId", "photoId") REFERENCES "Image"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ProductPhoto"
  DROP CONSTRAINT "ProductPhoto_position_valid",
  ADD CONSTRAINT "ProductPhoto_position_valid" CHECK ("position" BETWEEN 0 AND 11);

COMMIT;
