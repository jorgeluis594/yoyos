-- The table is new and empty, so no concurrent index build is needed; it gets its row level security in this one transaction, before anyone can use it.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- CreateEnum
CREATE TYPE "ScreenshotCaseDecision" AS ENUM ('chosen', 'between', 'none', 'several', 'not_product');

-- CreateTable
CREATE TABLE "ScreenshotCase" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "messageId" UUID NOT NULL,
    "chatId" UUID NOT NULL,
    "orderId" UUID,
    "pendingId" UUID,
    "decision" "ScreenshotCaseDecision" NOT NULL,
    "chosenProductId" UUID,
    "confidence" DECIMAL(4,3),
    "choice" JSONB,
    "box" JSONB,
    "locatedTags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "candidates" JSONB NOT NULL,
    "calls" JSONB NOT NULL,
    "costUsd" DECIMAL(12,8),
    "durationMs" INTEGER NOT NULL,
    "taxonomyVersion" TEXT NOT NULL,
    "resolvedProductId" UUID,
    "correctedProductId" UUID,
    "messageAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScreenshotCase_pkey" PRIMARY KEY ("companyId","messageId")
);

-- CreateIndex
CREATE INDEX "ScreenshotCase_companyId_expiresAt_idx" ON "ScreenshotCase"("companyId", "expiresAt");

-- CreateIndex
CREATE INDEX "ScreenshotCase_companyId_messageAt_idx" ON "ScreenshotCase"("companyId", "messageAt");

-- CreateIndex
CREATE INDEX "ScreenshotCase_companyId_orderId_idx" ON "ScreenshotCase"("companyId", "orderId");

-- CreateIndex
CREATE INDEX "ScreenshotCase_companyId_pendingId_idx" ON "ScreenshotCase"("companyId", "pendingId");

-- AddForeignKey
ALTER TABLE "ScreenshotCase" ADD CONSTRAINT "ScreenshotCase_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScreenshotCase" ADD CONSTRAINT "ScreenshotCase_companyId_messageId_fkey" FOREIGN KEY ("companyId", "messageId") REFERENCES "ChatMessage"("companyId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- A case is `chosen` exactly when it applied a product.
ALTER TABLE "ScreenshotCase" ADD CONSTRAINT "ScreenshotCase_chosen_has_product" CHECK (("decision" = 'chosen') = ("chosenProductId" IS NOT NULL));

ALTER TABLE "ScreenshotCase" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ScreenshotCase" FORCE ROW LEVEL SECURITY;
CREATE POLICY screenshot_case_company_isolation ON "ScreenshotCase"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

-- Returns only company ids so the retention job can delete per company under RLS.
CREATE FUNCTION public.companies_with_expired_screenshot_cases(p_cutoff timestamptz)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT DISTINCT "companyId" FROM public."ScreenshotCase" WHERE "expiresAt" < p_cutoff
$$;
REVOKE ALL ON FUNCTION public.companies_with_expired_screenshot_cases(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.companies_with_expired_screenshot_cases(timestamptz) TO core_app;

-- Counts only: no ids and no text. `verdict` is the verdict of the case message's first `added` change row, so a message with several rows is one case.
-- `below_threshold_band` is, for the cases where the model picked a product that Yoyos did not apply, the lower bound of its 0.05 confidence band from 0.5 to 0.8
-- (0 holds every pick under 0.5); null for every other case. The window must satisfy since < until and be at most 366 days: the bounds the report use case checks,
-- enforced here as well because the function reads every company. A null company counts all of them.
CREATE FUNCTION public.screenshot_case_counts(p_since timestamptz, p_until timestamptz, p_company uuid)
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
    WHERE ch."companyId" = c."companyId" AND ch."messageId" = c."messageId" AND ch."kind" = 'added'
    ORDER BY ch."seq" LIMIT 1
  ) v ON true
  CROSS JOIN LATERAL (
    SELECT CASE WHEN c."decision" = 'none' AND c."choice" ->> 'kind' = 'product' THEN width_bucket((c."choice" ->> 'confidence')::numeric, 0.5, 0.8, 6) END AS bucket
  ) b
  WHERE c."messageAt" >= p_since AND c."messageAt" < p_until AND (p_company IS NULL OR c."companyId" = p_company)
  GROUP BY 1, 2, 3, 4;
END
$$;
REVOKE ALL ON FUNCTION public.screenshot_case_counts(timestamptz, timestamptz, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.screenshot_case_counts(timestamptz, timestamptz, uuid) TO core_app;

COMMIT;
