-- "StockMovement" holds rows: the index is built CONCURRENTLY, alone in its file.
-- Recovery: DROP INDEX CONCURRENTLY IF EXISTS "StockMovement_companyId_warehouseId_position_idx"; prisma migrate resolve --rolled-back <this migration>; deploy again.
CREATE INDEX CONCURRENTLY "StockMovement_companyId_warehouseId_position_idx" ON "StockMovement" ("companyId", "warehouseId", "position" DESC);
