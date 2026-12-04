import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import type { SealedToken, ValidFiscalProfile } from "@core/src/features/invoicing/domain/fiscal-profile";
import { parseFiscalProfile } from "@core/src/features/invoicing/infrastructure/countries/peru/fiscal-profile";
import { findFiscalProfile, findLastUsedNumber, lockFiscalProfile, saveFiscalProfile } from "@core/src/features/invoicing/infrastructure/fiscal-profile-repository";

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("Repository tests require administrative test credentials");
const admin = new pg.Client({ connectionString: adminUrl });
const companyA = randomUUID();
const companyB = randomUUID();
const orderA = randomUUID();
const sentinel = "factpro-sentinel-token-9f8e7d";

const profile = (overrides: { legalName?: string; consumerNext?: string } = {}): ValidFiscalProfile => {
  const parsed = parseFiscalProfile({
    issuer: { taxId: "20601234567", legalName: overrides.legalName ?? "Kira Store SAC", tradeName: "", address: "Av. Larco 123", districtCode: "150122", establishmentCode: "0000" },
    series: { consumer: { series: "B001", nextNumber: overrides.consumerNext ?? "124" }, business: { series: "F001", nextNumber: "1" } },
  });
  if (!parsed.success) throw new Error("fixture");
  return parsed.data;
};
const sealed = () => new Uint8Array(randomBytes(40)) as SealedToken;
const asCompany = <T>(company: string, run: () => Promise<T>) => withTenantIsolation(company, run);
const save = (company: string, value: ValidFiscalProfile, token: { kind: "keep" } | { kind: "replace"; sealed: SealedToken }) =>
  asCompany(company, () => withinTransaction(() => saveFiscalProfile(value, token, { userId: "user-1", at: new Date("2026-12-01T12:00:00Z") })));

beforeAll(async () => {
  await admin.connect();
  for (const company of [companyA, companyB]) await admin.query(`INSERT INTO "Company" (id, name, country) VALUES ($1, 'Fiscal profile repository', 'PE')`, [company]);
  await admin.query(`INSERT INTO "Order" (id, "companyId", number, currency, total, "itemsTotal", "createdAt", "fromCatalog") VALUES ($1, $2, 1001, 'PEN', 10, 10, now(), true)`, [orderA, companyA]);
});

afterAll(async () => {
  await admin.query(`DELETE FROM "ElectronicReceipt" WHERE "companyId" IN ($1, $2)`, [companyA, companyB]);
  await admin.query(`DELETE FROM "ReceiptSeries" WHERE "companyId" IN ($1, $2)`, [companyA, companyB]);
  await admin.query(`DELETE FROM "FiscalProfile" WHERE "companyId" IN ($1, $2)`, [companyA, companyB]);
  await admin.query(`DELETE FROM "Order" WHERE "companyId" IN ($1, $2)`, [companyA, companyB]);
  await admin.query(`DELETE FROM "Company" WHERE id IN ($1, $2)`, [companyA, companyB]);
  await admin.end();
});

const storedToken = async (company: string) => Buffer.from((await admin.query(`SELECT "providerToken" FROM "FiscalProfile" WHERE "companyId" = $1`, [company])).rows[0].providerToken);

test("answers null for a company that never saved a profile", async () => {
  expect(await asCompany(companyB, () => findFiscalProfile(companyB, parseFiscalProfile))).toEqual({ success: true, data: null });
  expect(await asCompany(companyB, () => withinTransaction(() => lockFiscalProfile(companyB)))).toEqual({ success: true, data: null });
});

test("stores the token sealed and never returns it on read", async () => {
  const token = sealed();
  expect(await save(companyA, profile(), { kind: "replace", sealed: token })).toEqual({ success: true, data: null });
  expect((await storedToken(companyA)).equals(Buffer.from(token))).toBe(true);
  const read = await asCompany(companyA, () => findFiscalProfile(companyA, parseFiscalProfile));
  expect(read).toEqual({ success: true, data: { ...profile(), tokenSaved: true } });
  const text = JSON.stringify(read) + JSON.stringify(Object.keys(read.success ? read.data ?? {} : {}));
  expect(text).not.toContain(Buffer.from(token).toString("base64"));
  expect(text.toLowerCase()).not.toContain("providertoken");
  expect(text).not.toContain(sentinel);
  const rows = await admin.query(`SELECT "receiptKind", series, "nextNumber" FROM "ReceiptSeries" WHERE "companyId" = $1 ORDER BY "receiptKind"`, [companyA]);
  expect(rows.rows).toEqual([{ receiptKind: "business", series: "F001", nextNumber: "1" }, { receiptKind: "consumer", series: "B001", nextNumber: "124" }]);
});

test("keeping the token leaves the sealed bytes unchanged while the rest is saved", async () => {
  const before = await storedToken(companyA);
  expect(await save(companyA, profile({ legalName: "Kira Store Perú SAC", consumerNext: "130" }), { kind: "keep" })).toEqual({ success: true, data: null });
  expect((await storedToken(companyA)).equals(before)).toBe(true);
  const read = await asCompany(companyA, () => findFiscalProfile(companyA, parseFiscalProfile));
  expect(read).toMatchObject({ success: true, data: { issuer: { legalName: "Kira Store Perú SAC" }, series: { consumer: { nextNumber: 130 } } } });
});

test("replacing the token changes the sealed bytes", async () => {
  const before = await storedToken(companyA);
  await save(companyA, profile(), { kind: "replace", sealed: sealed() });
  expect((await storedToken(companyA)).equals(before)).toBe(false);
});

test("locks the profile and reports that its token is saved", async () => {
  expect(await asCompany(companyA, () => withinTransaction(() => lockFiscalProfile(companyA))))
    .toEqual({ success: true, data: { tokenSaved: true } });
});

test("a first save that keeps a token that does not exist fails and stores nothing", async () => {
  expect(await save(companyB, profile(), { kind: "keep" })).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
  expect((await admin.query(`SELECT 1 FROM "FiscalProfile" WHERE "companyId" = $1`, [companyB])).rowCount).toBe(0);
});

test("finds the highest number any attempt used with a series, in this company only", async () => {
  const insert = `INSERT INTO "ElectronicReceipt" (id, "companyId", "orderId", "receiptKind", series, number, status, "requestedAt", "rejectedAt", "rejectionReason", "taxableAmount", "taxAmount", "totalAmount", currency, document)
    VALUES ($1, $2, $3, 'consumer', 'B001', $4, $5, now(), $6, $7, 8.47, 1.53, 10, 'PEN', '{}')`;
  await admin.query(insert, [randomUUID(), companyA, orderA, 124, "rejected", new Date(), "provider_rejected"]);
  await admin.query(insert, [randomUUID(), companyA, orderA, 125, "unconfirmed", null, null]);
  expect(await asCompany(companyA, () => findLastUsedNumber("B001" as never))).toEqual({ success: true, data: 125 });
  expect(await asCompany(companyA, () => findLastUsedNumber("B002" as never))).toEqual({ success: true, data: null });
  expect(await asCompany(companyB, () => findLastUsedNumber("B001" as never))).toEqual({ success: true, data: null });
});

test("reports stored data that breaks the rules as INVALID_STORED_DATA", async () => {
  await admin.query(`UPDATE "FiscalProfile" SET "districtCode" = '999999' WHERE "companyId" = $1`, [companyA]);
  expect(await asCompany(companyA, () => findFiscalProfile(companyA, parseFiscalProfile))).toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA" } });
  await admin.query(`UPDATE "FiscalProfile" SET "districtCode" = '150122' WHERE "companyId" = $1`, [companyA]);
});
