-- What the web inbox keeps. Additive: the running version selects none of it.
-- A lock that is not granted in time fails the deploy instead of holding the writers behind it.
-- Recovery from a timeout: prisma migrate resolve --rolled-back <migration>; deploy again.
SET lock_timeout = '3s';

-- The chats that exist are read: they take the time of the migration without rewriting the table.
ALTER TABLE "Chat" ADD COLUMN "lastActivityAt" TIMESTAMPTZ(3),
  ADD COLUMN "readAt" TIMESTAMPTZ(3) DEFAULT now(),
  ADD COLUMN "unreadCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Chat" ALTER COLUMN "readAt" DROP DEFAULT;
-- Validated in its own migration, without blocking writes.
ALTER TABLE "Chat" ADD CONSTRAINT "Chat_unreadCount_check" CHECK ("unreadCount" >= 0) NOT VALID;

-- A constant default does not rewrite the table.
ALTER TABLE "ChatMessage" ADD COLUMN "copyOfReply" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable, secured in the same transaction
CREATE TABLE "UnshownMessage" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "chatId" UUID NOT NULL,
    "externalMessageId" TEXT NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "sentAt" TIMESTAMPTZ(3) NOT NULL,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "UnshownMessage_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "UnshownMessage_kind_check" CHECK ("kind" IN ('audio', 'video', 'sticker', 'document', 'location', 'contact', 'other'))
);
CREATE UNIQUE INDEX "UnshownMessage_companyId_chatId_externalMessageId_key" ON "UnshownMessage"("companyId", "chatId", "externalMessageId");
CREATE INDEX "UnshownMessage_conversation_idx" ON "UnshownMessage"("companyId", "chatId", (LEAST("sentAt", "receivedAt")), "id");
ALTER TABLE "UnshownMessage" ADD CONSTRAINT "UnshownMessage_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "UnshownMessage" ADD CONSTRAINT "UnshownMessage_companyId_chatId_fkey" FOREIGN KEY ("companyId", "chatId") REFERENCES "Chat"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "UnshownMessage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "UnshownMessage" FORCE ROW LEVEL SECURITY;
CREATE POLICY unshown_message_company_isolation ON "UnshownMessage"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

RESET lock_timeout;
