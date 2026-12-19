import { z } from "zod";
import type { ProviderRecord } from "@core/src/features/invoicing/domain/tax-submission";
import type { DocumentNumber, Series } from "@core/src/features/invoicing/domain/sale-document";
import { documentIdOf } from "@core/src/features/invoicing/domain/sale-document";

/** What came back from the network, before any interpretation. The gateway builds it and never throws. */
export type FactproTransport =
  | Readonly<{ kind: "http"; status: number; body: string }>
  /** A failure with no HTTP answer; `code` is the Node error code (`ECONNREFUSED`, `ECONNRESET`, …). */
  | Readonly<{ kind: "network_error"; code: string; beforeWrite: boolean }>
  | Readonly<{ kind: "timeout" }>;

/** The `GET /empresas` probe run after an `exito: false`. An unreachable probe is not a verdict. */
export type EmpresasProbe = "authenticated" | "auth_failed" | "unreachable";

export type UnknownStage = "deadline" | "connection_cut" | "http_status" | "unreadable_body" | "number_mismatch";
export type ProviderAnswer = Readonly<{ provider: ProviderRecord; tipoEstado: string; description: string }>;

export type SendClassification =
  | (Readonly<{ outcome: "issued" }> & ProviderAnswer)
  | Readonly<{ outcome: "rejected"; reason: "provider_rejected" | "duplicate_number"; providerMessage: string | null }>
  | Readonly<{ outcome: "token_refused" }>
  | Readonly<{ outcome: "not_reached" }>
  | Readonly<{ outcome: "unknown"; stage: UnknownStage }>;

export type LookupClassification =
  | (Readonly<{ outcome: "found" }> & ProviderAnswer)
  | Readonly<{ outcome: "not_found" }>
  | Readonly<{ outcome: "unknown"; stage: UnknownStage }>;

const nullableString = z.string().nullable();
const successSchema = z.strictObject({
  exito: z.literal(true),
  mensaje: nullableString.optional(),
  data: z.strictObject({
    numero: z.string(), archivo: z.string(), letras: nullableString.optional(), hash: z.string(), qr: z.string(),
    tipo_estado: z.string(), descripcion_estado: nullableString.optional(),
  }),
  archivos: z.strictObject({ pdf: nullableString.optional(), xml: nullableString.optional(), cdr: nullableString.optional() }),
  eventos: z.array(z.unknown()).optional(),
});
const failureSchema = z.strictObject({
  exito: z.literal(false),
  mensaje: nullableString.optional(),
  data: z.null().optional(),
  archivos: z.null().optional(),
  eventos: z.array(z.unknown()).optional(),
});
const answerSchema = z.discriminatedUnion("exito", [successSchema, failureSchema]);
export type FactproAnswer = z.infer<typeof answerSchema>;

export type ParsedAnswer =
  | Readonly<{ kind: "success"; answer: ProviderAnswer; numero: string }>
  | Readonly<{ kind: "failure"; message: string | null }>
  | Readonly<{ kind: "unreadable" }>;

/** Strict parse of a v3 `exito`/`data`/`archivos` answer; used for both `/documentos` and `/consulta`. */
export function parseFactproAnswer(body: string): ParsedAnswer {
  let json: unknown;
  try { json = JSON.parse(body); } catch { return { kind: "unreadable" }; }
  const parsed = answerSchema.safeParse(json);
  if (!parsed.success) return { kind: "unreadable" };
  if (!parsed.data.exito) return { kind: "failure", message: parsed.data.mensaje ?? null };
  const { data, archivos } = parsed.data;
  const provider: ProviderRecord = { filename: data.archivo, hash: data.hash, qr: data.qr, amountInWords: data.letras ?? null,
    files: { pdf: archivos.pdf ?? null, xml: archivos.xml ?? null, cdr: archivos.cdr ?? null } };
  return { kind: "success", numero: data.numero, answer: { provider, tipoEstado: data.tipo_estado, description: data.descripcion_estado ?? "" } };
}

const normalizeId = (value: string) => value.trim().toUpperCase();

/** A1: the full «SERIE-NÚMERO» id, trimmed and upper-cased; never the integer alone. */
export function isExpectedDocument(numero: string, series: Series, number: DocumentNumber): boolean {
  return normalizeId(numero) === normalizeId(documentIdOf(series, number));
}

export const authRefused = (status: number) => status === 401 || status === 403;
export const transient = (status: number) => status === 429 || status >= 500;

type Expected = Readonly<{ series: Series; number: DocumentNumber }>;
export const duplicatePattern = /duplicad|ya existe|already exist|duplicate/i;
const missing = "(no\\s+(se\\s+)?(encontr|existe|hall|registrad)|not\\s+found)";
/** A «not found» about the document itself: «El RUC del cliente no existe» or «Token not found» must not read as one. */
export const notFoundPattern = new RegExp(`(documento|comprobante|document)[^.]{0,60}${missing}|${missing}[^.]{0,30}(documento|comprobante|document)`, "i");

/** True when the issue answer is an `exito: false` the gateway must probe with `GET /empresas` before classifying it. */
export function sendNeedsProbe(transport: FactproTransport): boolean {
  if (transport.kind !== "http" || authRefused(transport.status) || transient(transport.status)) return false;
  return parseFactproAnswer(transport.body).kind === "failure";
}

export function unknownOfTransport(transport: Exclude<FactproTransport, { kind: "http" }>): Readonly<{ outcome: "unknown"; stage: UnknownStage }> {
  return { outcome: "unknown", stage: transport.kind === "timeout" ? "deadline" : "connection_cut" };
}

/** `probe` is the `GET /empresas` result when `sendNeedsProbe` asked for one, and `null` when it did not apply. */
export function classifySend(transport: FactproTransport, expected: Expected, probe: EmpresasProbe | null): SendClassification {
  if (transport.kind === "network_error" && transport.beforeWrite) return { outcome: "not_reached" };
  if (transport.kind !== "http") return unknownOfTransport(transport);
  if (authRefused(transport.status)) return { outcome: "token_refused" };
  if (transient(transport.status)) return { outcome: "unknown", stage: "http_status" };
  const parsed = parseFactproAnswer(transport.body);
  if (parsed.kind === "unreadable") return { outcome: "unknown", stage: "unreadable_body" };
  if (parsed.kind === "success") {
    return isExpectedDocument(parsed.numero, expected.series, expected.number)
      ? { outcome: "issued", ...parsed.answer }
      : { outcome: "unknown", stage: "number_mismatch" };
  }
  if (probe === "auth_failed") return { outcome: "token_refused" };
  const duplicated = parsed.message !== null && duplicatePattern.test(parsed.message);
  return { outcome: "rejected", reason: duplicated ? "duplicate_number" : "provider_rejected", providerMessage: parsed.message };
}

/** `POST /consulta`: the same answer shape and the same identity rule as the issue. */
export function classifyLookup(transport: FactproTransport, expected: Expected): LookupClassification {
  if (transport.kind !== "http") return unknownOfTransport(transport);
  if (transport.status === 404) return { outcome: "not_found" };
  if (authRefused(transport.status) || transient(transport.status)) return { outcome: "unknown", stage: "http_status" };
  const parsed = parseFactproAnswer(transport.body);
  if (parsed.kind === "unreadable") return { outcome: "unknown", stage: "unreadable_body" };
  if (parsed.kind === "failure") return parsed.message !== null && notFoundPattern.test(parsed.message) ? { outcome: "not_found" } : { outcome: "unknown", stage: "unreadable_body" };
  return isExpectedDocument(parsed.numero, expected.series, expected.number)
    ? { outcome: "found", ...parsed.answer }
    : { outcome: "unknown", stage: "number_mismatch" };
}
