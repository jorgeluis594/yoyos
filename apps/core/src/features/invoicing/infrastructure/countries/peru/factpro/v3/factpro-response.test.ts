import { describe, expect, test } from "vitest";
import { classifyLookup, classifySend, parseFactproAnswer, sendNeedsProbe, type FactproTransport } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/factpro-response";
import type { DocumentNumber, Series } from "@core/src/features/invoicing/domain/sale-document";

const sent = { series: "B001" as Series, number: 124 as DocumentNumber };
const success = (numero: string, extra: Record<string, unknown> = {}) => JSON.stringify({
  exito: true, mensaje: "OK", data: { numero, archivo: "20601234567-03-B001-124", letras: "OCHENTA Y NUEVE CON 00/100 SOLES", hash: "abc=", qr: "qr", tipo_estado: "01", descripcion_estado: "REGISTRADO", ...extra },
  archivos: { pdf: "https://f/p.pdf", xml: "https://f/x.xml", cdr: null }, eventos: [{ anything: 1 }] });
const http = (status: number, body: string): FactproTransport => ({ kind: "http", status, body });

describe("factpro-response", () => {
  test("reads exito, data and archivos of a v3 success into the provider record", () => {
    expect(classifySend(http(200, success("B001-124")), sent, null)).toEqual({
      outcome: "issued", tipoEstado: "01", description: "REGISTRADO",
      provider: { filename: "20601234567-03-B001-124", hash: "abc=", qr: "qr", amountInWords: "OCHENTA Y NUEVE CON 00/100 SOLES", files: { pdf: "https://f/p.pdf", xml: "https://f/x.xml", cdr: null } } });
  });
  test("accepts a success whose data.numero is B001-124 for series B001 and number 124", () => {
    expect(classifySend(http(200, success(" b001-124 ")), sent, null).outcome).toBe("issued");
  });
  test("classifies a success whose data.numero is B001-125 for a sent B001-124 as unknown with stage number_mismatch", () => {
    for (const numero of ["B001-125", "124", "F001-124"]) expect(classifySend(http(200, success(numero)), sent, null)).toEqual({ outcome: "unknown", stage: "number_mismatch" });
  });
  test("reads a rejection whose mensaje is null", () => {
    expect(parseFactproAnswer(JSON.stringify({ exito: false, mensaje: null }))).toEqual({ kind: "failure", message: null });
    expect(classifySend(http(422, JSON.stringify({ exito: false, mensaje: null })), sent, "authenticated")).toEqual({ outcome: "rejected", reason: "provider_rejected", providerMessage: null });
  });
  test("a duplicated number has its own reason and keeps the verbatim message", () => {
    expect(classifySend(http(200, JSON.stringify({ exito: false, mensaje: "El documento B001-124 ya existe (duplicado)" })), sent, "authenticated"))
      .toEqual({ outcome: "rejected", reason: "duplicate_number", providerMessage: "El documento B001-124 ya existe (duplicado)" });
  });
  test("classifies 401 and 403 as a refused token", () => {
    expect(classifySend(http(401, "{}"), sent, null)).toEqual({ outcome: "token_refused" });
    expect(classifySend(http(403, "no"), sent, null)).toEqual({ outcome: "token_refused" });
  });
  test("a not-found message about something other than the document is not a missing document", () => {
    for (const mensaje of ["El RUC del cliente no existe", "Token not found", "Serie no existe"]) {
      expect(classifyLookup(http(200, JSON.stringify({ exito: false, mensaje })), sent)).toEqual({ outcome: "unknown", stage: "unreadable_body" });
    }
    expect(classifyLookup(http(200, JSON.stringify({ exito: false, mensaje: "No se encontró el documento B001-124" })), sent)).toEqual({ outcome: "not_found" });
  });
  test("classifies exito false as a refused token when the empresas probe fails authentication", () => {
    const failure = http(200, JSON.stringify({ exito: false, mensaje: "Token inválido" }));
    expect(sendNeedsProbe(failure)).toBe(true);
    expect(classifySend(failure, sent, "auth_failed")).toEqual({ outcome: "token_refused" });
  });
  test("classifies exito false as a rejection when the empresas probe succeeds or is unreachable", () => {
    const failure = http(200, JSON.stringify({ exito: false, mensaje: "RUC inválido" }));
    for (const probe of ["authenticated", "unreachable"] as const) {
      expect(classifySend(failure, sent, probe)).toEqual({ outcome: "rejected", reason: "provider_rejected", providerMessage: "RUC inválido" });
    }
  });
  test("only an exito false answer needs the probe", () => {
    expect(sendNeedsProbe(http(200, success("B001-124")))).toBe(false);
    expect(sendNeedsProbe(http(502, "bad gateway"))).toBe(false);
    expect(sendNeedsProbe(http(401, "{}"))).toBe(false);
    expect(sendNeedsProbe({ kind: "timeout" })).toBe(false);
  });
  test("classifies a 5xx, a 429 and a non-JSON body as unknown", () => {
    expect(classifySend(http(502, "<html>"), sent, null)).toEqual({ outcome: "unknown", stage: "http_status" });
    expect(classifySend(http(429, "{}"), sent, null)).toEqual({ outcome: "unknown", stage: "http_status" });
    expect(classifySend(http(200, "<html>ok</html>"), sent, null)).toEqual({ outcome: "unknown", stage: "unreadable_body" });
    expect(classifySend(http(200, JSON.stringify({ exito: true, data: {} })), sent, null)).toEqual({ outcome: "unknown", stage: "unreadable_body" });
    expect(classifySend(http(200, success("B001-124", { extra: 1 })), sent, null)).toEqual({ outcome: "unknown", stage: "unreadable_body" });
  });
  test("a deadline or a connection cut after writing is unknown", () => {
    expect(classifySend({ kind: "timeout" }, sent, null)).toEqual({ outcome: "unknown", stage: "deadline" });
    expect(classifySend({ kind: "network_error", code: "ECONNRESET", beforeWrite: false }, sent, null)).toEqual({ outcome: "unknown", stage: "connection_cut" });
  });
  test("classifies a connection refused before writing as not reached", () => {
    expect(classifySend({ kind: "network_error", code: "ECONNREFUSED", beforeWrite: true }, sent, null)).toEqual({ outcome: "not_reached" });
  });
  test("reads a consulta answer for F001-2 as found with its tipo_estado", () => {
    const body = success("F001-2", { tipo_estado: "05", descripcion_estado: "ACEPTADO" });
    expect(classifyLookup(http(200, body), { series: "F001" as Series, number: 2 as DocumentNumber })).toMatchObject({ outcome: "found", tipoEstado: "05", description: "ACEPTADO" });
  });
  test("classifies a consulta answer for another document id as number_mismatch", () => {
    expect(classifyLookup(http(200, success("F001-3")), { series: "F001" as Series, number: 2 as DocumentNumber })).toEqual({ outcome: "unknown", stage: "number_mismatch" });
  });
  test("a lookup tells a missing document from an answer it cannot identify", () => {
    expect(classifyLookup(http(404, ""), sent)).toEqual({ outcome: "not_found" });
    expect(classifyLookup(http(200, JSON.stringify({ exito: false, mensaje: "Documento no encontrado" })), sent)).toEqual({ outcome: "not_found" });
    expect(classifyLookup(http(200, JSON.stringify({ exito: false, mensaje: null })), sent)).toMatchObject({ outcome: "unknown" });
    expect(classifyLookup(http(500, ""), sent)).toEqual({ outcome: "unknown", stage: "http_status" });
    expect(classifyLookup({ kind: "timeout" }, sent)).toEqual({ outcome: "unknown", stage: "deadline" });
  });
});
