-- Both tables are new and empty, so no concurrent index build is needed; they get their row level security in this one transaction, before anyone can use them.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- CreateEnum
CREATE TYPE "ProductTaggingOutcome" AS ENUM ('tagged', 'other');

-- CreateEnum
CREATE TYPE "ProductTagKind" AS ENUM ('category', 'value');

-- CreateTable
CREATE TABLE "ProductTagging" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "productId" UUID NOT NULL,
    "taxonomyVersion" TEXT NOT NULL,
    "outcome" "ProductTaggingOutcome" NOT NULL,
    "categoryId" TEXT,
    "sourceHash" TEXT NOT NULL,
    "taggedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ProductTagging_pkey" PRIMARY KEY ("companyId","productId")
);

-- CreateTable
CREATE TABLE "ProductTag" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "productId" UUID NOT NULL,
    "taxonomyId" TEXT NOT NULL,
    "kind" "ProductTagKind" NOT NULL,

    CONSTRAINT "ProductTag_pkey" PRIMARY KEY ("companyId","productId","taxonomyId")
);

-- CreateIndex
CREATE INDEX "ProductTag_companyId_taxonomyId_idx" ON "ProductTag"("companyId", "taxonomyId");

-- AddForeignKey
ALTER TABLE "ProductTagging" ADD CONSTRAINT "ProductTagging_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductTagging" ADD CONSTRAINT "ProductTagging_companyId_productId_fkey" FOREIGN KEY ("companyId", "productId") REFERENCES "Product"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductTag" ADD CONSTRAINT "ProductTag_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductTag" ADD CONSTRAINT "ProductTag_companyId_productId_fkey" FOREIGN KEY ("companyId", "productId") REFERENCES "ProductTagging"("companyId", "productId") ON DELETE CASCADE ON UPDATE CASCADE;

-- A tagging is `other` exactly when it has no category.
ALTER TABLE "ProductTagging" ADD CONSTRAINT "ProductTagging_category_matches_outcome" CHECK (("outcome" = 'other') = ("categoryId" IS NULL));

ALTER TABLE "ProductTagging" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProductTagging" FORCE ROW LEVEL SECURITY;
CREATE POLICY product_tagging_company_isolation ON "ProductTagging"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

ALTER TABLE "ProductTag" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProductTag" FORCE ROW LEVEL SECURITY;
CREATE POLICY product_tag_company_isolation ON "ProductTag"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

COMMIT;
