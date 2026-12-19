import { z } from "zod";
import type { ProviderRecord } from "@core/src/features/invoicing/domain/tax-submission";
import type { DocumentNumber, Series } from "@core/src/features/invoicing/domain/sale-document";
import type { TaxAuthorityState } from "@core/src/features/invoicing/application/provider-outcomes";
import { pendingWithoutAnswer, taxAuthorityStateOf } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/factpro-state";
import {
  authRefused, duplicatePattern, notFoundPattern, transient, unknownOfTransport,
  type FactproTransport, type UnknownStage,
} from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/factpro-response";

/**
 * Factpro API v2 answers `{ success, message, data, links, response | sunat_information }` (archived docs, Dec 2024).
 * Assumptions, unverified against a real v2 account (A-v2-1 …): see docs/electronic-invoicing.md.
 */
const nullableString = z.string().nullable();
/** `response` is the SUNAT answer when Factpro already has it; the archived boleta example answers `[]` while it has none. */
const sunatResponse = z.union([z.array(z.unknown()), z.object({ code: z.union([z.string(), z.number()]), description: nullableString.optional() })]);
const successSchema = z.object({
  success: z.literal(true),
  message: nullableString.optional(),
  data: z.object({
    number: z.string(), hash: z.string(), qr: z.string(),
    filename: z.string().optional(), number_to_letter: nullableString.optional(), state_type_id: z.string().optional(), state_description: nullableString.optional(),
  }),
  links: z.object({ pdf: nullableString.optional(), xml: nullableString.optional(), cdr: nullableString.optional() }),
  response: sunatResponse.nullable().optional(),
});
const failureSchema = z.object({ success: z.literal(false), message: nullableString.optional() });
const answerSchema = z.discriminatedUnion("success", [successSchema, failureSchema]);
type SuccessAnswer = z.infer<typeof successSchema>;

export type ParsedV2Answer =
  | Readonly<{ kind: "success"; answer: SuccessAnswer }>
  | Readonly<{ kind: "failure"; message: string | null }>
  | Readonly<{ kind: "unreadable" }>;

export function parseV2Answer(body: string): ParsedV2Answer {
  let json: unknown;
  try { json = JSON.parse(body); } catch { return { kind: "unreadable" }; }
  const parsed = answerSchema.safeParse(json);
  if (!parsed.success) return { kind: "unreadable" };
  return parsed.data.success ? { kind: "success", answer: parsed.data } : { kind: "failure", message: parsed.data.message ?? null };
}

/** A-v2-2: `data.number` is the full «SERIE-NÚMERO» as in the archived examples («F001-5»); a zero-padded number is the same document. */
export function isExpectedV2Document(number: string, series: Series, expected: DocumentNumber): boolean {
  const match = /^([A-Z0-9]{4})-0*(\d+)$/.exec(number.trim().toUpperCase());
  return match !== null && match[1] === series && Number(match[2]) === expected;
}

/**
 * A-v2-3: the SUNAT answer of `POST /documentos` is `response.code`, the CDR's ResponseCode: 0 accepted, 2000–3999 rejected, 4000 and above accepted with observations.
 * No `response` (absent, `null` or `[]`) means Factpro has not heard from SUNAT yet: registrado. A blank or non-numeric code is pending (never accepted), and any other code is unknown.
 */
export function taxAuthorityStateOfResponse(response: SuccessAnswer["response"]): TaxAuthorityState {
  if (response === undefined || response === null || Array.isArray(response)) return { kind: "answer", answer: { kind: "pending", code: "01", description: "REGISTRADO" } };
  const raw = String(response.code).trim();
  const description = response.description ?? "";
  if (!/^\d+$/.test(raw)) return { kind: "answer", answer: { kind: "pending", code: "19", description } };
  const code = Number(raw);
  if (code === 0 || code >= 4000) return { kind: "answer", answer: { kind: "accepted", code: "05", description } };
  if (code >= 2000) return { kind: "rejected", description };
  return { kind: "unknown", code: raw, fallback: pendingWithoutAnswer("") };
}

/** A-v2-4: `links` can be relative paths («pdf/<id>?type=a4»); they are resolved against the API's origin. An empty link is none. */
export function resolveLink(link: string | null | undefined, origin: string): string | null {
  if (!link) return null;
  try { return new URL(link, `${origin}/`).toString(); } catch { return null; }
}

/** `data.filename` is not in the lookup answer: the submission's own id stands in. */
export function providerRecordOf(answer: SuccessAnswer, origin: string, fallbackFilename: string): ProviderRecord {
  const { data, links } = answer;
  return { filename: data.filename ?? fallbackFilename, hash: data.hash, qr: data.qr, amountInWords: data.number_to_letter?.trim() || null,
    files: { pdf: resolveLink(links.pdf, origin), xml: resolveLink(links.xml, origin), cdr: resolveLink(links.cdr, origin) } };
}

export type V2Expected = Readonly<{ series: Series; number: DocumentNumber }>;
export type V2SendClassification =
  | Readonly<{ outcome: "issued"; answer: SuccessAnswer }>
  | Readonly<{ outcome: "rejected"; reason: "provider_rejected" | "duplicate_number"; providerMessage: string | null }>
  | Readonly<{ outcome: "token_refused" }>
  | Readonly<{ outcome: "not_reached" }>
  | Readonly<{ outcome: "unknown"; stage: UnknownStage }>;

/** The same rules as v3, without the token probe: only a 401/403 on `/documentos` is `token_refused`, and `success: false` is the provider's rejection. */
export function classifyV2Send(transport: FactproTransport, expected: V2Expected): V2SendClassification {
  if (transport.kind === "network_error" && transport.beforeWrite) return { outcome: "not_reached" };
  if (transport.kind !== "http") return unknownOfTransport(transport);
  if (authRefused(transport.status)) return { outcome: "token_refused" };
  if (transient(transport.status)) return { outcome: "unknown", stage: "http_status" };
  const parsed = parseV2Answer(transport.body);
  if (parsed.kind === "unreadable") return { outcome: "unknown", stage: "unreadable_body" };
  if (parsed.kind === "success") {
    return isExpectedV2Document(parsed.answer.data.number, expected.series, expected.number) ? { outcome: "issued", answer: parsed.answer } : { outcome: "unknown", stage: "number_mismatch" };
  }
  const duplicated = parsed.message !== null && duplicatePattern.test(parsed.message);
  return { outcome: "rejected", reason: duplicated ? "duplicate_number" : "provider_rejected", providerMessage: parsed.message };
}

export type V2LookupClassification =
  | Readonly<{ outcome: "found"; answer: SuccessAnswer }>
  | Readonly<{ outcome: "not_found" }>
  | Readonly<{ outcome: "unknown"; stage: UnknownStage }>;

/**
 * A-v2-5: v2 documents no «not found» answer. Only a `success: false` whose message speaks of the document is `not_found`; a bare 404 (a wrong URL, for one)
 * is `unknown`, because «not found» is what rejects a pending submission after the grace period.
 */
export function classifyV2Lookup(transport: FactproTransport, expected: V2Expected): V2LookupClassification {
  if (transport.kind !== "http") return unknownOfTransport(transport);
  if (authRefused(transport.status) || transient(transport.status) || transport.status === 404) return { outcome: "unknown", stage: "http_status" };
  const parsed = parseV2Answer(transport.body);
  if (parsed.kind === "unreadable") return { outcome: "unknown", stage: "unreadable_body" };
  if (parsed.kind === "failure") return parsed.message !== null && notFoundPattern.test(parsed.message) ? { outcome: "not_found" } : { outcome: "unknown", stage: "unreadable_body" };
  return isExpectedV2Document(parsed.answer.data.number, expected.series, expected.number) ? { outcome: "found", answer: parsed.answer } : { outcome: "unknown", stage: "number_mismatch" };
}

/** The lookup's state: `state_type_id` is the same 01/03/05/09/11/13/19 list as v3's `tipo_estado` (archived «Estados de documentos»). */
export const lookupStateOf = (answer: SuccessAnswer): TaxAuthorityState => taxAuthorityStateOf(answer.data.state_type_id ?? "", answer.data.state_description ?? "");
