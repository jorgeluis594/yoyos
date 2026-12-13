-- Private store theme column and the storefront content table.
-- The column is nullable without default (metadata only); its CHECK scans one row per company, negligible, and lock_timeout bounds the lock wait.
-- The new table is created and RLS-enabled in one transaction because default privileges give core_app access immediately.
-- The composite foreign keys take SHARE ROW EXCLUSIVE on "Company" and "Image": the wait is bounded and a timeout fails cleanly (run it again).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- AlterTable
ALTER TABLE "CompanyCheckoutAppearance" ADD COLUMN     "customThemeId" TEXT;
ALTER TABLE "CompanyCheckoutAppearance" ADD CONSTRAINT "CompanyCheckoutAppearance_customThemeId_check"
  CHECK ("customThemeId" IS NULL OR char_length("customThemeId") BETWEEN 1 AND 40);

-- CreateTable
CREATE TABLE "CompanyStorefrontContent" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "announcementText" VARCHAR(90),
    "heroImageId" UUID,
    "heroAlt" VARCHAR(160),
    "homeSections" BOOLEAN NOT NULL DEFAULT false,
    "chatPhone" VARCHAR(15),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanyStorefrontContent_pkey" PRIMARY KEY ("companyId"),
    CONSTRAINT "CompanyStorefrontContent_hero_check" CHECK (("heroImageId" IS NULL) = ("heroAlt" IS NULL)),
    CONSTRAINT "CompanyStorefrontContent_announcementText_check" CHECK ("announcementText" IS NULL OR btrim("announcementText") <> ''),
    CONSTRAINT "CompanyStorefrontContent_heroAlt_check" CHECK ("heroAlt" IS NULL OR btrim("heroAlt") <> ''),
    CONSTRAINT "CompanyStorefrontContent_chatPhone_check" CHECK ("chatPhone" IS NULL OR "chatPhone" ~ '^[0-9]{8,15}$')
);

-- AddForeignKey
ALTER TABLE "CompanyStorefrontContent" ADD CONSTRAINT "CompanyStorefrontContent_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyStorefrontContent" ADD CONSTRAINT "CompanyStorefrontContent_companyId_heroImageId_fkey" FOREIGN KEY ("companyId", "heroImageId") REFERENCES "Image"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant isolation
ALTER TABLE "CompanyStorefrontContent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CompanyStorefrontContent" FORCE ROW LEVEL SECURITY;
CREATE POLICY company_storefront_content_isolation ON "CompanyStorefrontContent"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

COMMIT;
