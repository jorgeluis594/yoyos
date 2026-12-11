/*
  Warnings:

  - A unique constraint covering the columns `[companyId,id]` on the table `AssistantConnection` will be added. If there are existing duplicate values, this will fail.

*/
-- First transaction: the two new tables, the new column, the indexes and the checks, bounded by lock_timeout.
-- The Product (companyId, createdAt) index is a plain CREATE INDEX: it blocks product writes while it builds, negligible with today's data (development data only).
-- AssistantConnection gains a unique index (companyId, id), the target of the create keys' composite foreign key; the table is small.
-- Image_source_url_valid is added NOT VALID (enforced on new rows at once, no scan of the shared Image table under the lock) and validated in a second transaction.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- AlterTable
ALTER TABLE "Image" ADD COLUMN     "sourceUrl" TEXT;

-- CreateTable
CREATE TABLE "AssistantWriteAudit" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "connectionId" UUID NOT NULL,
    "oauthClientId" TEXT NOT NULL,
    "agentName" TEXT,
    "returnKind" TEXT NOT NULL,
    "returnDomain" TEXT,
    "authorizedByUserId" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "productId" UUID NOT NULL,
    "variantId" UUID,
    "variantLabel" TEXT,
    "variantSku" TEXT,
    "changes" JSONB NOT NULL,
    "photoSources" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AssistantWriteAudit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssistantCreateKey" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "connectionId" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "inputFingerprint" TEXT NOT NULL,
    "productId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AssistantCreateKey_pkey" PRIMARY KEY ("companyId","connectionId","key")
);

-- CreateIndex
CREATE INDEX "AssistantWriteAudit_companyId_productId_createdAt_idx" ON "AssistantWriteAudit"("companyId", "productId", "createdAt");

-- CreateIndex
CREATE INDEX "AssistantCreateKey_companyId_productId_idx" ON "AssistantCreateKey"("companyId", "productId");

-- CreateIndex
CREATE UNIQUE INDEX "AssistantConnection_companyId_id_key" ON "AssistantConnection"("companyId", "id");

-- CreateIndex
CREATE INDEX "Product_companyId_createdAt_idx" ON "Product"("companyId", "createdAt");

-- AddForeignKey
ALTER TABLE "AssistantWriteAudit" ADD CONSTRAINT "AssistantWriteAudit_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssistantCreateKey" ADD CONSTRAINT "AssistantCreateKey_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssistantCreateKey" ADD CONSTRAINT "AssistantCreateKey_companyId_connectionId_fkey" FOREIGN KEY ("companyId", "connectionId") REFERENCES "AssistantConnection"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssistantCreateKey" ADD CONSTRAINT "AssistantCreateKey_companyId_productId_fkey" FOREIGN KEY ("companyId", "productId") REFERENCES "Product"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Constraints of the audit and the create keys.
ALTER TABLE "Image" ADD CONSTRAINT "Image_source_url_valid" CHECK ("sourceUrl" IS NULL OR ("sourceUrl" LIKE 'https://%' AND char_length("sourceUrl") <= 2048)) NOT VALID;

ALTER TABLE "AssistantWriteAudit" ADD CONSTRAINT "AssistantWriteAudit_operation_valid" CHECK ("operation" IN ('create_product', 'edit_product', 'edit_variant'));
ALTER TABLE "AssistantWriteAudit" ADD CONSTRAINT "AssistantWriteAudit_return_kind_valid" CHECK ("returnKind" IN ('web', 'this_device'));
ALTER TABLE "AssistantWriteAudit" ADD CONSTRAINT "AssistantWriteAudit_return_domain_matches_kind" CHECK (("returnKind" = 'web') = ("returnDomain" IS NOT NULL));
ALTER TABLE "AssistantWriteAudit" ADD CONSTRAINT "AssistantWriteAudit_variant_matches_operation" CHECK (("operation" = 'edit_variant') = ("variantId" IS NOT NULL AND "variantLabel" IS NOT NULL));
ALTER TABLE "AssistantWriteAudit" ADD CONSTRAINT "AssistantWriteAudit_changes_not_empty" CHECK (jsonb_typeof("changes") = 'array' AND jsonb_array_length("changes") >= 1);
ALTER TABLE "AssistantWriteAudit" ADD CONSTRAINT "AssistantWriteAudit_photo_sources_array" CHECK (jsonb_typeof("photoSources") = 'array');
ALTER TABLE "AssistantWriteAudit" ADD CONSTRAINT "AssistantWriteAudit_agent_name_length" CHECK ("agentName" IS NULL OR char_length("agentName") BETWEEN 1 AND 80);

ALTER TABLE "AssistantCreateKey" ADD CONSTRAINT "AssistantCreateKey_key_length" CHECK (char_length("key") BETWEEN 1 AND 100);
ALTER TABLE "AssistantCreateKey" ADD CONSTRAINT "AssistantCreateKey_fingerprint_valid" CHECK ("inputFingerprint" ~ '^[0-9a-f]{64}$');

-- Tenant isolation, created in the same transaction as the tables.
ALTER TABLE "AssistantWriteAudit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AssistantWriteAudit" FORCE ROW LEVEL SECURITY;
CREATE POLICY assistant_write_audit_company_isolation ON "AssistantWriteAudit"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

ALTER TABLE "AssistantCreateKey" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AssistantCreateKey" FORCE ROW LEVEL SECURITY;
CREATE POLICY assistant_create_key_company_isolation ON "AssistantCreateKey"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

COMMIT;

-- Second transaction: validation takes only a share-update-exclusive lock, with its own timeouts (the first block's SET LOCAL does not carry over).
-- Recovery: a failure here leaves the migration half-applied. Run `ALTER TABLE "Image" VALIDATE CONSTRAINT "Image_source_url_valid";`
-- by hand, then `prisma migrate resolve --applied <migration>`.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '10min';

ALTER TABLE "Image" VALIDATE CONSTRAINT "Image_source_url_valid";
COMMIT;
