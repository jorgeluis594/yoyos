-- Issuing no longer waits for the provider: a new document is stored `queued` and Yoyos prints its own PDF.
-- Production holds issued receipts, so every existing row is converted in place and nothing is deleted. The table holds a few hundred rows at most,
-- so the data statements run in the same transaction as the DDL, under a bounded lock wait.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- AlterTable
-- Existing rows keep streaming the provider's PDF; the repository writes `own` explicitly for new ones.
ALTER TABLE "ElectronicReceipt" ADD COLUMN     "lastSentAt" TIMESTAMPTZ(3),
ADD COLUMN     "overdueLoggedAt" TIMESTAMPTZ(3),
ADD COLUMN     "pdfSource" TEXT NOT NULL DEFAULT 'provider';
ALTER TABLE "ElectronicReceipt" ALTER COLUMN "pdfSource" DROP DEFAULT;
ALTER TABLE "ElectronicReceipt" ADD CONSTRAINT "ElectronicReceipt_pdfSource_check" CHECK ("pdfSource" IN ('own', 'provider'));

-- Data, before the new status CHECK.
-- A legacy `pending` attempt may have reached the provider: it is looked up, never resent.
UPDATE "ElectronicReceipt" SET "status" = 'unconfirmed', "unconfirmedAt" = now(), "nextCheckAt" = now() WHERE "status" = 'pending';
-- Every document that existed was sent (or attempted) when it was requested.
UPDATE "ElectronicReceipt" SET "lastSentAt" = "requestedAt" WHERE "status" IN ('unconfirmed', 'issued', 'rejected');
-- Unconfirmed receipts whose checks had stopped are looked up again.
UPDATE "ElectronicReceipt" SET "nextCheckAt" = now() WHERE "status" = 'unconfirmed' AND "nextCheckAt" IS NULL;
-- The frozen issuer gains the trade name and fiscal address the printed document needs. A receipt exists only for a company with a fiscal profile, so the join covers every row.
UPDATE "ElectronicReceipt" r SET "document" = jsonb_set(
    jsonb_set(r."document", '{issuer,address}', to_jsonb(p."address")),
    '{issuer,tradeName}', coalesce(to_jsonb(p."tradeName"), 'null'::jsonb))
  FROM "FiscalProfile" p WHERE p."companyId" = r."companyId";

-- Constraints. No CHECK compares lastSentAt or overdueLoggedAt with requestedAt: they come from the worker's clock and requestedAt from the web's.
ALTER TABLE "ElectronicReceipt" DROP CONSTRAINT "ElectronicReceipt_status_check";
ALTER TABLE "ElectronicReceipt" ADD CONSTRAINT "ElectronicReceipt_status_check" CHECK ("status" IN ('queued', 'unconfirmed', 'issued', 'rejected'));
ALTER TABLE "ElectronicReceipt" DROP CONSTRAINT "ElectronicReceipt_issuedAt_check";
-- A rejected receipt may keep issuedAt: the tax authority rejected it after the issue.
ALTER TABLE "ElectronicReceipt" ADD CONSTRAINT "ElectronicReceipt_issuedAt_check" CHECK (
  ("status" = 'issued' AND "issuedAt" IS NOT NULL) OR ("status" IN ('queued', 'unconfirmed') AND "issuedAt" IS NULL) OR "status" = 'rejected');

-- Partial indexes: Prisma cannot declare them.
-- At most one live receipt per order, now including the queued one.
DROP INDEX "ElectronicReceipt_live_order_key";
CREATE UNIQUE INDEX "ElectronicReceipt_live_order_key" ON "ElectronicReceipt"("companyId", "orderId")
  WHERE "status" IN ('queued', 'issued', 'unconfirmed');
-- One document per order for the documents Yoyos prints, whatever their status (a rejected one counts). Legacy orders with several attempts stay valid.
CREATE UNIQUE INDEX "ElectronicReceipt_own_order_key" ON "ElectronicReceipt"("companyId", "orderId")
  WHERE "pdfSource" = 'own';

COMMIT;
