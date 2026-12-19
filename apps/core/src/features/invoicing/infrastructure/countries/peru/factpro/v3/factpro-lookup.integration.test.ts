import { buildSaleDocumentLines } from "@core/src/features/invoicing/domain/sale-document-lines";
import { peruRules } from "@core/src/features/invoicing/infrastructure/countries/peru/peru-rules";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import { createFactproGateway } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/factpro-gateway";
import { createFactproLookup } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/factpro-lookup";
import { startFakeFactpro, type FakeFactpro } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/fake-factpro-server";
import { paidOrder } from "@core/src/features/invoicing/application/sale-document-test-support";
import type { ProviderToken } from "@core/src/features/invoicing/domain/fiscal-profile";
import type { TaxSnapshot, DocumentNumber, Series } from "@core/src/features/invoicing/domain/sale-document";

let fake: FakeFactpro;
const logs: Array<Record<string, unknown>> = [];
const token = "clear-token-123";
const log = { info: (f: Record<string, unknown>) => logs.push(f), warn: (f: Record<string, unknown>) => logs.push(f), error: (f: Record<string, unknown>) => logs.push(f) };
const lookup = (unreadable = false) => createFactproLookup({ baseUrl: fake.url, log, openToken: async () => unreadable ? err({ code: "TOKEN_UNREADABLE", message: "x" }) : ok(token as ProviderToken) });
const gateway = () => createFactproGateway({ baseUrl: fake.url, probeTimeoutMs: 500, xmlFetchTimeoutMs: 400, log, openToken: async () => ok(token as ProviderToken) });
const built = buildSaleDocumentLines(paidOrder(), peruRules);
if (!built.success) throw new Error("fixture");
const document = (number: number): TaxSnapshot => ({ kind: "consumer", series: "B001" as Series, number: number as DocumentNumber, issuedOn: "2026-12-01",
  issuer: { taxId: "20601234567" as never, legalName: "Kira Store SAC", tradeName: null, address: "Av. Larco 123", establishmentCode: "0000" as never }, buyer: { kind: "anonymous" }, lines: built.data.lines, totals: built.data.totals, currency: "PEN", payment: "cash" });
const key = (number: number) => ({ series: "B001" as Series, number: number as DocumentNumber });

beforeAll(async () => { fake = await startFakeFactpro(0, "v3"); });
afterAll(async () => { await fake.close(); });
beforeEach(() => { fake.reset(); fake.script.token = token; logs.length = 0; });

describe("Factpro lookup against the fake server", () => {
  test("looks a document up through /consulta by series and number", async () => {
    await gateway().send("c1", document(125), AbortSignal.timeout(2000));
    const found = await lookup()("c1", key(125), AbortSignal.timeout(2000));
    expect(found).toMatchObject({ outcome: "found", taxAuthority: { kind: "answer", answer: { kind: "pending", code: "01" } }, provider: { hash: "hash-B001-125" } });
    expect(fake.requests.at(-1)).toMatchObject({ method: "POST", path: "/api/v3/consulta", authorization: `Bearer ${token}`, body: { serie: "B001", numero: 125 } });
  });
  test("a document Factpro does not know is not found", async () => {
    expect(await lookup()("c1", key(999), AbortSignal.timeout(2000))).toEqual({ outcome: "not_found" });
  });
  test("an answer carrying another number is unknown with number_mismatch and is logged without the body", async () => {
    await gateway().send("c1", document(125), AbortSignal.timeout(2000));
    fake.script.consulta = () => ({ kind: "success", numero: "B001-126" });
    expect(await lookup()("c1", key(125), AbortSignal.timeout(2000))).toMatchObject({ outcome: "unknown", stage: "number_mismatch" });
    expect(logs).toContainEqual(expect.objectContaining({ event: "tax_submission_number_mismatch" }));
    expect(JSON.stringify(logs)).not.toContain(token);
  });
  test("a server error, a hang and an unreadable token are unknown, never not found", async () => {
    fake.script.consulta = () => ({ kind: "status", status: 502 });
    expect(await lookup()("c1", key(125), AbortSignal.timeout(2000))).toMatchObject({ outcome: "unknown", providerStatusCode: 502 });
    fake.script.consulta = () => ({ kind: "hang" });
    expect(await lookup()("c1", key(125), AbortSignal.timeout(150))).toMatchObject({ outcome: "unknown", stage: "deadline" });
    expect(await lookup(true)("c1", key(125), AbortSignal.timeout(2000))).toMatchObject({ outcome: "unknown", stage: "token_unreadable" });
  });
});
