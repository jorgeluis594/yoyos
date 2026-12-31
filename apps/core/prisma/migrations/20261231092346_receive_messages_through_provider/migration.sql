-- Receiving messages through the messaging provider: nullable and new columns, two new tables, the search functions and the relaxed
-- or new constraints. No data is deleted or rewritten. Indexes on the existing tables are built CONCURRENTLY in the migrations that follow.
-- The changes to existing tables and the foreign keys to "Company" take strong locks: the wait is bounded and a timeout fails the
-- migration cleanly (run it again). The new tables are created and RLS-enabled in one transaction because default privileges give
-- core_app access immediately. Constraints on existing tables are added NOT VALID and validated after the commit.
BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE "ChatMessage"
  ADD COLUMN "pairedMessageId" TEXT,
  ADD COLUMN "photoState" VARCHAR(20),
  ALTER COLUMN "uploadedByUserId" DROP NOT NULL;

ALTER TABLE "Contact"
  ADD COLUMN "externalStorePhone" VARCHAR(16),
  ADD COLUMN "externalUserId" VARCHAR(200),
  ALTER COLUMN "whatsappAccountId" DROP NOT NULL,
  ALTER COLUMN "whatsappLid" DROP NOT NULL;

ALTER TABLE "Image" ADD COLUMN "contentHash" VARCHAR(64);

ALTER TABLE "MessagingConnection"
  ADD COLUMN "contactsRequestedAt" TIMESTAMPTZ(3),
  ADD COLUMN "historyRequestedAt" TIMESTAMPTZ(3),
  ADD COLUMN "historyRequestDueAt" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "LinkedStoreNumber" (
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "whatsappAccountId" VARCHAR(128) NOT NULL,
    "phoneNumber" VARCHAR(16) NOT NULL,
    "reportedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "LinkedStoreNumber_pkey" PRIMARY KEY ("companyId","whatsappAccountId"),
    CONSTRAINT "LinkedStoreNumber_whatsappAccountId_check" CHECK (char_length("whatsappAccountId") >= 1),
    CONSTRAINT "LinkedStoreNumber_phoneNumber_check" CHECK (char_length("phoneNumber") >= 1)
);

-- CreateTable
CREATE TABLE "MessagingNumberMark" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "externalNumberId" VARCHAR(64) NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "MessagingNumberMark_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "MessagingNumberMark_kind_check" CHECK ("kind" IN ('connecting', 'ended')),
    CONSTRAINT "MessagingNumberMark_externalNumberId_check" CHECK (char_length("externalNumberId") >= 1)
);

-- A company connects one number at a time.
CREATE UNIQUE INDEX "MessagingNumberMark_companyId_connecting_key" ON "MessagingNumberMark"("companyId") WHERE "kind" = 'connecting';

-- The search of a provider notice goes across companies, so it does not start with "companyId".
CREATE INDEX "MessagingNumberMark_externalNumberId_at_idx" ON "MessagingNumberMark"("externalNumberId", "at");

-- AddForeignKey
ALTER TABLE "LinkedStoreNumber" ADD CONSTRAINT "LinkedStoreNumber_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MessagingNumberMark" ADD CONSTRAINT "MessagingNumberMark_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant isolation
ALTER TABLE "LinkedStoreNumber" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LinkedStoreNumber" FORCE ROW LEVEL SECURITY;
CREATE POLICY linked_store_number_company_isolation ON "LinkedStoreNumber"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);
ALTER TABLE "MessagingNumberMark" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MessagingNumberMark" FORCE ROW LEVEL SECURITY;
CREATE POLICY messaging_number_mark_company_isolation ON "MessagingNumberMark"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

-- A contact has the identity of the linked phone, the identity the provider gives, or both.
ALTER TABLE "Contact"
  ADD CONSTRAINT "Contact_whatsapp_identity_check" CHECK (("whatsappAccountId" IS NULL) = ("whatsappLid" IS NULL)) NOT VALID,
  ADD CONSTRAINT "Contact_external_identity_check" CHECK (("externalStorePhone" IS NULL) = ("externalUserId" IS NULL)) NOT VALID,
  ADD CONSTRAINT "Contact_identity_present" CHECK ("whatsappLid" IS NOT NULL OR "externalUserId" IS NOT NULL) NOT VALID;

-- An image has its file or a photo state, never both; a text has neither. "IS NOT NULL" keeps a null state from passing as unknown.
ALTER TABLE "ChatMessage" DROP CONSTRAINT "ChatMessage_content_check";
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_content_check" CHECK (
  ("type" = 'text' AND "text" IS NOT NULL AND "caption" IS NULL AND "imageId" IS NULL AND "photoState" IS NULL)
  OR ("type" = 'image' AND "text" IS NULL AND (
    ("imageId" IS NOT NULL AND "photoState" IS NULL)
    OR ("imageId" IS NULL AND "photoState" IS NOT NULL AND "photoState" IN ('pending', 'unavailable'))
  ))
) NOT VALID;

-- An order taken from a chat may have no seller.
ALTER TABLE "Order" DROP CONSTRAINT "Order_seller_present";
ALTER TABLE "Order" ADD CONSTRAINT "Order_seller_present" CHECK ("sellerId" IS NOT NULL OR "fromCatalog" OR "chatId" IS NOT NULL) NOT VALID;

-- Searches that cross companies, for a provider notice and the minute job: each returns only what the caller needs to choose the
-- company, and the rest runs under that company's isolation.
CREATE FUNCTION public.find_messaging_number_holders(external_number text)
RETURNS TABLE ("companyId" uuid, "connectionId" uuid, "status" text, "connectedAt" timestamptz, "disconnectedAt" timestamptz, "phoneNumber" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ SELECT c."companyId", c.id, c.status::text, c."connectedAt", c."disconnectedAt", c."phoneNumber"::text
      FROM public."MessagingConnection" c WHERE c."externalNumberId" = external_number $$;
REVOKE ALL ON FUNCTION public.find_messaging_number_holders(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.find_messaging_number_holders(text) TO core_app;

CREATE FUNCTION public.find_messaging_number_marks(external_number text)
RETURNS TABLE ("companyId" uuid, "kind" text, "at" timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ SELECT m."companyId", m.kind::text, m."at" FROM public."MessagingNumberMark" m WHERE m."externalNumberId" = external_number $$;
REVOKE ALL ON FUNCTION public.find_messaging_number_marks(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.find_messaging_number_marks(text) TO core_app;

CREATE FUNCTION public.find_connected_number_company(phone text)
RETURNS TABLE ("companyId" uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ SELECT c."companyId" FROM public."MessagingConnection" c WHERE c.status = 'connected' AND c."phoneNumber" = phone $$;
REVOKE ALL ON FUNCTION public.find_connected_number_company(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.find_connected_number_company(text) TO core_app;

CREATE FUNCTION public.list_due_history_requests(due timestamptz)
RETURNS TABLE ("companyId" uuid, "connectionId" uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ SELECT c."companyId", c.id FROM public."MessagingConnection" c
      WHERE c.status = 'connected' AND c."historyRequestDueAt" <= due $$;
REVOKE ALL ON FUNCTION public.list_due_history_requests(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_due_history_requests(timestamptz) TO core_app;
COMMIT;

-- Validation scans the existing rows without blocking writes.
ALTER TABLE "Contact" VALIDATE CONSTRAINT "Contact_whatsapp_identity_check";
ALTER TABLE "Contact" VALIDATE CONSTRAINT "Contact_external_identity_check";
ALTER TABLE "Contact" VALIDATE CONSTRAINT "Contact_identity_present";
ALTER TABLE "ChatMessage" VALIDATE CONSTRAINT "ChatMessage_content_check";
ALTER TABLE "Order" VALIDATE CONSTRAINT "Order_seller_present";
