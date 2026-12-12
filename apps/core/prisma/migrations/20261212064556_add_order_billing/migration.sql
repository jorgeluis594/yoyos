-- The buyer's billing data kept on the order, the prefill of its boleta or factura. A nullable column with no default is a catalog-only change;
-- lock_timeout bounds the wait for the brief ACCESS EXCLUSIVE lock on "Order".
BEGIN;
SET LOCAL lock_timeout = '5s';

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "billing" JSONB;

COMMIT;
