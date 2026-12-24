-- "Order" holds rows: the index is built CONCURRENTLY, alone in its file.
-- Recovery: DROP INDEX CONCURRENTLY IF EXISTS "Order_companyId_branchId_createdAt_id_idx"; prisma migrate resolve --rolled-back <this migration>; deploy again.
CREATE INDEX CONCURRENTLY "Order_companyId_branchId_createdAt_id_idx" ON "Order" ("companyId", "branchId", "createdAt" DESC, "id");
