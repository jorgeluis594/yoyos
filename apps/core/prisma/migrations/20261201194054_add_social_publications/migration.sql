-- Social publications and the products each one showed. New empty tables: no backfill, no CONCURRENTLY.
-- The foreign keys take SHARE ROW EXCLUSIVE on "Company" and "Product"; a long transaction on either would queue
-- every company and product write behind this migration, so the wait is bounded and a timeout fails it cleanly (run it again).
-- The tables are created and RLS-enabled in one transaction because default privileges give core_app access immediately.
BEGIN;
SET LOCAL lock_timeout = '3s';

-- CreateTable
CREATE TABLE "SocialPublication" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "channel" VARCHAR(40) NOT NULL,
    "contentType" VARCHAR(40) NOT NULL,
    "startedAt" TIMESTAMPTZ(3) NOT NULL,
    "durationMinutes" INTEGER,
    "viewCount" INTEGER,
    "saveCount" INTEGER,
    "shareCount" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SocialPublication_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SocialPublication_durationMinutes_check" CHECK ("durationMinutes" IS NULL OR "durationMinutes" BETWEEN 1 AND 1440),
    CONSTRAINT "SocialPublication_viewCount_check" CHECK ("viewCount" IS NULL OR "viewCount" >= 0),
    CONSTRAINT "SocialPublication_saveCount_check" CHECK ("saveCount" IS NULL OR "saveCount" >= 0),
    CONSTRAINT "SocialPublication_shareCount_check" CHECK ("shareCount" IS NULL OR "shareCount" >= 0)
);

-- CreateTable
CREATE TABLE "SocialPublicationProduct" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "publicationId" UUID NOT NULL,
    "productId" UUID NOT NULL,

    CONSTRAINT "SocialPublicationProduct_pkey" PRIMARY KEY ("companyId","publicationId","productId")
);

-- CreateIndex
CREATE INDEX "SocialPublication_companyId_startedAt_id_idx" ON "SocialPublication"("companyId", "startedAt" DESC, "id");

-- CreateIndex
CREATE UNIQUE INDEX "SocialPublication_companyId_id_key" ON "SocialPublication"("companyId", "id");

-- CreateIndex
CREATE INDEX "SocialPublicationProduct_companyId_productId_idx" ON "SocialPublicationProduct"("companyId", "productId");

-- AddForeignKey
ALTER TABLE "SocialPublication" ADD CONSTRAINT "SocialPublication_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPublicationProduct" ADD CONSTRAINT "SocialPublicationProduct_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPublicationProduct" ADD CONSTRAINT "SocialPublicationProduct_companyId_publicationId_fkey" FOREIGN KEY ("companyId", "publicationId") REFERENCES "SocialPublication"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPublicationProduct" ADD CONSTRAINT "SocialPublicationProduct_companyId_productId_fkey" FOREIGN KEY ("companyId", "productId") REFERENCES "Product"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant isolation
ALTER TABLE "SocialPublication" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SocialPublication" FORCE ROW LEVEL SECURITY;
CREATE POLICY social_publication_company_isolation ON "SocialPublication"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

ALTER TABLE "SocialPublicationProduct" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SocialPublicationProduct" FORCE ROW LEVEL SECURITY;
CREATE POLICY social_publication_product_company_isolation ON "SocialPublicationProduct"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);
COMMIT;
