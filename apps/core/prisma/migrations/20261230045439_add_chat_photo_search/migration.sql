-- The table is new and empty, so no concurrent index build is needed; it gets its row level security in this one transaction, before anyone can use it.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- CreateEnum
CREATE TYPE "ChatPhotoSearchResult" AS ENUM ('found', 'between', 'several', 'not_found', 'not_product');

-- CreateTable
CREATE TABLE "ChatPhotoSearch" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "messageId" UUID NOT NULL,
    "result" "ChatPhotoSearchResult" NOT NULL,
    "seen" TEXT,
    "askedValues" JSONB NOT NULL,
    "products" JSONB NOT NULL,
    "otherMatter" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatPhotoSearch_pkey" PRIMARY KEY ("companyId","messageId")
);

-- AddForeignKey
ALTER TABLE "ChatPhotoSearch" ADD CONSTRAINT "ChatPhotoSearch_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatPhotoSearch" ADD CONSTRAINT "ChatPhotoSearch_companyId_messageId_fkey" FOREIGN KEY ("companyId", "messageId") REFERENCES "ChatMessage"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- A description is short and never empty; only a photo that is not a product can be clearly about another matter.
ALTER TABLE "ChatPhotoSearch" ADD CONSTRAINT "ChatPhotoSearch_seen_length" CHECK (char_length("seen") BETWEEN 1 AND 300);
ALTER TABLE "ChatPhotoSearch" ADD CONSTRAINT "ChatPhotoSearch_other_matter_not_product" CHECK (NOT "otherMatter" OR "result" = 'not_product');

ALTER TABLE "ChatPhotoSearch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ChatPhotoSearch" FORCE ROW LEVEL SECURITY;
CREATE POLICY chat_photo_search_company_isolation ON "ChatPhotoSearch"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

COMMIT;
