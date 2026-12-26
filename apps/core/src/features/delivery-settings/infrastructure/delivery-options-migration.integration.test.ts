import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import pg from "pg";
import { expect, test } from "vitest";
import { insertMainPlaces } from "@core/tests/support/main-places-sql";

const migrations = readdirSync("prisma/migrations", { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
const target = migrations.findIndex((name) => name.endsWith("_add_delivery_option_courier_and_dispatch"));

const psql = (url: string, args: readonly string[]) => execFileSync("psql", [url, "-q", "-v", "ON_ERROR_STOP=1", ...args], { stdio: "pipe" });
function migrate(url: string, names: readonly string[], ...before: string[]) {
  psql(url, [...before.flatMap((statement) => ["-c", statement]), ...names.flatMap((migration) => ["-f", `prisma/migrations/${migration}/migration.sql`])]);
}

/** Ids in the order of their number: the conversion processes options by id. */
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const shalom = id(901), olva = id(902);
const agencies = { s1: id(911), s2: id(912), o1: id(921), o2: id(922) };
const companyA = id(1), companyB = id(2), zoneA = id(11), zoneB = id(12);

type Option = Readonly<{ id: string; name: string; method?: "home" | "agency"; company?: string; zone?: string; enabled?: boolean; price?: number | null;
  payment?: string; extraFee?: readonly [string, number, string]; agencies?: readonly string[] }>;
const options: readonly Option[] = [
  { id: id(101), name: "olva", method: "home", price: 8 },
  { id: id(102), name: "Shalom", price: 12, extraFee: ["Embalaje", 5, "at_destination"], agencies: [agencies.s1, agencies.s2] },
  { id: id(103), name: "Mixta", price: 12, extraFee: ["Embalaje", 5, "at_destination"], agencies: [agencies.s1, agencies.s2, agencies.o1] },
  { id: id(104), name: "Empate", price: 14, payment: "at_destination", agencies: [agencies.s1, agencies.o1] },
  { id: id(105), name: "Más Olva", price: 9, agencies: [agencies.s1, agencies.o1, agencies.o2] },
  { id: id(106), name: "Sin agencias", price: 10, agencies: [] },
  { id: id(107), name: "Apagada", price: 11, enabled: false, agencies: [agencies.s1] },
  { id: id(108), name: "Gratis", price: 0, agencies: [agencies.s1] },
  { id: id(109), name: "Sin precio", price: null, payment: "at_destination", agencies: [agencies.s2] },
  { id: id(201), name: "Mixta", company: companyB, zone: zoneB, price: 20, agencies: [agencies.s1, agencies.s2, agencies.o1] },
];

/** A database with every migration before the target and two companies with production-like options, as the administrator. */
async function databaseBeforeConversion() {
  const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
  if (!adminUrl) throw new Error("Migration tests require administrative test credentials");
  const name = `delivery_options_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  const db = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  await db.connect();
  const close = async () => { await db.end(); await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`); await admin.end(); };
  try {
    migrate(url.toString(), migrations.slice(0, target));
    await seed(db);
  } catch (cause) {
    await close();
    throw cause;
  }
  return { db, url: url.toString(), name, close };
}

async function seed(db: pg.Client) {
  for (const [courierId, code, name] of [[shalom, "shalom", "Shalom"], [olva, "olva", "Olva"]])
    await db.query(`INSERT INTO "Courier" (id, code, name, enabled) VALUES ($1, $2, $3, true)`, [courierId, code, name]);
  for (const [key, agencyId] of Object.entries(agencies))
    await db.query(`INSERT INTO "DeliveryAgency" (id, "courierId", name, address, "districtCode", enabled) VALUES ($1, $2, $3, 'Av. Test 1', '150122', true)`,
      [agencyId, key.startsWith("s") ? shalom : olva, key]);
  for (const [companyId, zoneId] of [[companyA, zoneA], [companyB, zoneB]]) {
    await db.query(`INSERT INTO "Company" (id, name, country) VALUES ($1, 'Store', 'PE')`, [companyId]);
    await insertMainPlaces(db, companyId!);
    await db.query(`INSERT INTO "CompanyDeliverySettings" ("companyId", "homeEnabled", "agencyEnabled", "storeEnabled", version) VALUES ($1, true, true, false, 7)`, [companyId]);
    await db.query(`INSERT INTO "DeliveryZone" (id, "companyId", name, enabled) VALUES ($1, $2, 'Lima', true)`, [zoneId, companyId]);
  }
  await db.query(`INSERT INTO "CompanyCourier" (id, "companyId", "courierId", enabled) VALUES ($1, $2, $3, false)`, [id(31), companyA, shalom]);
  for (const option of options) {
    const companyId = option.company ?? companyA;
    await db.query(`INSERT INTO "DeliveryOption" (id, "companyId", "zoneId", method, name, enabled, "priceAmount", "priceCurrency", "deliveryPayment",
      "extraFeeName", "extraFeeAmount", "extraFeePayment") VALUES ($1, $2, $3, $4, $5, $6, $7, 'PEN', $8, $9, $10, $11)`,
    [option.id, companyId, option.zone ?? zoneA, option.method ?? "agency", option.name, option.enabled ?? true, option.price,
      option.payment ?? "prepaid", ...option.extraFee ?? [null, null, null]]);
    for (const agencyId of option.agencies ?? [])
      await db.query(`INSERT INTO "DeliveryOptionAgency" ("companyId", "optionId", "agencyId") VALUES ($1, $2, $3)`, [companyId, option.id, agencyId]);
  }
  await db.query(`INSERT INTO "FreeDelivery" (id, "companyId", name, minimum, currency, "allZones", "startsOn", "createdAt")
    VALUES ($1, $2, 'Envío gratis', 100, 'PEN', false, '2026-12-01', now())`, [id(41), companyA]);
  await db.query(`INSERT INTO "FreeDeliveryZone" ("companyId", "freeDeliveryId", "zoneId") VALUES ($1, $2, $3)`, [companyA, id(41), zoneA]);
  const orders = [
    [id(51), 1001, JSON.stringify({ id: id(41), name: "Envío gratis" }), zoneA, null, null],
    [id(52), 1002, null, zoneA, JSON.stringify({ method: "agency", agency: { id: agencies.o1 } }), null],
    [id(53), 1003, null, null, null, "2026-12-31"],
  ];
  for (const [orderId, number, freeDelivery, zoneId, delivery, day] of orders)
    await db.query(`INSERT INTO "Order" (id, number, "companyId", currency, total, "itemsTotal", "createdAt", "freeDelivery", "deliveryZoneId", delivery, "scheduledDispatchDate", "deliveryCost", "fromCatalog", "branchId")
      VALUES ($1, $2, $3, 'PEN', 50, 50, now(), $4, $5, $6, $7, 10, true, $3)`, [orderId, number, companyA, freeDelivery, zoneId, delivery, day]);
  await db.query(`INSERT INTO "Quotation" (id, "companyId", destination, "createdAt") VALUES ($1, $2, '{"country":"PE","districtCode":"150122","address":null,"instructions":null}', now())`, [id(61), companyA]);
  for (const [index, option] of options.filter((option) => !option.company).entries())
    await db.query(`INSERT INTO "DeliveryRate" (id, "companyId", "quotationId", method, "optionId", "districtCode", "priceAmount", "priceCurrency", "deliveryPayment", "settingsVersion", "createdAt")
      VALUES ($1, $2, $3, $4, $5, '150122', $6, 'PEN', $7, 7, now())`,
    [id(70 + index), companyA, id(61), option.method ?? "agency", option.id, option.price, option.payment ?? "prepaid"]);
}

const optionRows = async (db: pg.Client) => (await db.query(`SELECT id, "companyId", "zoneId", method, name, enabled, "priceAmount", "priceCurrency",
  "deliveryPayment", "extraFeeName", "extraFeeAmount", "extraFeePayment" FROM "DeliveryOption" ORDER BY id`)).rows;
/** Every row that must survive untouched; the new columns are left out. */
async function untouched(db: pg.Client) {
  const rows = async (table: string, omit = "") => (await db.query(`SELECT to_jsonb(t) ${omit} AS row FROM "${table}" t ORDER BY 1`)).rows;
  return { orders: await rows("Order", "- 'deliveryTransitDays'"), rates: await rows("DeliveryRate", "- 'transitDays'"), quotations: await rows("Quotation"),
    zones: await rows("DeliveryZone"), free: await rows("FreeDelivery"), freeZones: await rows("FreeDeliveryZone") };
}

test("the migration converts production-like data", async () => {
  expect(target).toBeGreaterThan(0);
  const { db, url, close } = await databaseBeforeConversion();
  try {
    const before = await optionRows(db);
    const kept = await untouched(db);
    migrate(url, [migrations[target]]);

    expect(await untouched(db)).toEqual(kept);
    const after = await optionRows(db);
    // Every column of every original option stays, except that the one without agencies is turned off.
    const originals = after.filter((row) => before.some((old) => old.id === row.id));
    expect(originals).toEqual(before.map((row) => row.id === id(106) ? { ...row, enabled: false } : row));

    const converted = (await db.query(`SELECT o.id, o.name, o."companyId", c.code, o."dispatchWeekdays", o."transitDays"
      FROM "DeliveryOption" o LEFT JOIN "Courier" c ON c.id = o."courierId" ORDER BY o.name, o."companyId"`)).rows;
    expect(converted.map((row) => [row.companyId, row.name, row.code])).toEqual(expect.arrayContaining([
      [companyA, "olva", null], [companyA, "Shalom", "shalom"], [companyA, "Mixta", "shalom"], [companyA, "Empate", "olva"], [companyA, "Más Olva", "olva"],
      [companyA, "Sin agencias", null], [companyA, "Apagada", "shalom"], [companyA, "Gratis", "shalom"], [companyA, "Sin precio", "shalom"],
      // Split options: «olva» and «Shalom» are taken in the zone, ignoring case.
      [companyA, "Olva 2", "olva"], [companyA, "Shalom 2", "shalom"], [companyA, "Shalom 3", "shalom"],
      [companyB, "Mixta", "shalom"], [companyB, "Olva", "olva"],
    ]));
    expect(converted).toHaveLength(options.length + 4);
    expect(converted.every((row) => row.transitDays === null && row.dispatchWeekdays.length === 0)).toBe(true);

    // A new option copies everything sold from its original, in the same zone and company.
    const sold = (name: string, companyId = companyA) => {
      const row = after.find((candidate) => candidate.name === name && candidate.companyId === companyId)!;
      return { ...row, id: null, name: null };
    };
    expect(sold("Olva 2")).toEqual(sold("Mixta"));
    expect(sold("Shalom 2")).toEqual(sold("Empate"));
    expect(sold("Shalom 3")).toEqual(sold("Más Olva"));
    expect(sold("Olva", companyB)).toEqual(sold("Mixta", companyB));

    // Each chosen agency is now under the option of its courier, in its own company.
    const chosen = await db.query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE a."courierId" = o."courierId" AND o."companyId" = oa."companyId")::int AS matching
      FROM "DeliveryOptionAgency" oa JOIN "DeliveryOption" o ON o.id = oa."optionId" JOIN "DeliveryAgency" a ON a.id = oa."agencyId"`);
    expect(chosen.rows[0]).toEqual({ total: 16, matching: 16 });
    expect((await db.query(`SELECT "companyId", "courierId", enabled, id = $1 AS "keptId" FROM "CompanyCourier" ORDER BY "companyId", "courierId"`, [id(31)])).rows).toEqual([
      { companyId: companyA, courierId: shalom, enabled: true, keptId: true }, { companyId: companyA, courierId: olva, enabled: true, keptId: false },
      { companyId: companyB, courierId: shalom, enabled: true, keptId: false }, { companyId: companyB, courierId: olva, enabled: true, keptId: false },
    ]);
    expect((await db.query(`SELECT version FROM "CompanyDeliverySettings"`)).rows).toEqual([{ version: 8 }, { version: 8 }]);
  } finally { await close(); }
});

test("the migration run by a role without BYPASSRLS raises and changes nothing", async () => {
  const { db, url, close } = await databaseBeforeConversion();
  try {
    const before = await optionRows(db);
    const role = `no_bypass_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    await db.query(`CREATE ROLE ${role} NOLOGIN NOBYPASSRLS`);
    // A role belongs to the whole server, so it is dropped also when an expectation fails.
    try {
      await db.query(`GRANT ALL ON SCHEMA public TO ${role}`);
      expect(() => migrate(url, [migrations[target]], `SET ROLE ${role}`)).toThrow(/must bypass row level security/);
      expect(await optionRows(db)).toEqual(before);
      expect((await db.query(`SELECT 1 FROM information_schema.columns WHERE column_name IN ('courierId', 'deliveryTransitDays', 'transitDays') AND table_name IN ('DeliveryOption', 'DeliveryRate', 'Order')`)).rows).toEqual([]);
    } finally {
      await db.query(`DROP OWNED BY ${role}`);
      await db.query(`DROP ROLE ${role}`);
    }
  } finally { await close(); }
});

/** The statements the deployed `writeDeliveryZones` sends for one agency option: it knows no courier and no days. */
async function previousVersionSave(app: pg.Client, companyId: string, option: Readonly<{ id: string; zoneId: string; name: string; agencyIds: readonly string[] }>) {
  await app.query("BEGIN");
  await app.query(`SELECT set_config('app.company_id', $1, true)`, [companyId]);
  const updated = await app.query(`UPDATE "DeliveryOption" SET name = $1, enabled = true, "priceAmount" = 14, "priceCurrency" = 'PEN', "deliveryPayment" = 'prepaid',
    "extraFeeName" = NULL, "extraFeeAmount" = NULL, "extraFeePayment" = NULL WHERE "companyId" = $2 AND id = $3`, [option.name, companyId, option.id]);
  if (updated.rowCount === 0)
    await app.query(`INSERT INTO "DeliveryOption" ("companyId", id, "zoneId", method, name, enabled, "priceAmount", "priceCurrency", "deliveryPayment")
      VALUES ($1, $2, $3, 'agency', $4, true, 14, 'PEN', 'prepaid')`, [companyId, option.id, option.zoneId, option.name]);
  await app.query(`DELETE FROM "DeliveryOptionAgency" WHERE "companyId" = $1 AND "optionId" = $2`, [companyId, option.id]);
  // Prisma's `createMany` is one INSERT with every row.
  await app.query(`INSERT INTO "DeliveryOptionAgency" ("companyId", "optionId", method, "agencyId") SELECT $1, $2, 'agency', unnest($3::uuid[])`,
    [companyId, option.id, option.agencyIds]);
  await app.query("COMMIT");
}

test("a write of the previous version sets the option's courier", async () => {
  const { db, url, name, close } = await databaseBeforeConversion();
  const appUrl = new URL(url);
  appUrl.username = "core_app";
  appUrl.password = "core_app_local";
  const app = new pg.Client({ connectionString: appUrl.toString() });
  try {
    migrate(url, [migrations[target]]);
    psql(url, ["-v", "app_password=core_app_local", "-v", `dbname=${name}`, "-f", "scripts/provision-role.sql"]);
    await app.connect();
    const stored = async (optionId: string) => (await db.query(`SELECT "courierId", "dispatchWeekdays", "transitDays" FROM "DeliveryOption" WHERE id = $1`, [optionId])).rows[0];
    await db.query(`UPDATE "DeliveryOption" SET "dispatchWeekdays" = '{2,4}', "transitDays" = 2 WHERE id = $1`, [id(102)]);

    await previousVersionSave(app, companyA, { id: id(102), zoneId: zoneA, name: "Shalom", agencyIds: [agencies.o1, agencies.o2] });
    expect(await stored(id(102))).toEqual({ courierId: olva, dispatchWeekdays: [2, 4], transitDays: 2 });

    await previousVersionSave(app, companyA, { id: id(301), zoneId: zoneA, name: "Nueva", agencyIds: [agencies.s1] });
    expect(await stored(id(301))).toEqual({ courierId: shalom, dispatchWeekdays: [], transitDays: null });

    // Another company's option is out of reach of the same statements and of the trigger.
    await expect(previousVersionSave(app, companyA, { id: id(201), zoneId: zoneB, name: "Ajena", agencyIds: [agencies.o1] })).rejects.toThrow();
    await app.query("ROLLBACK");
    expect(await stored(id(201))).toMatchObject({ courierId: shalom });
  } finally {
    await app.end();
    await close();
  }
});
