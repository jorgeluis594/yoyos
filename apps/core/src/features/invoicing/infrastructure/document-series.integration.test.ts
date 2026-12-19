import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { prisma, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { findCompanyFiscalProfile, invoicing, invoicingCountryOf } from "@core/src/features/invoicing/composition";
import { asSeller, cleanupCompanies, newCompany, newOrder, type Company } from "@core/src/features/invoicing/infrastructure/sale-document-db.integration";
import { takeNextNumber } from "@core/src/features/invoicing/infrastructure/document-series-repository";

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("Series tests require administrative test credentials");
const admin = new pg.Client({ connectionString: adminUrl });
beforeAll(async () => { await admin.connect(); });
afterAll(async () => { await cleanupCompanies(); await admin.end(); });

const accessOf = (company: Company) => ({ companyId: company.id, userId: company.sellerId, country: "PE" });
const saveSeries = (company: Company, series: string, nextNumber: string) => asSeller(company, () => invoicing.saveSalesNoteSeries(accessOf(company), { series, nextNumber }));
const readSeries = (company: Company) => asSeller(company, () => invoicing.getSalesNoteSeries(accessOf(company)));
/** A sales note already issued with the series and number, stored the way the issue will (T4): enough for the series rules. */
async function seedSalesNote(company: Company, series: string, number: number) {
  const orderId = await newOrder(company);
  await admin.query(`INSERT INTO "SaleDocument" (id, "companyId", "orderId", kind, series, number, status, "requestedAt", "totalAmount", currency, document, "pdfSource")
    VALUES ($1, $2, $3, 'sales_note', $4, $5, 'queued', now(), 89, 'PEN', '{}', 'own')`, [randomUUID(), company.id, orderId, series, number]);
}

test("a company that never saved reads the default sales note series NV01 with next number 1", async () => {
  const company = await newCompany("PE", false);
  expect(await readSeries(company)).toEqual({ success: true, data: { series: "NV01", nextNumber: 1 } });
  expect((await admin.query(`SELECT count(*)::int AS rows FROM "DocumentSeries" WHERE "companyId" = $1`, [company.id])).rows).toEqual([{ rows: 0 }]);
});

test("a company without a fiscal profile saves its sales note series and the profile stays absent", async () => {
  const company = await newCompany("PE", false);
  expect(await saveSeries(company, "nv07", " 12 ")).toEqual({ success: true, data: { series: "NV07", nextNumber: 12 } });
  expect(await readSeries(company)).toEqual({ success: true, data: { series: "NV07", nextNumber: 12 } });
  expect((await admin.query(`SELECT kind, series, "nextNumber"::int AS next, "providerCreated" FROM "DocumentSeries" WHERE "companyId" = $1`, [company.id])).rows)
    .toEqual([{ kind: "sales_note", series: "NV07", next: 12, providerCreated: null }]);
  expect((await admin.query(`SELECT count(*)::int AS profiles FROM "FiscalProfile" WHERE "companyId" = $1`, [company.id])).rows).toEqual([{ profiles: 0 }]);
  // Saving the same values again is harmless.
  expect(await saveSeries(company, "NV07", "12")).toMatchObject({ success: true });
});

test("saving the series to NV02 with next number 50 makes the next number NV02-50", async () => {
  const company = await newCompany("PE", false);
  expect(await saveSeries(company, "NV02", "50")).toMatchObject({ success: true });
  const taken = await asSeller(company, () => withinTransaction(() => takeNextNumber("sales_note")));
  expect(taken).toEqual({ success: true, data: { series: "NV02", number: 50 } });
  expect(await readSeries(company)).toEqual({ success: true, data: { series: "NV02", nextNumber: 51 } });
});

test("the first sales note number creates the default series row when the company has none", async () => {
  const company = await newCompany("PE", false);
  expect(await asSeller(company, () => withinTransaction(() => takeNextNumber("sales_note")))).toMatchObject({ success: false });
  expect(await asSeller(company, () => withinTransaction(() => takeNextNumber("sales_note", { createWith: "NV01" as never })))).toEqual({ success: true, data: { series: "NV01", number: 1 } });
  expect(await asSeller(company, () => withinTransaction(() => takeNextNumber("sales_note", { createWith: "NV09" as never })))).toEqual({ success: true, data: { series: "NV01", number: 2 } });
});

test("a series that is not four letters or digits, or starts with B or F, answers a format issue and writes nothing", async () => {
  const company = await newCompany("PE", false);
  for (const series of ["B002", "F001", "NV1", "NV001"]) {
    expect(await saveSeries(company, series, "1")).toMatchObject({ success: false, error: { code: "INVALID_SALES_NOTE_SERIES", issues: [{ field: "series", rule: "format" }] } });
  }
  expect(await saveSeries(company, "", "0")).toMatchObject({ success: false, error: { issues: [{ field: "series", rule: "required" }, { field: "nextNumber", rule: "format" }] } });
  expect((await admin.query(`SELECT count(*)::int AS rows FROM "DocumentSeries" WHERE "companyId" = $1`, [company.id])).rows).toEqual([{ rows: 0 }]);
});

test("a next number at or below the last sales note issued with that series answers not_above_last with the last one", async () => {
  const company = await newCompany("PE", false);
  await seedSalesNote(company, "NV02", 50);
  expect(await saveSeries(company, "NV02", "10")).toMatchObject({ success: false, error: { issues: [{ field: "nextNumber", rule: "not_above_last", lastUsed: 50 }] } });
  expect(await saveSeries(company, "NV02", "50")).toMatchObject({ success: false, error: { issues: [{ field: "nextNumber", rule: "not_above_last", lastUsed: 50 }] } });
  expect(await saveSeries(company, "NV02", "51")).toMatchObject({ success: true });
  // Another series starts from any number.
  expect(await saveSeries(company, "NV03", "1")).toMatchObject({ success: true });
});

test("two simultaneous numbers of the same kind are consecutive and different kinds do not wait on each other", async () => {
  const company = await newCompany();
  const take = (kind: "consumer" | "business" | "sales_note", pause: number) => asSeller(company, () => withinTransaction(async () => {
    const taken = await takeNextNumber(kind, kind === "sales_note" ? { createWith: "NV01" as never } : {});
    await new Promise((resolve) => setTimeout(resolve, pause));
    return taken;
  }));
  const same = await Promise.all([take("consumer", 50), take("consumer", 50)]);
  expect(same.map((result) => result.success && result.data.number).sort()).toEqual([124, 125]);
  // A consumer issue holding its row for a second does not delay a business or a sales note issue.
  const slow = take("consumer", 1000);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const startedAt = Date.now();
  const others = await Promise.all([take("business", 0), take("sales_note", 0)]);
  expect(Date.now() - startedAt).toBeLessThan(800);
  expect(others).toEqual([{ success: true, data: { series: "F001", number: 1 } }, { success: true, data: { series: "NV01", number: 1 } }]);
  await slow;
});

test("the sales note series of another company is neither read nor written", async () => {
  const [mine, other] = [await newCompany("PE", false), await newCompany("PE", false)];
  expect(await saveSeries(other, "NV05", "70")).toMatchObject({ success: true });
  expect(await readSeries(mine)).toEqual({ success: true, data: { series: "NV01", nextNumber: 1 } });
  expect(await saveSeries(mine, "NV05", "3")).toMatchObject({ success: true });
  expect(await readSeries(other)).toEqual({ success: true, data: { series: "NV05", nextNumber: 70 } });
  expect(await asSeller(mine, async () => prisma.documentSeries.findMany({ select: { companyId: true } }))).toEqual([{ companyId: mine.id }]);
});

test("the fiscal profile is connected with its two tax series created and ignores the sales note series", async () => {
  const company = await newCompany();
  const rules = invoicingCountryOf("PE")!;
  const profileOf = () => asSeller(company, () => findCompanyFiscalProfile(company.id, rules));
  expect(await profileOf()).toMatchObject({ success: true, data: { connected: true, series: { consumer: { series: "B001", nextNumber: 124 }, business: { series: "F001", nextNumber: 1 } } } });
  expect(await saveSeries(company, "NV02", "50")).toMatchObject({ success: true });
  // The sales note row has no providerCreated and neither blocks `connected` nor appears in the profile.
  expect(await profileOf()).toMatchObject({ success: true, data: { connected: true, series: { consumer: { series: "B001" }, business: { series: "F001" } } } });
  await admin.query(`UPDATE "DocumentSeries" SET "providerCreated" = false WHERE "companyId" = $1 AND kind = 'business'`, [company.id]);
  expect(await profileOf()).toMatchObject({ success: true, data: { connected: false } });
});
