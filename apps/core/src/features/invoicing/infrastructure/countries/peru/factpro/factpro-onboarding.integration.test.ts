import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { ProviderToken, SealedToken, ValidFiscalProfile } from "@core/src/features/invoicing/domain/fiscal-profile";
import { createFactproOnboarding } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/factpro-onboarding";
import { startFakeFactpro, type FakeFactpro } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/fake-factpro-server";

let fake: FakeFactpro;
const logs: Array<Record<string, unknown>> = [];
const accountToken = "account-secret-token-111";
const issuer = { taxId: "20601234567", legalName: "Kira Store SAC", tradeName: "Kira", address: "Av. Larco 123", districtCode: "150122", establishmentCode: "0000" } as unknown as ValidFiscalProfile["issuer"];
/** A reversible stand-in for the seal: the adapter only has to seal what the provider answers and open it again for each later step. */
const sealed = (token: string) => new TextEncoder().encode(`sealed:${token}`) as SealedToken;
const adapter = (overrides: Partial<{ accountToken: string | null; baseUrl: string; timeoutMs: number }> = {}) => createFactproOnboarding({
  baseUrl: overrides.baseUrl ?? fake.url, accountToken: "accountToken" in overrides ? overrides.accountToken ?? null : accountToken, timeoutMs: overrides.timeoutMs ?? 1000,
  seal: (token) => ok(sealed(token)),
  open: (value) => { const text = new TextDecoder().decode(value); return text.startsWith("sealed:") ? ok(text.slice(7) as ProviderToken) : err({ code: "TOKEN_UNREADABLE", message: "x" }); },
  log: { info: (f) => logs.push(f), warn: (f) => logs.push(f), error: (f) => logs.push(f) },
});
const series = (receiptKind: "consumer" | "business" = "consumer") => ({ receiptKind, series: (receiptKind === "consumer" ? "B001" : "F001") as never, nextNumber: 124 as never });

beforeAll(async () => { fake = await startFakeFactpro(0, "v2"); });
afterAll(async () => { await fake.close(); });
beforeEach(() => { fake.reset(); fake.script.accountToken = accountToken; logs.length = 0; });

describe("Factpro onboarding against the fake server", () => {
  test("creates the company with the account token and answers its token sealed", async () => {
    const created = await adapter().createCompany(issuer);
    expect(created).toEqual({ success: true, data: sealed("company-token-20601234567") });
    expect(fake.requests[0]).toMatchObject({ method: "POST", path: "/api/v2/empresas", authorization: `Bearer ${accountToken}`, body: { ruc: "20601234567", nombre_empresa: "Kira Store SAC", tipo_api: "1" } });
  });

  test("a RUC the provider already has is already_registered; a refused account token, a server error and a missing account token are unavailable", async () => {
    await adapter().createCompany(issuer);
    expect(await adapter().createCompany(issuer)).toMatchObject({ success: false, error: { code: "ONBOARDING_FAILED", reason: "already_registered" } });
    fake.script.accountToken = "other";
    expect(await adapter().createCompany(issuer)).toMatchObject({ success: false, error: { reason: "unavailable" } });
    fake.script.accountToken = accountToken;
    fake.script.onboarding = () => ({ kind: "status", status: 503 });
    expect(await adapter().createCompany({ ...issuer, taxId: "20100070970" as never })).toMatchObject({ success: false, error: { reason: "unavailable" } });
    fake.script.onboarding = () => ({ kind: "hang" });
    expect(await adapter({ timeoutMs: 100 }).createCompany({ ...issuer, taxId: "20100070971" as never })).toMatchObject({ success: false, error: { reason: "unavailable" } });
    fake.requests.length = 0;
    expect(await adapter({ accountToken: null }).createCompany(issuer)).toMatchObject({ success: false, error: { reason: "unavailable" } });
    expect(fake.requests).toEqual([]);
  });

  test("updates the data with the company token and leaves the environment on Demo with no tax authority credentials", async () => {
    const token = (await adapter().createCompany(issuer));
    if (!token.success) throw new Error("fixture");
    expect(await adapter().updateCompany(token.data, issuer)).toEqual({ success: true, data: null });
    const request = fake.requests.at(-1)!;
    expect(request).toMatchObject({ method: "PUT", path: "/api/v2/empresas", authorization: "Bearer company-token-20601234567" });
    expect(request.body).toEqual({ razon_social: "Kira Store SAC", nombre_comercial: "Kira", entorno_sunat: "Demo", soap_usuario: "", soap_clave: "", cdr: "true" });
  });

  test("the establishment takes the place names from the district code, and the series find its establishment by code", async () => {
    const token = await adapter().createCompany(issuer);
    if (!token.success) throw new Error("fixture");
    expect(await adapter().createSeries(token.data, issuer, series())).toMatchObject({ success: false, error: { reason: "unavailable" } });
    expect(await adapter().createEstablishment(token.data, issuer)).toEqual({ success: true, data: null });
    expect(fake.companies.get("20601234567")?.establishments[0]?.body).toEqual({ codigo: "0000", nombre_establecimiento: "Kira", telefono: "", correo_electronico: "",
      departamento: "LIMA", provincia: "LIMA METROPOLITANA", distrito: "MIRAFLORES", direccion: "Av. Larco 123" });
    expect(await adapter().createSeries(token.data, issuer, series())).toEqual({ success: true, data: null });
    expect(await adapter().createSeries(token.data, issuer, series("business"))).toEqual({ success: true, data: null });
    expect(fake.companies.get("20601234567")?.series.map((entry) => entry.body)).toEqual([{ tipo_documento: "BOLETA ELECTRÓNICA", numero: "124" }, { tipo_documento: "FACTURA ELECTRÓNICA", numero: "124" }]);
  });

  test("a series or establishment the provider says already exists counts as done", async () => {
    const token = await adapter().createCompany(issuer);
    if (!token.success) throw new Error("fixture");
    await adapter().createEstablishment(token.data, issuer);
    fake.script.onboarding = ({ method, path }) => method === "POST" && path.startsWith("/series/") ? { kind: "failure", mensaje: "La serie ya existe" } : method === "POST" && path === "/establecimientos" ? { kind: "failure", mensaje: "El establecimiento ya existe" } : null;
    expect(await adapter().createSeries(token.data, issuer, series())).toEqual({ success: true, data: null });
    expect(await adapter().createEstablishment(token.data, issuer)).toEqual({ success: true, data: null });
    fake.script.onboarding = () => ({ kind: "failure", mensaje: "Datos inválidos" });
    expect(await adapter().updateCompany(token.data, issuer)).toMatchObject({ success: false, error: { reason: "unavailable" } });
  });

  test("an unreadable stored token fails the step without calling the provider", async () => {
    fake.requests.length = 0;
    expect(await adapter().updateCompany(new Uint8Array([1, 2, 3]) as SealedToken, issuer)).toMatchObject({ success: false, error: { reason: "unavailable" } });
    expect(fake.requests).toEqual([]);
  });

  test("neither token nor any body reaches a log line", async () => {
    const token = await adapter().createCompany(issuer);
    if (!token.success) throw new Error("fixture");
    await adapter().createCompany(issuer);
    fake.script.onboarding = () => ({ kind: "status", status: 500 });
    await adapter().updateCompany(token.data, issuer);
    await adapter({ accountToken: "wrong" }).createCompany({ ...issuer, taxId: "20100070970" as never });
    const text = JSON.stringify(logs);
    expect(logs.length).toBeGreaterThan(0);
    for (const secret of [accountToken, "wrong", "company-token-20601234567", "Kira Store SAC", "Av. Larco 123"]) expect(text).not.toContain(secret);
  });
});
