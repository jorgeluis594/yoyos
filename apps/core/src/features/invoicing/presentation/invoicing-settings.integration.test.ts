import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { startFakeFactpro } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/fake-factpro-server";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";

/** The settings route against the real composition and the fake provider: the first save creates the business there, a failure is retried, a series change reaches it. */
const fake = await startFakeFactpro();
const accountToken = "account-token-sentinel-7a1b";
process.env.FACTPRO_API_URL = fake.url;
process.env.FACTPRO_ACCOUNT_TOKEN = accountToken;
const { action, loader } = await import("@core/app/routes/invoicing-settings");

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("Route tests require administrative test credentials");
const admin = new pg.Client({ connectionString: adminUrl });
const companyA = randomUUID();
const companyB = randomUUID();
const companyCo = randomUUID();
const companyD = randomUUID();
const issuer = { taxId: "20601234567", legalName: "Kira Store SAC", tradeName: "", address: "Av. Larco 123", districtCode: "150122", establishmentCode: "0000" };
const request = (overrides: Record<string, unknown> = {}) => ({ intent: "profile", issuer, series: { consumer: { series: "B001", nextNumber: "124" }, business: { series: "F001", nextNumber: "1" } }, ...overrides });

const contextOf = (company: string, country: string) => ({ get: () => ({ company: { id: company, country }, user: { id: "seller-1" }, permissions: permissionsOf("admin") }) });
const asSeller = <T>(company: string, country: string, run: (context: ReturnType<typeof contextOf>) => Promise<T>) => withTenantIsolation(company, () => run(contextOf(company, country)));
const save = (company: string, body: unknown, country = "PE") => asSeller(company, country, (context) =>
  action({ context, request: new Request("http://localhost/settings/invoicing", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) } as unknown as ActionFunctionArgs));
const read = (company: string, country = "PE") => asSeller(company, country, (context) => loader({ context } as unknown as LoaderFunctionArgs));
const stored = async (company: string) => (await admin.query(`SELECT "providerToken" FROM "FiscalProfile" WHERE "companyId" = $1`, [company])).rows[0]?.providerToken as Buffer | null | undefined;
const steps = async (company: string) => (await admin.query(`SELECT "providerDataSent" AS data, "providerEstablishmentCreated" AS establishment FROM "FiscalProfile" WHERE "companyId" = $1`, [company])).rows[0];

beforeAll(async () => {
  await admin.connect();
  for (const [company, country] of [[companyA, "PE"], [companyB, "PE"], [companyCo, "CO"], [companyD, "PE"]]) await admin.query(`INSERT INTO "Company" (id, name, country) VALUES ($1, 'Invoicing settings', $2)`, [company, country]);
});
// The tests build on each other: the provider keeps the companies the earlier saves created.
beforeEach(() => { fake.requests.length = 0; fake.script.onboarding = () => null; fake.script.accountToken = accountToken; });
afterAll(async () => {
  await admin.query(`DELETE FROM "DocumentSeries" WHERE "companyId" IN ($1, $2, $3, $4)`, [companyA, companyB, companyCo, companyD]);
  await admin.query(`DELETE FROM "FiscalProfile" WHERE "companyId" IN ($1, $2, $3, $4)`, [companyA, companyB, companyCo, companyD]);
  await admin.query(`DELETE FROM "Company" WHERE id IN ($1, $2, $3, $4)`, [companyA, companyB, companyCo, companyD]);
  await admin.end();
  await fake.close();
});

const secrets = (company: { token: string }) => [accountToken, company.token];
const bodiesOf = (path: string, method = "POST") => fake.requests.filter((entry) => entry.path === path && entry.method === method).map((entry) => entry.body);

test("a company that never saved reads no profile", async () => {
  expect(await read(companyA)).toEqual({ profile: null, salesNoteSeries: { series: "NV01", nextNumber: 1 }, automaticIssue: { on: false, availability: "profile_incomplete" }, country: "PE" });
});

test("the first save creates the company, updates it, creates the establishment and both series at the provider, and reads back connected", async () => {
  expect(await save(companyA, request())).toEqual({ saved: true });
  const company = fake.companies.get("20601234567")!;
  expect(fake.requests.map((entry) => `${entry.method} ${entry.path}`)).toEqual(["POST /api/v2/empresas", "PUT /api/v2/empresas", "POST /api/v2/establecimientos", "GET /api/v2/establecimientos", "POST /api/v2/series/1", "GET /api/v2/establecimientos", "POST /api/v2/series/1"]);
  // The account token reaches only the company creation; every later call carries the company's own.
  expect(fake.requests.map((entry) => entry.authorization)).toEqual([`Bearer ${accountToken}`, ...Array(6).fill(`Bearer ${company.token}`)]);
  expect(bodiesOf("/api/v2/empresas")).toEqual([{ ruc: "20601234567", nombre_empresa: "Kira Store SAC", tipo_api: "1" }]);
  expect(company.data).toEqual({ razon_social: "Kira Store SAC", nombre_comercial: "Kira Store SAC", entorno_sunat: "Demo", soap_usuario: "", soap_clave: "", cdr: "true" });
  expect(company.establishments[0]?.body).toMatchObject({ codigo: "0000", nombre_establecimiento: "Kira Store SAC", departamento: "LIMA", provincia: "LIMA METROPOLITANA", distrito: "MIRAFLORES", direccion: "Av. Larco 123" });
  expect(company.series.map((entry) => entry.body)).toEqual([{ tipo_documento: "BOLETA DE VENTA ELECTRÓNICA", numero: "B001" }, { tipo_documento: "FACTURA ELECTRÓNICA", numero: "F001" }]);
  const loaded = await read(companyA);
  expect(loaded.profile).toMatchObject({ connected: true, issuer: { taxId: "20601234567", districtCode: "150122" }, series: { consumer: { series: "B001", nextNumber: 124 }, business: { series: "F001", nextNumber: 1 } } });
  // The stored company token is sealed, and neither token is in what the page gets.
  const bytes = await stored(companyA);
  expect(bytes?.[0]).toBe(1);
  expect(bytes?.includes(Buffer.from(company.token))).toBe(false);
  for (const shown of [JSON.stringify(loaded), JSON.stringify({ saved: true })]) for (const secret of secrets(company)) expect(shown).not.toContain(secret);
});

test("saving again makes no provider call", async () => {
  expect(await save(companyA, request({ issuer: { ...issuer, legalName: "Kira Perú SAC" } }))).toEqual({ saved: true });
  expect(fake.requests).toEqual([]);
  expect((await read(companyA)).profile?.issuer.legalName).toBe("Kira Perú SAC");
});

test("a changed series is created at the provider and nothing else is", async () => {
  fake.requests.length = 0;
  expect(await save(companyA, request({ series: { consumer: { series: "B002", nextNumber: "1" }, business: { series: "F001", nextNumber: "1" } } }))).toEqual({ saved: true });
  expect(fake.requests.filter((entry) => entry.method !== "GET").map((entry) => `${entry.method} ${entry.path}`)).toEqual(["POST /api/v2/series/1"]);
  expect(fake.requests.find((entry) => entry.path === "/api/v2/series/1")?.body).toEqual({ tipo_documento: "BOLETA DE VENTA ELECTRÓNICA", numero: "B002" });
  expect((await read(companyA)).profile).toMatchObject({ connected: true, series: { consumer: { series: "B002" } } });
});

test("a failure in the middle keeps the profile saved without a connection, and the next save retries only the missing steps", async () => {
  fake.script.onboarding = ({ method, path }) => method === "POST" && path === "/establecimientos" ? { kind: "status", status: 503 } : null;
  expect(await save(companyB, request({ issuer: { ...issuer, taxId: "20100070970" } }))).toEqual({ error: "setup_incomplete" });
  expect(await steps(companyB)).toEqual({ data: true, establishment: false });
  expect(await stored(companyB)).not.toBeNull();
  expect((await read(companyB)).profile).toMatchObject({ connected: false, issuer: { taxId: "20100070970" } });
  fake.script.onboarding = () => null; fake.requests.length = 0;
  expect(await save(companyB, request({ issuer: { ...issuer, taxId: "20100070970" } }))).toEqual({ saved: true });
  expect(fake.requests.filter((entry) => entry.method !== "GET").map((entry) => `${entry.method} ${entry.path}`)).toEqual(["POST /api/v2/establecimientos", "POST /api/v2/series/1", "POST /api/v2/series/1"]);
  expect((await read(companyB)).profile).toMatchObject({ connected: true });
});

test("a RUC that already exists at the provider is a clear error, the profile stays saved and no company is linked", async () => {
  fake.companies.set("20512345678", { ruc: "20512345678", name: "Otra empresa", token: "company-token-other", data: null, establishments: [], series: [] });
  expect(await save(companyD, request({ issuer: { ...issuer, taxId: "20512345678" } }))).toEqual({ error: "company_exists" });
  expect(await stored(companyD)).toBeNull();
  expect((await read(companyD)).profile).toMatchObject({ connected: false, issuer: { taxId: "20512345678" } });
  expect(fake.requests.map((entry) => `${entry.method} ${entry.path}`)).toEqual(["POST /api/v2/empresas"]);
});

test("a refused account token or an unreachable provider is the same retryable error, never the existing-RUC one", async () => {
  fake.script.accountToken = "another-token";
  expect(await save(companyD, request({ issuer: { ...issuer, taxId: "20512345679" } }))).toEqual({ error: "setup_incomplete" });
  fake.script.accountToken = accountToken;
  expect(await save(companyD, request({ issuer: { ...issuer, taxId: "20512345679" } }))).toEqual({ saved: true });
});

test("invalid fields come back marked and nothing is saved", async () => {
  const before = await read(companyA);
  fake.requests.length = 0;
  const answer = await save(companyA, request({ issuer: { ...issuer, taxId: "123" }, series: { consumer: { series: "F001", nextNumber: "0" }, business: { series: "F001", nextNumber: "1" } } }));
  expect(answer).toEqual({ error: "invalid", issues: [{ field: "issuer.taxId", rule: "format" }, { field: "series.consumer.series", rule: "format" }, { field: "series.consumer.nextNumber", rule: "format" }] });
  expect(await read(companyA)).toEqual(before);
  expect(fake.requests).toEqual([]);
});

test("a request that carries a token is refused", async () => {
  expect(await save(companyA, request({ token: { kind: "replace", value: "x" } }))).toEqual({ error: "save_failed" });
});

test("a user of company A never reads company B's profile", async () => {
  expect((await read(companyA)).profile?.issuer.taxId).toBe("20601234567");
  expect((await read(companyB)).profile?.issuer.taxId).toBe("20100070970");
});

test("answers not found for a company outside Peru and calls nothing", async () => {
  fake.requests.length = 0;
  await expect(read(companyCo, "CO")).rejects.toMatchObject({ status: 404 });
  await expect(save(companyCo, request(), "CO")).rejects.toMatchObject({ status: 404 });
  expect(await stored(companyCo)).toBeUndefined();
  expect(fake.requests).toEqual([]);
});
