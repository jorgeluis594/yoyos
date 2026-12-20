import { buildSaleDocumentLines } from "@core/src/features/invoicing/domain/sale-document-lines";
import { peruRules } from "@core/src/features/invoicing/infrastructure/countries/peru/peru-rules";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import { createFactproV2Provider } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v2/factpro-v2-provider";
import { startFakeFactpro, type FakeFactpro } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/fake-factpro-server";
import { paidOrder } from "@core/src/features/invoicing/application/sale-document-test-support";
import type { ProviderToken } from "@core/src/features/invoicing/domain/fiscal-profile";
import type { TaxSnapshot, DocumentNumber, Series } from "@core/src/features/invoicing/domain/sale-document";

let fake: FakeFactpro;
const logs: Array<Record<string, unknown>> = [];
const tokenOf = "clear-token-123";
const provider = (overrides: Partial<{ baseUrl: string; token: boolean }> = {}) => createFactproV2Provider({
  baseUrl: overrides.baseUrl ?? fake.url, probeTimeoutMs: 500, xmlFetchTimeoutMs: 400,
  openToken: async () => overrides.token === false ? err({ code: "TOKEN_UNREADABLE", message: "x" }) : ok(tokenOf as ProviderToken),
  log: { info: (f) => logs.push(f), warn: (f) => logs.push(f), error: (f) => logs.push(f) },
});
const built = buildSaleDocumentLines(paidOrder(), peruRules);
if (!built.success) throw new Error("fixture");
const document = (number = 124): TaxSnapshot => ({ kind: "consumer", series: "B001" as Series, number: number as DocumentNumber, issuedOn: "2026-12-01",
  issuer: { taxId: "20601234567" as never, legalName: "Kira Store SAC", tradeName: null, address: "Av. Larco 123", establishmentCode: "0000" as never }, buyer: { kind: "anonymous" }, lines: built.data.lines, totals: built.data.totals, currency: "PEN", payment: "cash" });
const key = (number: number) => ({ series: "B001" as Series, number: number as DocumentNumber });
const signal = (ms = 5000) => AbortSignal.timeout(ms);

beforeAll(async () => { fake = await startFakeFactpro(0, "v2"); });
afterAll(async () => { await fake.close(); });
beforeEach(() => { fake.reset(); fake.script.token = tokenOf; logs.length = 0; });

describe("Factpro v2 provider against the fake server", () => {
  test("posts the v2 payload with the bearer token to /api/v2/documentos and reads a registrado answer", async () => {
    const outcome = await provider().send("c1", document(), signal());
    expect(outcome).toMatchObject({ outcome: "issued", taxAuthority: { kind: "pending", code: "01" }, provider: { hash: "hash-B001-124", qr: "qr-B001-124", filename: "20601234567-03-B001-124" } });
    const request = fake.requests[0]!;
    expect(request).toMatchObject({ method: "POST", path: "/api/v2/documentos", authorization: `Bearer ${tokenOf}` });
    expect(request.body).toMatchObject({ tipo_documento: "03", serie: "B001", numero: "124", tipo_operacion: "0101", totales: { total_gravadas: 75.42, total_tax: 13.58, total_venta: 89 },
      items: [{ tipo_tax: "10", total_base_tax: 75.42, total_tax: 13.58, precio_unitario: 89 }] });
    expect(JSON.stringify(logs)).not.toContain(tokenOf);
  });
  test("SUNAT's answer on the issue: accepted with code 0, a rejection with a 2000 code that keeps the record", async () => {
    fake.script.documentos = () => ({ kind: "success", tipoEstado: "05" });
    expect(await provider().send("c1", document(), signal())).toMatchObject({ outcome: "issued", taxAuthority: { kind: "accepted", code: "05" } });
    fake.script.documentos = () => ({ kind: "success", tipoEstado: "09" });
    expect(await provider().send("c1", document(125), signal())).toMatchObject({ outcome: "rejected", reason: "tax_authority_rejected", providerMessage: "Rechazado", provider: { hash: "hash-B001-125" } });
  });
  test("a SUNAT code it does not know leaves the submission pending and logs the code, never the body", async () => {
    fake.script.documentos = () => ({ kind: "success", tipoEstado: "150" });
    expect(await provider().send("c1", document(), signal())).toMatchObject({ outcome: "issued", taxAuthority: { kind: "pending", code: "19" } });
    expect(logs).toContainEqual(expect.objectContaining({ event: "tax_submission_tax_authority_unknown_state", taxAuthorityCode: "150" }));
  });
  test("aborts at the deadline and reports unknown", async () => {
    fake.script.documentos = () => ({ kind: "hang" });
    const started = Date.now();
    expect(await provider().send("c1", document(), signal(300))).toMatchObject({ outcome: "unknown", stage: "deadline" });
    expect(Date.now() - started).toBeLessThan(2000);
  });
  test("a refused token is a 401 on /documentos and no /empresas probe is ever made", async () => {
    fake.script.token = "another-token";
    expect(await provider().send("c1", document(), signal())).toEqual({ outcome: "token_refused", probe: "status_code" });
    fake.script.token = tokenOf;
    fake.script.documentos = () => ({ kind: "failure", mensaje: "El RUC del cliente no existe" });
    expect(await provider().send("c1", document(), signal())).toMatchObject({ outcome: "rejected", reason: "provider_rejected", providerMessage: "El RUC del cliente no existe" });
    expect(fake.requests.every((request) => request.path === "/api/v2/documentos")).toBe(true);
  });
  test("a duplicated number, a server error, a cut connection and another number are told apart", async () => {
    fake.script.documentos = () => ({ kind: "failure", mensaje: "El documento ya existe" });
    expect(await provider().send("c1", document(), signal())).toMatchObject({ outcome: "rejected", reason: "duplicate_number" });
    fake.script.documentos = () => ({ kind: "status", status: 502 });
    expect(await provider().send("c1", document(), signal())).toMatchObject({ outcome: "unknown", stage: "http_status", providerStatusCode: 502 });
    fake.script.documentos = () => ({ kind: "cut" });
    expect(await provider().send("c1", document(), signal())).toMatchObject({ outcome: "unknown", stage: "connection_cut" });
    fake.script.documentos = () => ({ kind: "success", numero: "B001-125" });
    expect(await provider().send("c1", document(), signal())).toMatchObject({ outcome: "unknown", stage: "number_mismatch" });
    expect(logs.some((entry) => entry.event === "tax_submission_number_mismatch")).toBe(true);
  });
  test("a server that is not listening was not reached, and an unreadable token is not reached either", async () => {
    const closed = await startFakeFactpro(0, "v2");
    const deadUrl = closed.url;
    await closed.close();
    expect(await provider({ baseUrl: deadUrl }).send("c1", document(), signal())).toEqual({ outcome: "not_reached", stage: "connection" });
    expect(await provider({ token: false }).send("c1", document(), signal())).toEqual({ outcome: "not_reached", stage: "unreadable_token" });
    expect(logs.some((entry) => entry.event === "invoicing_token_unreadable")).toBe(true);
  });
  test("looks a document up through POST /api/v2/consulta with its type, series and number", async () => {
    await provider().send("c1", document(125), signal());
    const found = await provider().lookup("c1", key(125), signal());
    expect(found).toMatchObject({ outcome: "found", taxAuthority: { kind: "answer", answer: { kind: "pending", code: "01" } }, provider: { hash: "hash-B001-125" } });
    expect(fake.requests.at(-1)).toMatchObject({ method: "POST", path: "/api/v2/consulta", authorization: `Bearer ${tokenOf}`, body: { tipo_documento: "03", serie: "B001", numero: 125 } });
    expect(await provider().lookup("c1", { series: "F001" as Series, number: 7 as DocumentNumber }, signal())).toEqual({ outcome: "not_found" });
    expect(fake.requests.at(-1)).toMatchObject({ body: { tipo_documento: "01", serie: "F001", numero: 7 } });
  });
  test("a lookup that answers a server error, a hang, a 404 or another number is unknown, never not found", async () => {
    await provider().send("c1", document(125), signal());
    fake.script.consulta = () => ({ kind: "status", status: 502 });
    expect(await provider().lookup("c1", key(125), signal())).toMatchObject({ outcome: "unknown", providerStatusCode: 502 });
    fake.script.consulta = () => ({ kind: "status", status: 404 });
    expect(await provider().lookup("c1", key(125), signal())).toMatchObject({ outcome: "unknown", stage: "http_status", providerStatusCode: 404 });
    fake.script.consulta = () => ({ kind: "hang" });
    expect(await provider().lookup("c1", key(125), signal(150))).toMatchObject({ outcome: "unknown", stage: "deadline" });
    fake.script.consulta = () => ({ kind: "success", numero: "B001-126" });
    expect(await provider().lookup("c1", key(125), signal())).toMatchObject({ outcome: "unknown", stage: "number_mismatch" });
    expect(await provider({ token: false }).lookup("c1", key(125), signal())).toMatchObject({ outcome: "unknown", stage: "token_unreadable" });
    expect(JSON.stringify(logs)).not.toContain(tokenOf);
  });
  test("fetches the XML and the PDF from the links of the answer", async () => {
    const sent = await provider().send("c1", document(), signal());
    if (sent.outcome !== "issued") throw new Error("fixture");
    const xml = await provider().fetchXml("c1", sent.provider.files.xml!, signal());
    expect(xml.success && new TextDecoder().decode(xml.data)).toContain("<cbc:ID>B001-124</cbc:ID>");
    const file = await provider().openFile("c1", sent.provider.files.pdf!, { firstByteMs: 500, idleMs: 500 });
    expect(file.success).toBe(true);
    if (file.success) expect(await new Response(file.data.body).text()).toContain("%PDF-1.4 fake B001-124");
    fake.script.xml = "missing";
    expect(await provider().fetchXml("c1", sent.provider.files.xml!, signal())).toMatchObject({ success: false, error: { code: "XML_FETCH_FAILED", providerStatusCode: 404 } });
  });
});
