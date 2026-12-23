-- "Order" holds rows: the index is built CONCURRENTLY, alone in its file. It is partial (only in-store sales have a shift); Prisma cannot
-- declare the WHERE, so schema.prisma mirrors it without it.
-- Recovery: DROP INDEX CONCURRENTLY IF EXISTS "Order_companyId_registerShiftId_idx"; prisma migrate resolve --rolled-back <this migration>; deploy again.
CREATE INDEX CONCURRENTLY "Order_companyId_registerShiftId_idx" ON "Order" ("companyId", "registerShiftId") WHERE "registerShiftId" IS NOT NULL;
