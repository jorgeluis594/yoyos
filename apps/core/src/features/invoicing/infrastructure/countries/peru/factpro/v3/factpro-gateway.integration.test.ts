import { buildSaleDocumentLines } from "@core/src/features/invoicing/domain/sale-document-lines";
import { peruRules } from "@core/src/features/invoicing/infrastructure/countries/peru/peru-rules";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import { createFactproGateway } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/factpro-gateway";
import { startFakeFactpro, type FakeFactpro } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/fake-factpro-server";
import { money, provider, paidOrder } from "@core/src/features/invoicing/application/sale-document-test-support";
import type { ProviderToken } from "@core/src/features/invoicing/domain/fiscal-profile";
import type { TaxSnapshot, DocumentNumber, Series } from "@core/src/features/invoicing/domain/sale-document";

let fake: FakeFactpro;
const logs: Array<Record<string, unknown>> = [];
const tokenOf = "clear-token-123";
const gateway = (overrides: Partial<{ baseUrl: string; token: boolean }> = {}) => createFactproGateway({
  baseUrl: overrides.baseUrl ?? fake.url, probeTimeoutMs: 500, xmlFetchTimeoutMs: 400,
  openToken: async () => overrides.token === false ? err({ code: "TOKEN_UNREADABLE", message: "x" }) : ok(tokenOf as ProviderToken),
  log: { info: (f) => logs.push(f), warn: (f) => logs.push(f), error: (f) => logs.push(f) },
});
const built = buildSaleDocumentLines(paidOrder(), peruRules);
if (!built.success) throw new Error("fixture");
const document = (number = 124): TaxSnapshot => ({ kind: "consumer", series: "B001" as Series, number: number as DocumentNumber, issuedOn: "2026-12-01",
  issuer: { taxId: "20601234567" as never, legalName: "Kira Store SAC", tradeName: null, address: "Av. Larco 123", establishmentCode: "0000" as never }, buyer: { kind: "anonymous" }, lines: built.data.lines, totals: built.data.totals, currency: "PEN", payment: "cash" });
const signal = (ms = 5000) => AbortSignal.timeout(ms);

beforeAll(async () => { fake = await startFakeFactpro(0, "v3"); });
afterAll(async () => { await fake.close(); });
beforeEach(() => { fake.reset(); fake.script.token = tokenOf; logs.length = 0; });

describe("Factpro gateway against the fake server", () => {
  test("sends the bearer token and the v3 payload to /documentos and reads a success answer", async () => {
    const outcome = await gateway().send("c1", document(), signal());
    expect(outcome).toMatchObject({ outcome: "issued", taxAuthority: { kind: "pending", code: "01" }, provider: { hash: "hash-B001-124", qr: "qr-B001-124" } });
    const request = fake.requests[0]!;
    expect(request).toMatchObject({ method: "POST", path: "/api/v3/documentos", authorization: `Bearer ${tokenOf}` });
    expect(request.body).toMatchObject({ serie: "B001", numero: 124, items: [{ precio: 89, incluye_tax: true }] });
    expect(request.body).not.toHaveProperty("tipo_documento");
    expect(JSON.stringify(logs)).not.toContain(tokenOf);
  });
  test("aborts at the deadline and reports unknown", async () => {
    fake.script.documentos = () => ({ kind: "hang" });
    const started = Date.now();
    expect(await gateway().send("c1", document(), signal(300))).toMatchObject({ outcome: "unknown", stage: "deadline" });
    expect(Date.now() - started).toBeLessThan(2000);
  });
  test("a refused token is told from the status code, and from the empresas probe after exito false", async () => {
    fake.script.token = "another-token";
    expect(await gateway().send("c1", document(), signal())).toEqual({ outcome: "token_refused", probe: "status_code" });
    fake.script.token = tokenOf; fake.script.empresas = "unauthorized";
    fake.script.documentos = () => ({ kind: "failure", mensaje: null });
    expect(await gateway().send("c1", document(), signal())).toEqual({ outcome: "token_refused", probe: "account_check" });
  });
  test("probes /empresas after exito false to tell a refused token apart", async () => {
    fake.script.documentos = () => ({ kind: "failure", mensaje: "El RUC del cliente no existe" });
    expect(await gateway().send("c1", document(), signal())).toMatchObject({ outcome: "rejected", reason: "provider_rejected", providerMessage: "El RUC del cliente no existe" });
    expect(fake.requests.map((request) => `${request.method} ${request.path}`)).toEqual(["POST /api/v3/documentos", "GET /api/v3/empresas"]);
    fake.requests.length = 0; fake.script.empresas = "down";
    expect(await gateway().send("c1", document(), signal())).toMatchObject({ outcome: "rejected", reason: "provider_rejected" });
  });
  test("a server error, a cut connection and an answer with another number are unknown", async () => {
    fake.script.documentos = () => ({ kind: "status", status: 502 });
    expect(await gateway().send("c1", document(), signal())).toMatchObject({ outcome: "unknown", stage: "http_status", providerStatusCode: 502 });
    fake.script.documentos = () => ({ kind: "cut" });
    expect(await gateway().send("c1", document(), signal())).toMatchObject({ outcome: "unknown", stage: "connection_cut" });
    fake.script.documentos = () => ({ kind: "success", numero: "B001-125" });
    expect(await gateway().send("c1", document(), signal())).toMatchObject({ outcome: "unknown", stage: "number_mismatch" });
    expect(logs.some((entry) => entry.event === "tax_submission_number_mismatch")).toBe(true);
  });
  test("a server that is not listening was not reached, and an unreadable token is not reached either", async () => {
    const closed = await startFakeFactpro(0, "v3");
    const deadUrl = closed.url;
    await closed.close();
    expect(await gateway({ baseUrl: deadUrl }).send("c1", document(), signal())).toEqual({ outcome: "not_reached", stage: "connection" });
    expect(await gateway({ token: false }).send("c1", document(), signal())).toEqual({ outcome: "not_reached", stage: "unreadable_token" });
    expect(logs.some((entry) => entry.event === "invoicing_token_unreadable")).toBe(true);
  });
  test("SUNAT 09 on the issue answer is a rejection by SUNAT that keeps the provider record", async () => {
    fake.script.documentos = () => ({ kind: "success", tipoEstado: "09", descripcionEstado: "RECHAZADO" });
    expect(await gateway().send("c1", document(), signal())).toMatchObject({ outcome: "rejected", reason: "tax_authority_rejected", providerMessage: "RECHAZADO", provider: { hash: "hash-B001-124" } });
  });
  test("fetches the PDF from the stored link", async () => {
    await gateway().send("c1", document(), signal());
    const file = await gateway().openFile("c1", `${fake.url.replace("/api/v3", "")}/files/B001-124.pdf`, { firstByteMs: 500, idleMs: 500 });
    expect(file.success).toBe(true);
    if (file.success) expect(await new Response(file.data.body).text()).toContain("%PDF-1.4 fake B001-124");
    expect(fake.requests.at(-1)?.authorization).toBeNull();
  });
  test("a PDF link that sends no byte fails at the first-byte deadline", async () => {
    fake.script.pdf = "hang";
    const started = Date.now();
    expect(await gateway().openFile("c1", `${fake.url.replace("/api/v3", "")}/files/B001-124.pdf`, { firstByteMs: 300, idleMs: 300 })).toMatchObject({ success: false, error: { code: "FILE_UNAVAILABLE", stage: "first_byte_timeout" } });
    expect(Date.now() - started).toBeLessThan(2000);
  });
  test("a PDF that stops after its first bytes errors the stream at the idle deadline", async () => {
    fake.script.pdf = "hang_after_first_byte";
    const file = await gateway().openFile("c1", `${fake.url.replace("/api/v3", "")}/files/B001-124.pdf`, { firstByteMs: 500, idleMs: 200 });
    expect(file.success).toBe(true);
    if (file.success) await expect(new Response(file.data.body).text()).rejects.toBeDefined();
  });
  test("fetches the XML from the stored link and reports a timeout as XML_FETCH_FAILED", async () => {
    await gateway().send("c1", document(), signal());
    const link = `${fake.url.replace("/api/v3", "")}/files/B001-124.xml`;
    const xml = await gateway().fetchXml("c1", link, signal());
    expect(xml.success && new TextDecoder().decode(xml.data)).toContain("<cbc:ID>B001-124</cbc:ID>");
    fake.script.xml = "hang";
    expect(await gateway().fetchXml("c1", link, signal())).toMatchObject({ success: false, error: { code: "XML_FETCH_FAILED" } });
    fake.script.xml = "missing";
    expect(await gateway().fetchXml("c1", link, signal())).toMatchObject({ success: false, error: { code: "XML_FETCH_FAILED", providerStatusCode: 404 } });
  });
});
void money; void provider;
