-- The identity the messaging provider gives a person; the identity of the linked phone becomes optional.
-- The checks are added NOT VALID and validated by a later migration.
-- It alters one existing table, in its own short transaction: holding the lock of one table while waiting for another would deadlock
-- with a message being stored. The wait is bounded. Recovery from a timeout: prisma migrate resolve --rolled-back <migration>; deploy again.
BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE "Contact"
  ADD COLUMN "externalStorePhone" VARCHAR(16),
  ADD COLUMN "externalUserId" VARCHAR(200),
  ALTER COLUMN "whatsappAccountId" DROP NOT NULL,
  ALTER COLUMN "whatsappLid" DROP NOT NULL;

-- A contact has the identity of the linked phone, the identity the provider gives, or both.
ALTER TABLE "Contact"
  ADD CONSTRAINT "Contact_whatsapp_identity_check" CHECK (("whatsappAccountId" IS NULL) = ("whatsappLid" IS NULL)) NOT VALID,
  ADD CONSTRAINT "Contact_external_identity_check" CHECK (("externalStorePhone" IS NULL) = ("externalUserId" IS NULL)) NOT VALID,
  ADD CONSTRAINT "Contact_identity_present" CHECK ("whatsappLid" IS NOT NULL OR "externalUserId" IS NOT NULL) NOT VALID;
COMMIT;
