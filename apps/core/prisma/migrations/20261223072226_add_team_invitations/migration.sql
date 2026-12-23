BEGIN;
SET LOCAL lock_timeout = '5s';
-- CreateTable
CREATE TABLE "TeamInvitation" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
    "email" TEXT NOT NULL,
    "role" "CompanyRole" NOT NULL,
    "invitedByUserId" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "sentAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeamInvitation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TeamInvitation_email_idx" ON "TeamInvitation"("email");

-- CreateIndex
CREATE UNIQUE INDEX "TeamInvitation_companyId_email_key" ON "TeamInvitation"("companyId", "email");

-- AddForeignKey
ALTER TABLE "TeamInvitation" ADD CONSTRAINT "TeamInvitation_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeamInvitation" ADD CONSTRAINT "TeamInvitation_companyId_invitedByUserId_fkey" FOREIGN KEY ("companyId", "invitedByUserId") REFERENCES "user"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- One spelling per address: every comparison of emails depends on it.
ALTER TABLE "TeamInvitation" ADD CONSTRAINT "TeamInvitation_email_normalized_check" CHECK ("email" = lower(btrim("email")));

ALTER TABLE "TeamInvitation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TeamInvitation" FORCE ROW LEVEL SECURITY;
CREATE POLICY team_invitation_company_isolation ON "TeamInvitation"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);

-- The one read of invitations across companies: the address is resolved here from the account, so no other one can be asked about.
CREATE FUNCTION public.account_invitations(p_user_id text)
RETURNS TABLE (company_id uuid, company_name text, role text, sent_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT i."companyId", c."name", i."role"::text, i."sentAt"
  FROM public."user" u
  JOIN public."TeamInvitation" i ON i."email" = lower(btrim(u."email"))
  JOIN public."Company" c ON c."id" = i."companyId"
  WHERE u."id" = p_user_id AND u."emailVerified" AND i."expiresAt" > now()
$$;
REVOKE ALL ON FUNCTION public.account_invitations(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.account_invitations(text) TO core_app;
COMMIT;
