-- Reads orders by customer and the customer's most recent order. Built without blocking writes; keep it alone in this file.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Order_companyId_customerId_createdAt_id_idx"
  ON "Order" ("companyId", "customerId", "createdAt" DESC, "id");
