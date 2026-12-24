-- Agency options name a courier instead of a list of agencies, options gain dispatch days and transit time, and rates and orders keep
-- the transit time. Existing options are converted from their chosen agencies; `DeliveryOptionAgency` stays for the previous version,
-- with a trigger that keeps `courierId` right while it writes. A later release drops both.
-- Three transactions, each bounding its lock wait to 5 s: the column of `Order` alone, so orders are never blocked while the second waits
-- for the settings; the other columns, the conversion and the trigger; the validation of the checks, which does not block writes.
-- Recovery:
-- - The first transaction fails: nothing was applied. Run `prisma migrate resolve --rolled-back 20261224184802_add_delivery_option_courier_and_dispatch`,
--   then deploy again.
-- - The second transaction fails: only the empty column of `Order` and its check are committed, and the first transaction can run again.
--   Run the same `resolve --rolled-back` and deploy again.
-- - The third transaction fails: the data is already converted. Run the whole third transaction by hand, then
--   `prisma migrate resolve --applied 20261224184802_add_delivery_option_courier_and_dispatch`.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Fail closed before changing anything: the tables of the conversion are FORCE ROW LEVEL SECURITY and it runs with no app.company_id,
-- so a role that does not bypass it would see no option, convert nothing and pass.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'The migration role must bypass row level security';
  END IF;
END
$$;

ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "deliveryTransitDays" SMALLINT;
ALTER TABLE "Order" DROP CONSTRAINT IF EXISTS "Order_deliveryTransitDays_check";
ALTER TABLE "Order" ADD CONSTRAINT "Order_deliveryTransitDays_check"
  CHECK ("deliveryTransitDays" IN (0, 1, 2, 3, 4, 5, 6, 7, 10, 15)) NOT VALID;
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- No save or quotation runs in between: both lock the settings row first.
LOCK TABLE "CompanyDeliverySettings" IN EXCLUSIVE MODE;

ALTER TABLE "DeliveryOption"
  ADD COLUMN "courierId" UUID,
  ADD COLUMN "dispatchWeekdays" SMALLINT[] NOT NULL DEFAULT ARRAY[]::SMALLINT[],
  ADD COLUMN "transitDays" SMALLINT;
ALTER TABLE "DeliveryRate" ADD COLUMN "transitDays" SMALLINT;

ALTER TABLE "DeliveryOption" ADD CONSTRAINT "DeliveryOption_courierId_fkey"
  FOREIGN KEY ("courierId") REFERENCES "Courier"("id") ON DELETE RESTRICT ON UPDATE NO ACTION NOT VALID;
-- The defaults keep every check true for the rows the previous version writes.
ALTER TABLE "DeliveryOption" ADD CONSTRAINT "DeliveryOption_courierId_method_check"
  CHECK (method = 'agency' OR "courierId" IS NULL) NOT VALID;
ALTER TABLE "DeliveryOption" ADD CONSTRAINT "DeliveryOption_dispatch_check"
  CHECK ("dispatchWeekdays" <@ ARRAY[1, 2, 3, 4, 5, 6, 7]::SMALLINT[] AND (cardinality("dispatchWeekdays") = 0) = ("transitDays" IS NULL)) NOT VALID;
ALTER TABLE "DeliveryOption" ADD CONSTRAINT "DeliveryOption_transitDays_check"
  CHECK ("transitDays" IN (0, 1, 2, 3, 4, 5, 6, 7, 10, 15)) NOT VALID;
ALTER TABLE "DeliveryRate" ADD CONSTRAINT "DeliveryRate_transitDays_check"
  CHECK ("transitDays" IN (0, 1, 2, 3, 4, 5, 6, 7, 10, 15)) NOT VALID;

-- The couriers of each option's chosen agencies; position 1 has the most agencies, ties by courier code.
CREATE TEMPORARY TABLE option_courier ON COMMIT DROP AS
SELECT oa."companyId", oa."optionId", a."courierId", c.code, c.name AS courier_name,
  row_number() OVER (PARTITION BY oa."companyId", oa."optionId" ORDER BY count(*) DESC, c.code) AS position
FROM "DeliveryOptionAgency" oa
JOIN "DeliveryAgency" a ON a.id = oa."agencyId"
JOIN "Courier" c ON c.id = a."courierId"
GROUP BY oa."companyId", oa."optionId", a."courierId", c.code, c.name;

-- An option keeps its id and its main courier.
UPDATE "DeliveryOption" o SET "courierId" = oc."courierId"
FROM option_courier oc
WHERE oc.position = 1 AND o."companyId" = oc."companyId" AND o.id = oc."optionId";

-- Each other courier of an option gets an option of its own in the same zone.
CREATE TEMPORARY TABLE split_option ON COMMIT DROP AS
SELECT gen_random_uuid() AS id, o."companyId", o.id AS "originalId", o."zoneId", oc."courierId",
  left(oc.courier_name, 110) AS courier_name,
  row_number() OVER (PARTITION BY o."companyId", o."zoneId", left(oc.courier_name, 110) ORDER BY o.id, oc.code) AS position
FROM option_courier oc
JOIN "DeliveryOption" o ON o."companyId" = oc."companyId" AND o.id = oc."optionId"
WHERE oc.position > 1;

-- A new option is named after its courier, or «Shalom 2», «Shalom 3»… when that name is taken in the zone, ignoring case.
WITH wanted AS (
  SELECT "companyId", "zoneId", courier_name, count(*) AS total FROM split_option GROUP BY "companyId", "zoneId", courier_name
), free_name AS (
  SELECT w."companyId", w."zoneId", w.courier_name, candidate.name,
    row_number() OVER (PARTITION BY w."companyId", w."zoneId", w.courier_name ORDER BY candidate.suffix) AS position
  FROM wanted w
  CROSS JOIN LATERAL (
    SELECT suffix, CASE WHEN suffix = 1 THEN w.courier_name ELSE w.courier_name || ' ' || suffix END AS name
    FROM generate_series(1, w.total + (SELECT count(*) FROM "DeliveryOption" o WHERE o."companyId" = w."companyId" AND o."zoneId" = w."zoneId")) AS suffix
  ) candidate
  WHERE NOT EXISTS (SELECT 1 FROM "DeliveryOption" o
    WHERE o."companyId" = w."companyId" AND o."zoneId" = w."zoneId" AND lower(o.name) = lower(candidate.name))
)
INSERT INTO "DeliveryOption" (id, "companyId", "zoneId", method, name, enabled, "priceAmount", "priceCurrency", "deliveryPayment",
  "extraFeeName", "extraFeeAmount", "extraFeePayment", "courierId")
SELECT s.id, s."companyId", s."zoneId", o.method, f.name, o.enabled, o."priceAmount", o."priceCurrency", o."deliveryPayment",
  o."extraFeeName", o."extraFeeAmount", o."extraFeePayment", s."courierId"
FROM split_option s
JOIN "DeliveryOption" o ON o."companyId" = s."companyId" AND o.id = s."originalId"
JOIN free_name f ON f."companyId" = s."companyId" AND f."zoneId" = s."zoneId" AND f.courier_name = s.courier_name AND f.position = s.position;

UPDATE "DeliveryOptionAgency" oa SET "optionId" = s.id
FROM split_option s, "DeliveryAgency" a
WHERE oa."companyId" = s."companyId" AND oa."optionId" = s."originalId" AND a.id = oa."agencyId" AND a."courierId" = s."courierId";

-- An agency option without agencies has no courier to offer.
UPDATE "DeliveryOption" SET enabled = false WHERE method = 'agency' AND "courierId" IS NULL;

-- The company's couriers are now only the identity orders store; the previous version ignores the agencies of a disabled one.
INSERT INTO "CompanyCourier" (id, "companyId", "courierId", enabled)
SELECT gen_random_uuid(), used."companyId", used."courierId", true
FROM (SELECT DISTINCT "companyId", "courierId" FROM "DeliveryOption" WHERE "courierId" IS NOT NULL) used
ON CONFLICT ("companyId", "courierId") DO NOTHING;
UPDATE "CompanyCourier" SET enabled = true WHERE NOT enabled;

-- Settings open on any client conflict, so no stale copy is saved over the conversion.
UPDATE "CompanyDeliverySettings" SET version = version + 1;

-- The previous version writes only the chosen agencies. Runs with the caller's rights, so row level security still applies.
CREATE FUNCTION public.set_delivery_option_courier() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  UPDATE public."DeliveryOption" o SET "courierId" = chosen."courierId"
  FROM (
    SELECT DISTINCT ON (i."companyId", i."optionId") i."companyId", i."optionId", a."courierId"
    FROM inserted i
    JOIN public."DeliveryAgency" a ON a.id = i."agencyId"
    JOIN public."Courier" c ON c.id = a."courierId"
    GROUP BY i."companyId", i."optionId", a."courierId", c.code
    ORDER BY i."companyId", i."optionId", count(*) DESC, c.code
  ) chosen
  WHERE o."companyId" = chosen."companyId" AND o.id = chosen."optionId" AND o."courierId" IS DISTINCT FROM chosen."courierId";
  RETURN NULL;
END
$$;

CREATE TRIGGER delivery_option_courier_from_agencies AFTER INSERT ON "DeliveryOptionAgency"
  REFERENCING NEW TABLE AS inserted FOR EACH STATEMENT EXECUTE FUNCTION public.set_delivery_option_courier();
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE "Order" VALIDATE CONSTRAINT "Order_deliveryTransitDays_check";
ALTER TABLE "DeliveryOption" VALIDATE CONSTRAINT "DeliveryOption_courierId_fkey";
ALTER TABLE "DeliveryOption" VALIDATE CONSTRAINT "DeliveryOption_courierId_method_check";
ALTER TABLE "DeliveryOption" VALIDATE CONSTRAINT "DeliveryOption_dispatch_check";
ALTER TABLE "DeliveryOption" VALIDATE CONSTRAINT "DeliveryOption_transitDays_check";
ALTER TABLE "DeliveryRate" VALIDATE CONSTRAINT "DeliveryRate_transitDays_check";
COMMIT;
