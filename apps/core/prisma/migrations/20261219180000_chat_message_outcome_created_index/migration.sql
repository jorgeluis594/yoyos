-- CreateIndex
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ChatMessageOutcome_companyId_createdAt_idx" ON "ChatMessageOutcome" ("companyId", "createdAt");
