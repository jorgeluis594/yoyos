-- Read-only count of what the migration `add_delivery_option_courier_and_dispatch` will convert, to run on production before merging.
-- Run it before the migration, as a role that bypasses row level security: psql "$DATABASE_URL" -f scripts/check-delivery-conversion.sql
BEGIN TRANSACTION READ ONLY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'This count needs a role that bypasses row level security: any other sees no option';
  END IF;
END
$$;

\echo 'Agency options by number of couriers of their chosen agencies (0: without agencies, turned off by the migration)'
SELECT couriers, count(*) AS options, count(*) FILTER (WHERE enabled) AS enabled_options, count(DISTINCT "companyId") AS companies
FROM (
  SELECT o."companyId", o.id, o.enabled, count(DISTINCT a."courierId") AS couriers
  FROM "DeliveryOption" o
  LEFT JOIN "DeliveryOptionAgency" oa ON oa."companyId" = o."companyId" AND oa."optionId" = o.id
  LEFT JOIN "DeliveryAgency" a ON a.id = oa."agencyId"
  WHERE o.method = 'agency'
  GROUP BY o."companyId", o.id, o.enabled
) per_option
GROUP BY couriers ORDER BY couriers;

\echo 'Enabled options of one courier that share places: the same zone, or enabled zones with a place in common'
WITH offered AS (
  SELECT o."companyId", o.id, o."zoneId", o."priceAmount", min(a."courierId"::text) AS "courierId"
  FROM "DeliveryOption" o
  JOIN "DeliveryZone" z ON z."companyId" = o."companyId" AND z.id = o."zoneId" AND z.enabled
  JOIN "DeliveryOptionAgency" oa ON oa."companyId" = o."companyId" AND oa."optionId" = o.id
  JOIN "DeliveryAgency" a ON a.id = oa."agencyId"
  WHERE o.method = 'agency' AND o.enabled
  GROUP BY o."companyId", o.id, o."zoneId", o."priceAmount"
  HAVING count(DISTINCT a."courierId") = 1
), place AS (
  SELECT "companyId", "zoneId", "departmentCode" AS code FROM "DeliveryZoneDepartment"
  UNION ALL SELECT "companyId", "zoneId", "provinceCode" FROM "DeliveryZoneProvince"
  UNION ALL SELECT "companyId", "zoneId", "districtCode" FROM "DeliveryZoneDistrict"
)
-- A department, province or district code is a prefix of the codes inside it.
SELECT one."companyId", c.name AS courier, one.id AS option_id, one."priceAmount" AS price, other.id AS other_option_id, other."priceAmount" AS other_price
FROM offered one
JOIN offered other ON other."companyId" = one."companyId" AND other."courierId" = one."courierId" AND other.id > one.id
JOIN "Courier" c ON c.id::text = one."courierId"
WHERE one."zoneId" = other."zoneId" OR EXISTS (
  SELECT 1 FROM place p JOIN place q ON q."companyId" = p."companyId" AND (starts_with(q.code, p.code) OR starts_with(p.code, q.code))
  WHERE p."companyId" = one."companyId" AND p."zoneId" = one."zoneId" AND q."zoneId" = other."zoneId")
ORDER BY one."companyId", courier, one.id;

COMMIT;
