-- Customer signup by email: only new, empty tables; no data changes. The foreign key locks "user" against writes while it is added,
-- so the lock wait is bounded. On failure nothing is applied: `prisma migrate resolve --rolled-back` this migration and deploy again.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- CreateTable
CREATE TABLE "AccountSignup" (
    "id" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "storeName" TEXT,
    "secretHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AccountSignup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccountSignupDay" (
    "day" DATE NOT NULL,
    "requests" INTEGER NOT NULL,

    CONSTRAINT "AccountSignupDay_pkey" PRIMARY KEY ("day")
);

-- CreateIndex
CREATE UNIQUE INDEX "AccountSignup_userId_key" ON "AccountSignup"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "AccountSignup_secretHash_key" ON "AccountSignup"("secretHash");

-- AddForeignKey
ALTER TABLE "AccountSignup" ADD CONSTRAINT "AccountSignup_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Checks of the stored values.
ALTER TABLE "AccountSignup" ADD CONSTRAINT "AccountSignup_secretHash_check" CHECK ("secretHash" ~ '^[0-9a-f]{64}$');
ALTER TABLE "AccountSignup" ADD CONSTRAINT "AccountSignup_storeName_check" CHECK ("storeName" IS NULL OR (char_length("storeName") BETWEEN 1 AND 120 AND "storeName" = btrim("storeName")));
ALTER TABLE "AccountSignupDay" ADD CONSTRAINT "AccountSignupDay_requests_check" CHECK ("requests" > 0);

COMMIT;
