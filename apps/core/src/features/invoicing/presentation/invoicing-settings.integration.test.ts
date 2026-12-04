import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { action, loader } from "@core/app/routes/invoicing-settings";
import { withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("Route tests require administrative test credentials");
const admin = new pg.Client({ connectionString: adminUrl });
const companyA = randomUUID();
const companyB = randomUUID();
const companyCo = randomUUID();
const sentinel = "factpro-sentinel-token-5d4c3b";
const request = (token: unknown, overrides: Record<string, unknown> = {}) => ({
  issuer: { taxId: "20601234567", legalName: "Kira Store SAC", tradeName: "", address: "Av. Larco 123", districtCode: "150122", establishmentCode: "0000" },
  series: { consumer: { series: "B001", nextNumber: "124" }, business: { series: "F001", nextNumber: "1" } }, token, ...overrides });

const contextOf = (company: string, country: string) => ({ get: () => ({ company: { id: company, country }, user: { id: "seller-1" } }) });
const asSeller = <T>(company: string, country: string, run: (context: ReturnType<typeof contextOf>) => Promise<T>) => withTenantIsolation(company, () => run(contextOf(company, country)));
const save = (company: string, body: unknown, country = "PE") => asSeller(company, country, (context) =>
  action({ context, request: new Request("http://localhost/settings/invoicing", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) } as unknown as ActionFunctionArgs));
const read = (company: string, country = "PE") => asSeller(company, country, (context) => loader({ context } as unknown as LoaderFunctionArgs));
const stored = async (company: string) => (await admin.query(`SELECT "providerToken" FROM "FiscalProfile" WHERE "companyId" = $1`, [company])).rows[0]?.providerToken as Buffer | undefined;

beforeAll(async () => {
  await admin.connect();
  for (const [company, country] of [[companyA, "PE"], [companyB, "PE"], [companyCo, "CO"]]) await admin.query(`INSERT INTO "Company" (id, name, country) VALUES ($1, 'Invoicing settings', $2)`, [company, country]);
});
afterAll(async () => {
  await admin.query(`DELETE FROM "ReceiptSeries" WHERE "companyId" IN ($1, $2, $3)`, [companyA, companyB, companyCo]);
  await admin.query(`DELETE FROM "FiscalProfile" WHERE "companyId" IN ($1, $2, $3)`, [companyA, companyB, companyCo]);
  await admin.query(`DELETE FROM "Company" WHERE id IN ($1, $2, $3)`, [companyA, companyB, companyCo]);
  await admin.end();
});

test("a company that never saved reads no profile", async () => {
  expect(await read(companyA)).toEqual({ profile: null });
});

test("saves the profile and reloads it with Token guardado", async () => {
  expect(await save(companyA, request({ kind: "replace", value: sentinel }))).toEqual({ saved: true });
  const loaded = await read(companyA);
  expect(loaded.profile).toMatchObject({ tokenSaved: true, issuer: { taxId: "20601234567", districtCode: "150122" }, series: { consumer: { series: "B001", nextNumber: 124 }, business: { series: "F001", nextNumber: 1 } } });
  const bytes = await stored(companyA);
  expect(bytes?.[0]).toBe(1);
  for (const shown of [JSON.stringify(loaded), JSON.stringify({ saved: true })]) {
    expect(shown).not.toContain(sentinel);
    expect(shown).not.toContain(Buffer.from(sentinel).toString("base64"));
  }
  expect(bytes?.includes(Buffer.from(sentinel))).toBe(false);
});

test("leaving the token empty keeps the sealed bytes", async () => {
  const before = await stored(companyA);
  expect(await save(companyA, request({ kind: "keep" }, { issuer: { ...request(null).issuer, legalName: "Kira Perú SAC" } }))).toEqual({ saved: true });
  expect((await stored(companyA))?.equals(before as Buffer)).toBe(true);
  expect((await read(companyA)).profile?.issuer.legalName).toBe("Kira Perú SAC");
});

test("invalid fields come back marked and nothing is saved", async () => {
  const before = await read(companyA);
  const answer = await save(companyA, request({ kind: "keep" }, { issuer: { ...request(null).issuer, taxId: "123" }, series: { consumer: { series: "F001", nextNumber: "0" }, business: { series: "F001", nextNumber: "1" } } }));
  expect(answer).toEqual({ error: "invalid", issues: [{ field: "issuer.taxId", rule: "format" }, { field: "series.consumer.series", rule: "format" }, { field: "series.consumer.nextNumber", rule: "format" }] });
  expect(await read(companyA)).toEqual(before);
});

test("a first save without a token asks for it and stores nothing", async () => {
  expect(await save(companyB, request({ kind: "keep" }))).toEqual({ error: "token_required" });
  expect(await stored(companyB)).toBeUndefined();
});

test("a user of company A never reads company B's profile", async () => {
  await save(companyB, request({ kind: "replace", value: sentinel }, { issuer: { ...request(null).issuer, legalName: "Empresa B SAC" } }));
  expect((await read(companyA)).profile?.issuer.legalName).toBe("Kira Perú SAC");
  expect((await read(companyB)).profile?.issuer.legalName).toBe("Empresa B SAC");
});

test("answers not found for a company outside Peru", async () => {
  await expect(read(companyCo, "CO")).rejects.toMatchObject({ status: 404 });
  await expect(save(companyCo, request({ kind: "replace", value: sentinel }), "CO")).rejects.toMatchObject({ status: 404 });
  expect(await stored(companyCo)).toBeUndefined();
});
