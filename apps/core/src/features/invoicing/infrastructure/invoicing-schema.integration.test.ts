import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("Schema tests require administrative test credentials");
const admin = new pg.Client({ connectionString: adminUrl });
const app = new pg.Client({ connectionString: process.env.DATABASE_URL });
const companyA = randomUUID();
const companyB = randomUUID();
const orderA = randomUUID();
const orderB = randomUUID();

beforeAll(async () => {
  await admin.connect();
  await app.connect();
  for (const [company, order, number] of [[companyA, orderA, 1001], [companyB, orderB, 1001]] as const) {
    await admin.query(`INSERT INTO "Company" (id, name, country) VALUES ($1, 'Invoicing schema', 'PE')`, [company]);
    await admin.query(`INSERT INTO "Order" (id, "companyId", number, currency, total, "itemsTotal", "createdAt", "fromCatalog") VALUES ($1, $2, $3, 'PEN', 10, 10, now(), true)`, [order, company, number]);
  }
});

afterAll(async () => {
  await admin.query(`DELETE FROM "TaxSubmissionXml" WHERE "companyId" IN ($1, $2)`, [companyA, companyB]);
  await admin.query(`DELETE FROM "SaleDocument" WHERE "companyId" IN ($1, $2)`, [companyA, companyB]);
  await admin.query(`DELETE FROM "DocumentSeries" WHERE "companyId" IN ($1, $2)`, [companyA, companyB]);
  await admin.query(`DELETE FROM "FiscalProfile" WHERE "companyId" IN ($1, $2)`, [companyA, companyB]);
  await admin.query(`DELETE FROM "Order" WHERE "companyId" IN ($1, $2)`, [companyA, companyB]);
  await admin.query(`DELETE FROM "Company" WHERE id IN ($1, $2)`, [companyA, companyB]);
  await admin.end();
  await app.end();
});

/** Runs as `core_app` with the tenant of the request, in one transaction that is always rolled back unless `commit`. */
async function asTenant<T>(company: string, run: (query: pg.Client["query"]) => Promise<T>, commit = false): Promise<T> {
  await app.query("BEGIN");
  try {
    await app.query(`SELECT set_config('app.company_id', $1, true)`, [company]);
    const result = await run(app.query.bind(app) as pg.Client["query"]);
    await app.query(commit ? "COMMIT" : "ROLLBACK");
    return result;
  } catch (cause) {
    await app.query("ROLLBACK");
    throw cause;
  }
}
async function failure(run: Promise<unknown>) {
  try { await run; } catch (cause) { return cause as { code?: string; constraint?: string; message: string }; }
  throw new Error("Expected the statement to fail");
}

const submission = (id: string, orderId: string, overrides: Record<string, unknown> = {}) => {
  const row = { id, orderId, kind: "consumer", series: "B001", number: 1, status: "queued", requestedAt: new Date(), issuedAt: null, pdfSource: "provider",
    taxableAmount: 8.47, taxAmount: 1.53, totalAmount: 10, currency: "PEN", document: "{}", ...overrides };
  const columns = Object.keys(row);
  return { text: `INSERT INTO "SaleDocument" (${columns.map((column) => `"${column}"`).join(", ")}) VALUES (${columns.map((_, index) => `$${index + 1}`).join(", ")})`,
    values: Object.values(row) };
};

test("the migration creates the invoicing tables with RLS forced and Order.taxSubmissionLock", async () => {
  const tables = await admin.query(`SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity FROM pg_class c WHERE c.relname IN ('FiscalProfile', 'DocumentSeries', 'SaleDocument', 'TaxSubmissionXml') ORDER BY 1`);
  expect(tables.rows).toEqual(["DocumentSeries", "FiscalProfile", "SaleDocument", "TaxSubmissionXml"].map((relname) => ({ relname, relrowsecurity: true, relforcerowsecurity: true })));
  const column = await admin.query(`SELECT data_type, is_nullable FROM information_schema.columns WHERE table_name = 'Order' AND column_name = 'taxSubmissionLock'`);
  expect(column.rows).toEqual([{ data_type: "jsonb", is_nullable: "YES" }]);
});

test("an order cannot have two live submissions, and legacy attempts after a rejection stay valid", async () => {
  const [first, second, third] = [randomUUID(), randomUUID(), randomUUID()];
  await asTenant(companyA, async (query) => {
    await query(submission(first, orderA));
    await query("SAVEPOINT live");
    for (const status of ["queued", "issued", "unconfirmed"]) {
      const duplicate = await failure(query(submission(randomUUID(), orderA, { number: 2, status, issuedAt: status === "issued" ? new Date() : null })));
      expect(duplicate).toMatchObject({ code: "23505", constraint: "SaleDocument_live_order_key" });
      await query("ROLLBACK TO live");
    }
    await query(`UPDATE "SaleDocument" SET status = 'rejected', "rejectedAt" = now(), "rejectionReason" = 'provider_rejected', "nextCheckAt" = NULL WHERE id = $1`, [first]);
    await query(submission(second, orderA, { number: 2 }));
    await query(`UPDATE "SaleDocument" SET status = 'rejected', "rejectedAt" = now() WHERE id = $1`, [second]);
    await query(submission(third, orderA, { number: 3, status: "issued", issuedAt: new Date() }));
    expect((await query(`SELECT count(*)::int AS live FROM "SaleDocument" WHERE status IN ('queued', 'issued', 'unconfirmed')`)).rows).toEqual([{ live: 1 }]);
  });
});

test("an order has one document Yoyos prints, whatever its status, a rejected one included", async () => {
  const [first, second] = [randomUUID(), randomUUID()];
  await asTenant(companyA, async (query) => {
    await query(submission(first, orderA, { pdfSource: "own" }));
    await query(`UPDATE "SaleDocument" SET status = 'rejected', "rejectedAt" = now(), "rejectionReason" = 'provider_rejected', "nextCheckAt" = NULL WHERE id = $1`, [first]);
    expect(await failure(query(submission(second, orderA, { number: 2, pdfSource: "own" })))).toMatchObject({ code: "23505", constraint: "SaleDocument_own_order_key" });
  });
});

test("the delivery columns start empty and a send time does not have to follow the request time", async () => {
  const id = randomUUID();
  await asTenant(companyA, async (query) => {
    await query(submission(id, orderA, { pdfSource: "own", lastSentAt: new Date(Date.now() - 5_000), overdueLoggedAt: new Date(Date.now() - 5_000) }));
    expect((await query(`SELECT "lastSentAt" IS NOT NULL AS sent, "overdueLoggedAt" IS NOT NULL AS logged FROM "SaleDocument" WHERE id = $1`, [id])).rows).toEqual([{ sent: true, logged: true }]);
  });
});

test("a series and number belong to one submission of the company", async () => {
  const other = randomUUID();
  await admin.query(`INSERT INTO "Order" (id, "companyId", number, currency, total, "itemsTotal", "createdAt", "fromCatalog") VALUES ($1, $2, 1002, 'PEN', 10, 10, now(), true)`, [other, companyA]);
  await asTenant(companyA, async (query) => {
    await query(submission(randomUUID(), orderA));
    expect(await failure(query(submission(randomUUID(), other)))).toMatchObject({ code: "23505", constraint: "SaleDocument_companyId_series_number_key" });
  });
  // The same series and number are free in another company.
  await asTenant(companyB, async (query) => { await query(submission(randomUUID(), orderB)); });
});

test("a submission cannot be written for another company, and each company reads only its own", async () => {
  const id = randomUUID();
  const intruder = await failure(asTenant(companyB, (query) => query({ ...submission(id, orderA), text: submission(id, orderA).text.replace('"id",', '"id", "companyId",').replace("VALUES ($1,", "VALUES ($1, '" + companyA + "',") })));
  expect(intruder).toMatchObject({ code: "42501" });
  expect(await failure(asTenant(companyB, (query) => query(submission(randomUUID(), orderA))))).toMatchObject({ code: "23503", constraint: "SaleDocument_companyId_orderId_fkey" });
  await asTenant(companyA, async (query) => { await query(submission(id, orderA)); }, true);
  expect((await asTenant(companyB, (query) => query(`SELECT id FROM "SaleDocument" WHERE id = $1`, [id]))).rows).toEqual([]);
  expect((await asTenant(companyA, (query) => query(`SELECT id FROM "SaleDocument" WHERE id = $1`, [id]))).rows).toEqual([{ id }]);
  await admin.query(`DELETE FROM "SaleDocument" WHERE id = $1`, [id]);
});

test("the signed XML of a submission can only be stored by its own company, once", async () => {
  const id = randomUUID();
  await asTenant(companyA, async (query) => { await query(submission(id, orderA, { status: "issued", issuedAt: new Date() })); }, true);
  const xml = (saleDocumentId: string) => ({ text: `INSERT INTO "TaxSubmissionXml" ("saleDocumentId", content, sha256, "byteSize", "fetchedAt") VALUES ($1, '<x/>', 'abc', 4, now())`, values: [saleDocumentId] });
  expect(await failure(asTenant(companyB, (query) => query(xml(id))))).toMatchObject({ code: "23503", constraint: "TaxSubmissionXml_companyId_saleDocumentId_fkey" });
  expect(await failure(asTenant(companyB, (query) => query({ text: `INSERT INTO "TaxSubmissionXml" ("companyId", "saleDocumentId", content, sha256, "byteSize", "fetchedAt") VALUES ($1, $2, '<x/>', 'abc', 4, now())`, values: [companyA, id] }))))
    .toMatchObject({ code: "42501" });
  await asTenant(companyA, async (query) => {
    await query(xml(id));
    expect(await failure(query(xml(id)))).toMatchObject({ code: "23505" });
  });
  await admin.query(`DELETE FROM "SaleDocument" WHERE id = $1`, [id]);
});

test.each([
  ["amounts that do not add up", { taxableAmount: 8, taxAmount: 1.53 }, "SaleDocument_amounts_check"],
  ["a currency that is not supported", { currency: "XXX" }, "SaleDocument_currency_supported"],
  ["a submission kind that is not consumer or business", { kind: "boleta" }, "SaleDocument_kind_check"],
  // An unknown status also fails the issuedAt rule; Postgres reports the first constraint it evaluates, so either name proves the refusal.
  ["an unknown status", { status: "done" }, /SaleDocument_(status|issuedAt)_check/],
  ["a queued submission with an issue date", { issuedAt: new Date() }, "SaleDocument_issuedAt_check"],
  ["an issued submission without an issue date", { status: "issued" }, "SaleDocument_issuedAt_check"],
  ["an XML date on a queued submission", { xmlStoredAt: new Date() }, "SaleDocument_xmlStoredAt_check"],
  ["an unknown tax authority status", { taxAuthorityStatus: "rejected" }, "SaleDocument_taxAuthorityStatus_check"],
  ["a tax authority code that is too long", { taxAuthorityCode: "x".repeat(51) }, "SaleDocument_taxAuthorityCode_check"],
  ["an unknown amounts check", { amountsCheck: "fine" }, "SaleDocument_amountsCheck_check"],
  ["an unknown rejection reason", { rejectionReason: "bored" }, "SaleDocument_rejectionReason_check"],
  ["a number below 1", { number: 0 }, "SaleDocument_number_check"],
  ["the legacy pending status", { status: "pending" }, /SaleDocument_(status|issuedAt)_check/],
  ["an unknown PDF source", { pdfSource: "stored" }, "SaleDocument_pdfSource_check"],
])("the submission table refuses %s", async (_title, overrides, constraint) => {
  const refused = await failure(asTenant(companyA, (query) => query(submission(randomUUID(), orderA, overrides))));
  expect(refused.code).toBe("23514");
  expect(refused.constraint).toMatch(constraint instanceof RegExp ? constraint : new RegExp(`^${constraint}$`));
});

test("the fiscal profile and its series keep general bounds, not a country's formats", async () => {
  const profile = { taxId: "20123456789", legalName: "Kira SAC", address: "Av. Lima 123", districtCode: "150101", establishmentCode: "0000" };
  const insertProfile = (overrides: Record<string, unknown> = {}) => {
    const row = { ...profile, providerToken: Buffer.from([1]), updatedAt: new Date(), updatedBy: "user-1", ...overrides };
    const columns = Object.keys(row);
    return { text: `INSERT INTO "FiscalProfile" (${columns.map((column) => `"${column}"`).join(", ")}) VALUES (${columns.map((_, index) => `$${index + 1}`).join(", ")})`, values: Object.values(row) };
  };
  for (const [overrides, constraint] of [[{ taxId: "" }, "FiscalProfile_taxId_check"], [{ taxId: "x".repeat(21) }, "FiscalProfile_taxId_check"],
    [{ legalName: "" }, "FiscalProfile_legalName_check"], [{ address: "x".repeat(201) }, "FiscalProfile_address_check"], [{ tradeName: "x".repeat(201) }, "FiscalProfile_tradeName_check"],
    [{ districtCode: "" }, "FiscalProfile_districtCode_check"], [{ establishmentCode: "" }, "FiscalProfile_establishmentCode_check"],
    [{ establishmentCode: "x".repeat(11) }, "FiscalProfile_establishmentCode_check"]] as const)
    expect(await failure(asTenant(companyA, (query) => query(insertProfile(overrides))))).toMatchObject({ code: "23514", constraint });
  const series = (kind: string, value: string, next: number) => ({ text: `INSERT INTO "DocumentSeries" ("kind", series, "nextNumber", "providerCreated") VALUES ($1, $2, $3, false)`, values: [kind, value, next] });
  await asTenant(companyA, async (query) => {
    // A tax id, district and establishment code of another country's shape are accepted: their formats are the country module's.
    await query("SAVEPOINT foreign_profile");
    await query(insertProfile({ taxId: "12345678-K", districtCode: "SP-01", establishmentCode: "A1" }));
    await query("ROLLBACK TO foreign_profile");
    await query(insertProfile());
    await query(series("consumer", "B001", 1));
    await query(series("business", "F001", 100000000)); // no upper bound: the country's module owns the limit
    // The series format is the country module's; the table only bounds it to 1 to 8 capital letters or digits.
    for (const [args, constraint] of [[["consumer", "b001", 1], "DocumentSeries_series_check"], [["business", "", 1], "DocumentSeries_series_check"],
      [["consumer", "ABCDEFGHI", 1], "DocumentSeries_series_check"], [["ticket", "B001", 1], "DocumentSeries_kind_check"],
      [["business", "F002", 0], "DocumentSeries_nextNumber_check"]] as const) {
      await query("SAVEPOINT series");
      expect(await failure(query(series(args[0], args[1], args[2])))).toMatchObject({ code: "23514", constraint });
      await query("ROLLBACK TO series");
    }
  });
  // A series needs its company, not its fiscal profile: a company without one numbers its sales notes.
  await asTenant(companyB, async (query) => {
    await query({ text: `INSERT INTO "DocumentSeries" ("kind", series, "nextNumber") VALUES ('sales_note', 'NV01', 1)` });
    expect((await query(`SELECT count(*)::int AS profiles FROM "FiscalProfile"`)).rows).toEqual([{ profiles: 0 }]);
  });
  expect(await failure(asTenant(randomUUID(), (query) => query(series("consumer", "B001", 1))))).toMatchObject({ code: "23503", constraint: "DocumentSeries_companyId_fkey" });
});

/** While the delivery columns and the boleta indexes still live on this table, a sales note row is stored as a settled provider-PDF attempt so those indexes do not apply to it. */
const salesNote = (id: string, orderId: string, overrides: Record<string, unknown> = {}) =>
  submission(id, orderId, { kind: "sales_note", series: "NV01", number: 1, taxableAmount: null, taxAmount: null, status: "rejected", rejectedAt: new Date(), rejectionReason: "provider_rejected", pdfSource: "provider", ...overrides });

test("the database refuses a sales note with tax amounts and a boleta without them", async () => {
  await asTenant(companyA, async (query) => {
    await query(salesNote(randomUUID(), orderA));
    await query("SAVEPOINT amounts");
    for (const overrides of [{ taxableAmount: 8.47, taxAmount: 1.53 }, { taxableAmount: 10, taxAmount: null }, { taxableAmount: null, taxAmount: 0 }]) {
      expect(await failure(query(salesNote(randomUUID(), orderA, { number: 2, ...overrides })))).toMatchObject({ code: "23514", constraint: "SaleDocument_amounts_check" });
      await query("ROLLBACK TO amounts");
    }
    for (const kind of ["consumer", "business"]) {
      expect(await failure(query(submission(randomUUID(), orderA, { kind, number: 3, taxableAmount: null, taxAmount: null })))).toMatchObject({ code: "23514", constraint: "SaleDocument_amounts_check" });
      await query("ROLLBACK TO amounts");
    }
  });
});

test("the database refuses a second sales note for the same order and accepts a boleta next to it", async () => {
  await asTenant(companyA, async (query) => {
    await query(salesNote(randomUUID(), orderA));
    await query("SAVEPOINT second");
    expect(await failure(query(salesNote(randomUUID(), orderA, { number: 2 })))).toMatchObject({ code: "23505", constraint: "SaleDocument_sales_note_order_key" });
    await query("ROLLBACK TO second");
    await query(submission(randomUUID(), orderA, { pdfSource: "own" }));
  });
});

test("the database refuses a sales note series with providerCreated and a tax series without it", async () => {
  const insert = (kind: string, series: string, providerCreated: boolean | null) => ({ text: `INSERT INTO "DocumentSeries" ("kind", series, "nextNumber", "providerCreated") VALUES ($1, $2, 1, $3)`, values: [kind, series, providerCreated] });
  await asTenant(companyB, async (query) => {
    for (const [kind, series, created] of [["sales_note", "NV01", false], ["sales_note", "NV01", true], ["consumer", "B001", null], ["business", "F001", null]] as const) {
      await query("SAVEPOINT created");
      expect(await failure(query(insert(kind, series, created)))).toMatchObject({ code: "23514", constraint: "DocumentSeries_provider_created_check" });
      await query("ROLLBACK TO created");
    }
    await query(insert("sales_note", "NV01", null));
    await query(insert("consumer", "B001", false));
  });
});

test("the due-checks function lists each company with a due, unclaimed submission and nothing else", async () => {
  const [dueOrder, claimedOrder, futureOrder] = [randomUUID(), randomUUID(), randomUUID()];
  const now = new Date("2026-12-01T12:00:00Z");
  const at = (seconds: number) => new Date(now.getTime() + seconds * 1000);
  for (const [order, number] of [[dueOrder, 2001], [claimedOrder, 2002], [futureOrder, 2003]] as const)
    await admin.query(`INSERT INTO "Order" (id, "companyId", number, currency, total, "itemsTotal", "createdAt", "fromCatalog") VALUES ($1, $2, $3, 'PEN', 10, 10, now(), true)`, [order, companyA, number]);
  await asTenant(companyA, async (query) => {
    await query(submission(randomUUID(), claimedOrder, { number: 11, nextCheckAt: at(-10), checkClaimedUntil: at(60) }));
    await query(submission(randomUUID(), futureOrder, { number: 12, nextCheckAt: at(60) }));
  }, true);
  const listed = async () => (await app.query<{ id: string }>(`SELECT public.invoicing_companies_with_due_checks($1::timestamptz) AS id`, [now])).rows.map((row) => row.id);
  expect(await listed()).not.toContain(companyA);
  await asTenant(companyA, async (query) => {
    await query(submission(randomUUID(), dueOrder, { number: 13, nextCheckAt: at(-1) }));
    await query(submission(randomUUID(), orderA, { number: 14, nextCheckAt: at(-5), checkClaimedUntil: at(-1) }));
  }, true);
  // Visible without a tenant: it is a definer function that returns company ids only.
  expect((await listed()).filter((id) => id === companyA)).toEqual([companyA]);
  expect(await listed()).not.toContain(companyB);
  expect((await app.query(`SELECT proname, prosecdef FROM pg_proc WHERE proname = 'invoicing_companies_with_due_checks'`)).rows).toEqual([{ proname: "invoicing_companies_with_due_checks", prosecdef: true }]);
  expect((await admin.query(`SELECT has_function_privilege('public', 'public.invoicing_companies_with_due_checks(timestamptz)', 'EXECUTE') AS everyone`)).rows).toEqual([{ everyone: false }]);
});
