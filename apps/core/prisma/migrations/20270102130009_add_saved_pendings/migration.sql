-- The new table is empty and gets its row level security in this one transaction; the foreign keys wait a bounded time for "Chat" and "Order".
-- Recovery if it fails: nothing was applied. `prisma migrate resolve --rolled-back 20270102130009_add_saved_pendings` and deploy again.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- CreateTable
CREATE TABLE "SavedPending" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "id" UUID NOT NULL,
    "chatId" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "pendingId" UUID NOT NULL,
    "item" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,
    "repeatedAt" TIMESTAMPTZ(3),

    CONSTRAINT "SavedPending_pkey" PRIMARY KEY ("companyId","id")
);

-- CreateIndex
CREATE INDEX "SavedPending_companyId_chatId_orderId_idx" ON "SavedPending"("companyId", "chatId", "orderId");

-- CreateIndex
CREATE UNIQUE INDEX "SavedPending_companyId_orderId_pendingId_key" ON "SavedPending"("companyId", "orderId", "pendingId");

-- AddForeignKey
ALTER TABLE "SavedPending" ADD CONSTRAINT "SavedPending_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedPending" ADD CONSTRAINT "SavedPending_companyId_chatId_fkey" FOREIGN KEY ("companyId", "chatId") REFERENCES "Chat"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "SavedPending" ADD CONSTRAINT "SavedPending_companyId_orderId_fkey" FOREIGN KEY ("companyId", "orderId") REFERENCES "Order"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "SavedPending" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SavedPending" FORCE ROW LEVEL SECURITY;
CREATE POLICY saved_pending_company_isolation ON "SavedPending"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

COMMIT;
