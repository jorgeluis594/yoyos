-- The new tables are empty and the new columns have no default, so no row is rewritten; both tables get their row level security in this one transaction.
-- Recovery if it fails (name: 20261226051323_add_pending_resolutions):
--   First transaction: nothing was applied. `prisma migrate resolve --rolled-back <name>` and deploy again.
--   Second transaction: the first one stays. Run that block by hand, then `prisma migrate resolve --applied <name>`.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- CreateEnum
CREATE TYPE "UnrecognizedSource" AS ENUM ('photo', 'text');

-- CreateEnum
CREATE TYPE "PendingResolutionKind" AS ENUM ('added', 'declined');

-- AlterTable
ALTER TABLE "ChatPendings" ADD COLUMN     "lastAsk" JSONB;

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "lastAdditionId" UUID;

-- AlterTable
ALTER TABLE "OrderItemChange" ADD COLUMN     "resolutionId" UUID;

-- CreateTable
CREATE TABLE "UnrecognizedPending" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "id" UUID NOT NULL,
    "chatId" UUID NOT NULL,
    "messageId" UUID NOT NULL,
    "source" "UnrecognizedSource" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "orderId" UUID,
    "attachedAt" TIMESTAMPTZ(3),
    "lastChangedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,
    "askId" UUID,
    "askedAt" TIMESTAMPTZ(3),
    "answeredByMessageId" UUID,

    CONSTRAINT "UnrecognizedPending_pkey" PRIMARY KEY ("companyId","id")
);

-- CreateTable
CREATE TABLE "PendingResolution" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "id" UUID NOT NULL,
    "chatId" UUID NOT NULL,
    "messageId" UUID NOT NULL,
    "pendingId" UUID NOT NULL,
    "kind" "PendingResolutionKind" NOT NULL,
    "orderId" UUID,
    "createdOrder" BOOLEAN NOT NULL DEFAULT false,
    "item" JSONB,
    "productIds" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    "pendingsBefore" JSONB NOT NULL,
    "pendingsAfter" JSONB NOT NULL,
    "readyBefore" BOOLEAN NOT NULL,
    "discountsBefore" JSONB,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,
    "repeatedAt" TIMESTAMPTZ(3),
    "undoneAt" TIMESTAMPTZ(3),

    CONSTRAINT "PendingResolution_pkey" PRIMARY KEY ("companyId","id")
);

-- CreateIndex
CREATE INDEX "UnrecognizedPending_companyId_chatId_idx" ON "UnrecognizedPending"("companyId", "chatId");

-- CreateIndex
CREATE INDEX "PendingResolution_companyId_chatId_createdAt_idx" ON "PendingResolution"("companyId", "chatId", "createdAt");

-- CreateIndex
CREATE INDEX "PendingResolution_companyId_messageId_idx" ON "PendingResolution"("companyId", "messageId");

-- CreateIndex
CREATE INDEX "PendingResolution_companyId_orderId_idx" ON "PendingResolution"("companyId", "orderId");

-- AddForeignKey
ALTER TABLE "UnrecognizedPending" ADD CONSTRAINT "UnrecognizedPending_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UnrecognizedPending" ADD CONSTRAINT "UnrecognizedPending_companyId_chatId_fkey" FOREIGN KEY ("companyId", "chatId") REFERENCES "Chat"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "UnrecognizedPending" ADD CONSTRAINT "UnrecognizedPending_companyId_messageId_fkey" FOREIGN KEY ("companyId", "messageId") REFERENCES "ChatMessage"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "UnrecognizedPending" ADD CONSTRAINT "UnrecognizedPending_companyId_orderId_fkey" FOREIGN KEY ("companyId", "orderId") REFERENCES "Order"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PendingResolution" ADD CONSTRAINT "PendingResolution_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PendingResolution" ADD CONSTRAINT "PendingResolution_companyId_chatId_fkey" FOREIGN KEY ("companyId", "chatId") REFERENCES "Chat"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PendingResolution" ADD CONSTRAINT "PendingResolution_companyId_messageId_fkey" FOREIGN KEY ("companyId", "messageId") REFERENCES "ChatMessage"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PendingResolution" ADD CONSTRAINT "PendingResolution_companyId_orderId_fkey" FOREIGN KEY ("companyId", "orderId") REFERENCES "Order"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PendingResolution" ADD CONSTRAINT "PendingResolution_companyId_userId_fkey" FOREIGN KEY ("companyId", "userId") REFERENCES "user"("companyId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- One row is one pending that waits for a product.
ALTER TABLE "UnrecognizedPending" ADD CONSTRAINT "UnrecognizedPending_quantity_range" CHECK ("quantity" BETWEEN 1 AND 9999);
ALTER TABLE "UnrecognizedPending" ADD CONSTRAINT "UnrecognizedPending_order_attachment" CHECK (("orderId" IS NULL) = ("attachedAt" IS NULL));
ALTER TABLE "UnrecognizedPending" ADD CONSTRAINT "UnrecognizedPending_ask" CHECK (("askId" IS NULL) = ("askedAt" IS NULL));

-- An added one has its order and product; a declined one has no product and created no order.
ALTER TABLE "PendingResolution" ADD CONSTRAINT "PendingResolution_result" CHECK (
  CASE "kind" WHEN 'added' THEN "orderId" IS NOT NULL AND "item" IS NOT NULL ELSE "item" IS NULL AND NOT "createdOrder" END);

-- A pending has at most one live resolution.
CREATE UNIQUE INDEX "PendingResolution_companyId_pendingId_live_key" ON "PendingResolution"("companyId", "pendingId") WHERE "undoneAt" IS NULL;

ALTER TABLE "UnrecognizedPending" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "UnrecognizedPending" FORCE ROW LEVEL SECURITY;
CREATE POLICY unrecognized_pending_company_isolation ON "UnrecognizedPending"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

ALTER TABLE "PendingResolution" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PendingResolution" FORCE ROW LEVEL SECURITY;
CREATE POLICY pending_resolution_company_isolation ON "PendingResolution"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

ALTER TABLE "OrderItemChange" ADD CONSTRAINT "OrderItemChange_companyId_resolutionId_fkey" FOREIGN KEY ("companyId", "resolutionId") REFERENCES "PendingResolution"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION NOT VALID;

-- A seller's choice is not a verdict on the reader: the reports ignore its changes.
CREATE OR REPLACE FUNCTION public.message_change_verdict_counts(p_since timestamptz, p_until timestamptz)
RETURNS TABLE(decision text, doubt_kind text, verdict text, count bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF p_since IS NULL OR p_until IS NULL OR p_since >= p_until OR p_until - p_since > interval '366 days' THEN
    RAISE EXCEPTION 'invalid verdict window' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT c."decision"::text, c."doubt" ->> 'kind', c."verdict"::text, count(*)
  FROM public."OrderItemChange" c
  WHERE c."createdAt" >= p_since AND c."createdAt" < p_until AND c."resolutionId" IS NULL
  GROUP BY 1, 2, 3;
END
$$;

CREATE OR REPLACE FUNCTION public.screenshot_case_counts(p_since timestamptz, p_until timestamptz, p_company uuid)
RETURNS TABLE(decision text, verdict text, resolved boolean, below_threshold_band numeric, cases bigint, cost_usd numeric, duration_ms bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF p_since IS NULL OR p_until IS NULL OR p_since >= p_until OR p_until - p_since > interval '366 days' THEN
    RAISE EXCEPTION 'invalid screenshot case window' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT c."decision"::text, v."verdict"::text, c."resolvedProductId" IS NOT NULL,
    CASE WHEN b.bucket = 0 THEN 0 WHEN b.bucket BETWEEN 1 AND 6 THEN 0.5 + (b.bucket - 1) * 0.05 END,
    count(*), sum(c."costUsd"), sum(c."durationMs")::bigint
  FROM public."ScreenshotCase" c
  LEFT JOIN LATERAL (
    SELECT ch."verdict" FROM public."OrderItemChange" ch
    WHERE ch."companyId" = c."companyId" AND ch."messageId" = c."messageId" AND ch."kind" = 'added' AND ch."resolutionId" IS NULL
    ORDER BY ch."seq" LIMIT 1
  ) v ON true
  CROSS JOIN LATERAL (
    SELECT CASE WHEN c."decision" = 'none' AND c."choice" ->> 'kind' = 'product' THEN width_bucket((c."choice" ->> 'confidence')::numeric, 0.5, 0.8, 6) END AS bucket
  ) b
  WHERE c."messageAt" >= p_since AND c."messageAt" < p_until AND (p_company IS NULL OR c."companyId" = p_company)
  GROUP BY 1, 2, 3, 4;
END
$$;

COMMIT;

-- "OrderItemChange" already holds rows the running version writes, so these waits are bounded too.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE "OrderItemChange" VALIDATE CONSTRAINT "OrderItemChange_companyId_resolutionId_fkey";

-- CreateIndex. It locks the writes of "OrderItemChange" while it is built, so it stays the last statement before the commit.
CREATE INDEX "OrderItemChange_companyId_resolutionId_idx" ON "OrderItemChange"("companyId", "resolutionId") WHERE "resolutionId" IS NOT NULL;

COMMIT;
