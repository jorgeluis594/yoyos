import { describe, expect, test } from "vitest";
import { classifyV2Lookup, classifyV2Send, isExpectedV2Document, lookupStateOf, parseV2Answer, providerRecordOf, resolveLink, taxAuthorityStateOfResponse } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v2/factpro-v2-response";
import type { FactproTransport } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/factpro-response";
import type { DocumentNumber, Series } from "@core/src/features/invoicing/domain/sale-document";

const sent = { series: "B001" as Series, number: 124 as DocumentNumber };
const http = (status: number, body: unknown): FactproTransport => ({ kind: "http", status, body: typeof body === "string" ? body : JSON.stringify(body) });
const success = (number: string, extra: Record<string, unknown> = {}) => ({
  success: true, data: { number, filename: "20601234567-03-B001-124", external_id: "e1", number_to_letter: "NOVENTA Y NUEVE CON 70/100 SOLES", hash: "abc=", qr: "qr" },
  links: { xml: "https://f.test/xml/e1", pdf: "https://f.test/pdf/e1", cdr: "" }, response: [], ...extra });
const looked = (number: string, state: string, extra: Record<string, unknown> = {}) => ({
  success: true, message: null, data: { number, state_type_id: state, state_description: "Aceptado", hash: "abc=", qr: "qr" },
  links: { pdf: "pdf/6752?type=a4", xml: "xml/47e2", cdr: "" }, sunat_information: { description: "", notes: null }, ...extra });

describe("send classification", () => {
  test("reads the archived answer into the issued provider record: the empty cdr link is none", () => {
    const classified = classifyV2Send(http(200, success("B001-124")), sent);
    expect(classified.outcome).toBe("issued");
    if (classified.outcome === "issued") expect(providerRecordOf(classified.answer, "https://f.test", "B001-124")).toEqual({
      filename: "20601234567-03-B001-124", hash: "abc=", qr: "qr", amountInWords: "NOVENTA Y NUEVE CON 70/100 SOLES", files: { pdf: "https://f.test/pdf/e1", xml: "https://f.test/xml/e1", cdr: null } });
  });
  test("checks the identity of data.number: another series or number is unknown with number_mismatch", () => {
    for (const number of ["B001-125", "F001-124", "124", ""]) expect(classifyV2Send(http(200, success(number)), sent)).toEqual({ outcome: "unknown", stage: "number_mismatch" });
    expect(isExpectedV2Document(" b001-00000124 ", "B001" as Series, 124 as DocumentNumber)).toBe(true);
  });
  test("a success: false answer is the provider's rejection, with the message verbatim or null", () => {
    expect(classifyV2Send(http(400, { success: false, message: "El RUC del cliente no existe" }), sent)).toEqual({ outcome: "rejected", reason: "provider_rejected", providerMessage: "El RUC del cliente no existe" });
    expect(classifyV2Send(http(200, { success: false }), sent)).toEqual({ outcome: "rejected", reason: "provider_rejected", providerMessage: null });
  });
  test("a duplicated number has its own reason", () => {
    expect(classifyV2Send(http(200, { success: false, message: "El documento B001-124 ya existe" }), sent)).toMatchObject({ outcome: "rejected", reason: "duplicate_number" });
  });
  test("only a 401 or 403 is a refused token, and no probe is asked for", () => {
    expect(classifyV2Send(http(401, { success: false, message: "Unauthenticated." }), sent)).toEqual({ outcome: "token_refused" });
    expect(classifyV2Send(http(403, "no"), sent)).toEqual({ outcome: "token_refused" });
  });
  test("a server error, a body that is not v2 and a transport failure are unknown; a refused connection was not reached", () => {
    expect(classifyV2Send(http(502, "<html>"), sent)).toEqual({ outcome: "unknown", stage: "http_status" });
    expect(classifyV2Send(http(200, "<html>"), sent)).toEqual({ outcome: "unknown", stage: "unreadable_body" });
    expect(classifyV2Send(http(200, { exito: true }), sent)).toEqual({ outcome: "unknown", stage: "unreadable_body" });
    expect(classifyV2Send({ kind: "timeout" }, sent)).toEqual({ outcome: "unknown", stage: "deadline" });
    expect(classifyV2Send({ kind: "network_error", code: "ECONNRESET", beforeWrite: false }, sent)).toEqual({ outcome: "unknown", stage: "connection_cut" });
    expect(classifyV2Send({ kind: "network_error", code: "ECONNREFUSED", beforeWrite: true }, sent)).toEqual({ outcome: "not_reached" });
  });
});

describe("the SUNAT answer of /documentos", () => {
  test("no response (absent, null or []) is registrado", () => {
    for (const response of [undefined, null, []]) expect(taxAuthorityStateOfResponse(response)).toEqual({ kind: "answer", answer: { kind: "pending", code: "01", description: "REGISTRADO" } });
  });
  test("code 0 and 4000 or above are accepted, 2000 to 3999 a rejection, anything else unknown", () => {
    expect(taxAuthorityStateOfResponse({ code: "0", description: "ha sido aceptada" })).toEqual({ kind: "answer", answer: { kind: "accepted", code: "05", description: "ha sido aceptada" } });
    expect(taxAuthorityStateOfResponse({ code: "4002", description: "observada" })).toMatchObject({ kind: "answer", answer: { kind: "accepted" } });
    expect(taxAuthorityStateOfResponse({ code: 2335, description: "rechazada" })).toEqual({ kind: "rejected", description: "rechazada" });
    expect(taxAuthorityStateOfResponse({ code: "x", description: "d" })).toEqual({ kind: "answer", answer: { kind: "pending", code: "19", description: "d" } });
    expect(taxAuthorityStateOfResponse({ code: "", description: "" })).toMatchObject({ kind: "answer", answer: { kind: "pending", code: "19" } });
    expect(taxAuthorityStateOfResponse({ code: "  ", description: "" })).toMatchObject({ kind: "answer", answer: { kind: "pending" } });
    expect(taxAuthorityStateOfResponse({ code: "150", description: "" })).toEqual({ kind: "unknown", code: "150", fallback: { kind: "pending", code: "19", description: "" } });
  });
  test("parses the object and the empty-array forms of response", () => {
    const parsed = parseV2Answer(JSON.stringify(success("B001-124", { response: { code: "0", description: "ok", notes: [] } })));
    expect(parsed.kind === "success" && parsed.answer.response).toEqual({ code: "0", description: "ok" });
  });
});

describe("lookup classification", () => {
  test("reads the archived /consulta answer: state_type_id as the Factpro state, links resolved against the origin", () => {
    const classified = classifyV2Lookup(http(200, looked("B001-124", "05")), sent);
    expect(classified.outcome).toBe("found");
    if (classified.outcome !== "found") return;
    expect(lookupStateOf(classified.answer)).toEqual({ kind: "answer", answer: { kind: "accepted", code: "05", description: "Aceptado" } });
    expect(providerRecordOf(classified.answer, "https://dev.factpro.la", "B001-124")).toEqual({ filename: "B001-124", hash: "abc=", qr: "qr", amountInWords: null,
      files: { pdf: "https://dev.factpro.la/pdf/6752?type=a4", xml: "https://dev.factpro.la/xml/47e2", cdr: null } });
  });
  test("another number is unknown with number_mismatch", () => {
    expect(classifyV2Lookup(http(200, looked("B001-125", "05")), sent)).toEqual({ outcome: "unknown", stage: "number_mismatch" });
  });
  test("only a message about the document is not found; a bare 404, 401, 403, 5xx or other failure is unknown", () => {
    expect(classifyV2Lookup(http(200, { success: false, message: "No se encontró el documento B001-124" }), sent)).toEqual({ outcome: "not_found" });
    for (const message of ["El RUC del cliente no existe", "Token not found", null]) expect(classifyV2Lookup(http(200, { success: false, message }), sent)).toEqual({ outcome: "unknown", stage: "unreadable_body" });
    for (const status of [404, 401, 403, 500, 429]) expect(classifyV2Lookup(http(status, { success: false, message: "No se encontró el documento" }), sent)).toEqual({ outcome: "unknown", stage: "http_status" });
  });
});

describe("links", () => {
  test("resolves relative paths against the origin, keeps absolute ones and drops empty or broken ones", () => {
    expect(resolveLink("pdf/1?type=a4", "https://dev.factpro.la")).toBe("https://dev.factpro.la/pdf/1?type=a4");
    expect(resolveLink("https://factpro.pe/downloads/document/xml/1", "https://dev.factpro.la")).toBe("https://factpro.pe/downloads/document/xml/1");
    expect(resolveLink("", "https://dev.factpro.la")).toBeNull();
    expect(resolveLink(null, "https://dev.factpro.la")).toBeNull();
  });
});
