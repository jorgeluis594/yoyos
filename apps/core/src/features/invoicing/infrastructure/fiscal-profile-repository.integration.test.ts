import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import type { SealedToken, ValidFiscalProfile } from "@core/src/features/invoicing/domain/fiscal-profile";
import { parseFiscalProfile } from "@core/src/features/invoicing/infrastructure/countries/peru/fiscal-profile";
import { findProviderSetup, recordSetupStep } from "@core/src/features/invoicing/infrastructure/provider-setup-repository";
import type { SetupStep } from "@core/src/features/invoicing/application/provider-onboarding";
import { findFiscalProfile, findLastUsedNumber, lockFiscalProfile, saveFiscalProfile } from "@core/src/features/invoicing/infrastructure/fiscal-profile-repository";
import { insertMainPlaces } from "@core/tests/support/main-places-sql";

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("Repository tests require administrative test credentials");
const admin = new pg.Client({ connectionString: adminUrl });
const companyA = randomUUID();
const companyB = randomUUID();
const orderA = randomUUID();

const profile = (overrides: { legalName?: string; consumerNext?: string } = {}): ValidFiscalProfile => {
  const parsed = parseFiscalProfile({
    issuer: { taxId: "20601234567", legalName: overrides.legalName ?? "Kira Store SAC", tradeName: "", address: "Av. Larco 123", districtCode: "150122", establishmentCode: "0000" },
    series: { consumer: { series: "B001", nextNumber: overrides.consumerNext ?? "124" }, business: { series: "F001", nextNumber: "1" } },
  });
  if (!parsed.success) throw new Error("fixture");
  return parsed.data;
};
const asCompany = <T>(company: string, run: () => Promise<T>) => withTenantIsolation(company, run);
const save = (company: string, value: ValidFiscalProfile) =>
  asCompany(company, () => withinTransaction(() => saveFiscalProfile(value, { userId: "user-1", at: new Date("2026-12-01T12:00:00Z") })));
const record = (company: string, step: SetupStep) => asCompany(company, () => withinTransaction(() => recordSetupStep(step)));

beforeAll(async () => {
  await admin.connect();
  for (const company of [companyA, companyB]) await admin.query(`INSERT INTO "Company" (id, name, country) VALUES ($1, 'Fiscal profile repository', 'PE')`, [company]);
  for (const company of [companyA, companyB]) await insertMainPlaces(admin, company);
  await admin.query(`INSERT INTO "Order" (id, "companyId", "branchId", number, currency, total, "itemsTotal", "createdAt", "fromCatalog") VALUES ($1, $2, $2, 1001, 'PEN', 10, 10, now(), true)`, [orderA, companyA]);
});

afterAll(async () => {
  await admin.query(`DELETE FROM "TaxSubmission" WHERE "companyId" IN ($1, $2)`, [companyA, companyB]);
  await admin.query(`DELETE FROM "SaleDocument" WHERE "companyId" IN ($1, $2)`, [companyA, companyB]);
  await admin.query(`DELETE FROM "DocumentSeries" WHERE "companyId" IN ($1, $2)`, [companyA, companyB]);
  await admin.query(`DELETE FROM "FiscalProfile" WHERE "companyId" IN ($1, $2)`, [companyA, companyB]);
  await admin.query(`DELETE FROM "Order" WHERE "companyId" IN ($1, $2)`, [companyA, companyB]);
  await admin.query(`DELETE FROM "Branch" WHERE "companyId" IN ($1, $2)`, [companyA, companyB]);
  await admin.query(`DELETE FROM "Warehouse" WHERE "companyId" IN ($1, $2)`, [companyA, companyB]);
  await admin.query(`DELETE FROM "Company" WHERE id IN ($1, $2)`, [companyA, companyB]);
  await admin.end();
});

const storedToken = async (company: string) => (await admin.query(`SELECT "providerToken" FROM "FiscalProfile" WHERE "companyId" = $1`, [company])).rows[0].providerToken as Buffer | null;
const sealed = () => new Uint8Array(randomBytes(40)) as SealedToken;

test("answers null for a company that never saved a profile", async () => {
  expect(await asCompany(companyB, () => findFiscalProfile(companyB, parseFiscalProfile))).toEqual({ success: true, data: null });
  expect(await asCompany(companyB, () => withinTransaction(() => lockFiscalProfile(companyB)))).toEqual({ success: true, data: null });
});

test("saves the profile with no token and reports it as not connected, without ever reading a token", async () => {
  expect(await save(companyA, profile())).toEqual({ success: true, data: null });
  expect(await storedToken(companyA)).toBeNull();
  const read = await asCompany(companyA, () => findFiscalProfile(companyA, parseFiscalProfile));
  expect(read).toEqual({ success: true, data: { ...profile(), connected: false } });
  expect(JSON.stringify(read).toLowerCase()).not.toContain("providertoken");
  const rows = await admin.query(`SELECT "kind", series, "nextNumber", "providerCreated" FROM "DocumentSeries" WHERE "companyId" = $1 ORDER BY "kind"`, [companyA]);
  expect(rows.rows).toEqual([{ kind: "business", series: "F001", nextNumber: "1", providerCreated: false }, { kind: "consumer", series: "B001", nextNumber: "124", providerCreated: false }]);
  expect(await asCompany(companyA, () => findProviderSetup(companyA))).toEqual({ success: true, data: { token: null, dataSent: false, establishmentCreated: false, seriesCreated: { consumer: false, business: false } } });
});

test("records each setup step, stores the company token sealed and reports connected only when every step is done", async () => {
  const token = sealed();
  expect(await record(companyA, { kind: "company", token })).toEqual({ success: true, data: null });
  expect((await storedToken(companyA))?.equals(Buffer.from(token))).toBe(true);
  expect(await asCompany(companyA, () => findFiscalProfile(companyA, parseFiscalProfile))).toMatchObject({ data: { connected: false } });
  await record(companyA, { kind: "data" });
  await record(companyA, { kind: "establishment" });
  await record(companyA, { kind: "series", documentKind: "consumer", series: "B001" as never });
  expect(await asCompany(companyA, () => findFiscalProfile(companyA, parseFiscalProfile))).toMatchObject({ data: { connected: false } });
  await record(companyA, { kind: "series", documentKind: "business", series: "F001" as never });
  const setup = await asCompany(companyA, () => findProviderSetup(companyA));
  expect(setup).toMatchObject({ success: true, data: { dataSent: true, establishmentCreated: true, seriesCreated: { consumer: true, business: true } } });
  expect(await asCompany(companyA, () => findFiscalProfile(companyA, parseFiscalProfile))).toMatchObject({ data: { connected: true } });
  const read = JSON.stringify(await asCompany(companyA, () => findFiscalProfile(companyA, parseFiscalProfile)));
  expect(read).not.toContain(Buffer.from(token).toString("base64"));
});

test("saving again leaves the token and the setup alone, while a changed series code is not created at the provider any more", async () => {
  const before = await storedToken(companyA);
  expect(await save(companyA, profile({ legalName: "Kira Store Perú SAC", consumerNext: "130" }))).toEqual({ success: true, data: null });
  expect((await storedToken(companyA))?.equals(before ?? Buffer.alloc(0))).toBe(true);
  expect(await asCompany(companyA, () => findFiscalProfile(companyA, parseFiscalProfile))).toMatchObject({ success: true, data: { issuer: { legalName: "Kira Store Perú SAC" }, series: { consumer: { nextNumber: 130 } }, connected: true } });
  const changed = parseFiscalProfile({ issuer: profile().issuer, series: { consumer: { series: "B002", nextNumber: "1" }, business: { series: "F001", nextNumber: "1" } } });
  if (!changed.success) throw new Error("fixture");
  await save(companyA, changed.data);
  expect(await asCompany(companyA, () => findProviderSetup(companyA))).toMatchObject({ data: { dataSent: true, seriesCreated: { consumer: false, business: true } } });
  // A step recorded for a code that was replaced meanwhile does not count for the new one.
  await record(companyA, { kind: "series", documentKind: "consumer", series: "B001" as never });
  expect(await asCompany(companyA, () => findProviderSetup(companyA))).toMatchObject({ data: { seriesCreated: { consumer: false } } });
  await record(companyA, { kind: "series", documentKind: "consumer", series: "B002" as never });
  expect(await asCompany(companyA, () => findProviderSetup(companyA))).toMatchObject({ data: { seriesCreated: { consumer: true } } });
});

test("locks the profile row of a company that has one", async () => {
  expect(await asCompany(companyA, () => withinTransaction(() => lockFiscalProfile(companyA)))).toEqual({ success: true, data: null });
});

test("finds the highest number any attempt used with a series, in this company only", async () => {
  const insert = `INSERT INTO "SaleDocument" (id, "companyId", "orderId", "kind", series, number, "requestedAt", "taxableAmount", "taxAmount", "totalAmount", currency, document, "pdfSource")
    VALUES ($1, $2, $3, 'consumer', 'B001', $4, now(), 8.47, 1.53, 10, 'PEN', '{}', 'provider')`;
  await admin.query(insert, [randomUUID(), companyA, orderA, 124]);
  await admin.query(insert, [randomUUID(), companyA, orderA, 125]);
  expect(await asCompany(companyA, () => findLastUsedNumber("B001" as never))).toEqual({ success: true, data: 125 });
  expect(await asCompany(companyA, () => findLastUsedNumber("B002" as never))).toEqual({ success: true, data: null });
  expect(await asCompany(companyB, () => findLastUsedNumber("B001" as never))).toEqual({ success: true, data: null });
});

test("reports stored data that breaks the rules as INVALID_STORED_DATA", async () => {
  await admin.query(`UPDATE "FiscalProfile" SET "districtCode" = '999999' WHERE "companyId" = $1`, [companyA]);
  expect(await asCompany(companyA, () => findFiscalProfile(companyA, parseFiscalProfile))).toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA" } });
  await admin.query(`UPDATE "FiscalProfile" SET "districtCode" = '150122' WHERE "companyId" = $1`, [companyA]);
});
