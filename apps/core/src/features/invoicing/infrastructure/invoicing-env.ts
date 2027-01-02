import { z } from "zod";
import { log } from "@core/src/shared/infrastructure/logger";

const positive = (initial: number) => z.coerce.number().int().positive().default(initial);
const envSchema = z.object({
  INVOICING_TOKEN_KEY: z.string().optional(),
  FACTPRO_API_URL: z.string().url().optional(),
  // The platform's own Factpro account token, used only to create each business's company. Read by the Factpro adapter alone; never stored, returned or logged.
  FACTPRO_ACCOUNT_TOKEN: z.string().optional(),
  // The Factpro API the adapter speaks: v2 (the one in production use) or v3. The base URL above is used as given for either.
  FACTPRO_API_VERSION: z.enum(["v2", "v3"]).default("v2"),
  // Deadlines of the calls to Factpro and of the issue request.
  INVOICING_SEND_TIMEOUT_MS: positive(22_000),
  INVOICING_LOOKUP_TIMEOUT_MS: positive(10_000),
  INVOICING_XML_FETCH_TIMEOUT_MS: positive(5_000),
  INVOICING_ONBOARDING_TIMEOUT_MS: positive(8_000),
  INVOICING_PROBE_TIMEOUT_MS: positive(3_000),
  INVOICING_PDF_FIRST_BYTE_TIMEOUT_MS: positive(10_000),
  INVOICING_PDF_IDLE_TIMEOUT_MS: positive(15_000),
  // "Not found" certainty, the claim lease and the warning for a document without a verdict.
  INVOICING_NOT_FOUND_GRACE_SECONDS: positive(600),
  INVOICING_CLAIM_LEASE_SECONDS: positive(120),
  INVOICING_OVERDUE_AFTER_SECONDS: positive(86_400),
  // The scheduled check job.
  INVOICING_CHECK_RUN_BUDGET_MS: positive(45_000),
  INVOICING_CHECK_RUN_HARD_END_MS: positive(52_000),
  INVOICING_CHECKS_PER_COMPANY_ROUND: positive(5),
  // Cadences: every `fast` seconds until `fastWindow`, then every `slow` seconds until the give-up age. Delivery (queued and unconfirmed documents) has no give-up age.
  INVOICING_DELIVERY_FAST_SECONDS: positive(300),
  INVOICING_DELIVERY_FAST_WINDOW_SECONDS: positive(86_400),
  INVOICING_DELIVERY_SLOW_SECONDS: positive(3_600),
  INVOICING_TAX_AUTHORITY_FIRST_CHECK_SECONDS: positive(600),
  INVOICING_TAX_AUTHORITY_SLOW_SECONDS: positive(3_600),
  INVOICING_TAX_AUTHORITY_GIVE_UP_SECONDS: positive(259_200),
  INVOICING_XML_FAST_SECONDS: positive(300),
  INVOICING_XML_SLOW_SECONDS: positive(3_600),
  INVOICING_XML_FAST_WINDOW_SECONDS: positive(3_600),
  INVOICING_XML_GIVE_UP_SECONDS: positive(259_200),
  INVOICING_CARD_REFRESH_MS: positive(10_000),
  // Automatic issue: the wait between attempts, how long after the first failure it gives up, and the due requests one run takes per company.
  INVOICING_AUTOMATIC_RETRY_SECONDS: positive(60),
  INVOICING_AUTOMATIC_GIVE_UP_SECONDS: positive(600),
  INVOICING_DUE_DOCUMENTS_PER_COMPANY: positive(50),
  // Openings of the public link of a document one client IP gets in a minute.
  INVOICING_SHARED_DOCUMENT_OPENINGS_PER_MINUTE: positive(60),
});

export type InvoicingLimits = Readonly<{
  sendTimeoutMs: number; lookupTimeoutMs: number; xmlFetchTimeoutMs: number; onboardingTimeoutMs: number; probeTimeoutMs: number;
  pdfFirstByteTimeoutMs: number; pdfIdleTimeoutMs: number; notFoundGraceSeconds: number; claimLeaseSeconds: number; overdueAfterSeconds: number;
  checkRunBudgetMs: number; checkRunHardEndMs: number; checksPerCompanyRound: number; cardRefreshMs: number;
  automaticRetrySeconds: number; automaticGiveUpSeconds: number; dueDocumentsPerCompany: number; sharedDocumentOpeningsPerMinute: number;
  delivery: Readonly<{ fastSeconds: number; fastWindowSeconds: number; slowSeconds: number }>; taxAuthority: Readonly<{ firstCheckSeconds: number; slowSeconds: number; giveUpSeconds: number }>; xml: Cadence;
}>;
type Cadence = Readonly<{ fastSeconds: number; slowSeconds: number; fastWindowSeconds: number; giveUpSeconds: number }>;
export type KeyProblem = "missing" | "wrong_length";
export type FactproApiVersion = "v2" | "v3";
export type InvoicingEnv = Readonly<{ tokenKey: Buffer | null; keyProblem: KeyProblem | null; factproApiUrl: string | null; factproAccountToken: string | null; factproApiVersion: FactproApiVersion; limits: InvoicingLimits }>;

/**
 * Reads the environment as plain data. A malformed URL or limit throws, so a misconfigured deploy fails at startup (as `notifications-env.ts` does).
 * A missing or wrong-length key, and a missing URL, leave the feature unconfigured: its operations answer INVOICING_MISCONFIGURED.
 */
export function readInvoicingEnv(env: Record<string, string | undefined>): InvoicingEnv {
  const parsed = envSchema.parse(Object.fromEntries(Object.entries(env).filter(([, value]) => value !== "" && value !== undefined)));
  const key = parsed.INVOICING_TOKEN_KEY ? Buffer.from(parsed.INVOICING_TOKEN_KEY, "base64") : null;
  const keyProblem: KeyProblem | null = key === null ? "missing" : key.length === 32 ? null : "wrong_length";
  return { tokenKey: keyProblem === null ? key : null, keyProblem, factproApiUrl: parsed.FACTPRO_API_URL ?? null, factproAccountToken: parsed.FACTPRO_ACCOUNT_TOKEN?.trim() || null, factproApiVersion: parsed.FACTPRO_API_VERSION, limits: {
    sendTimeoutMs: parsed.INVOICING_SEND_TIMEOUT_MS,
    lookupTimeoutMs: parsed.INVOICING_LOOKUP_TIMEOUT_MS, xmlFetchTimeoutMs: parsed.INVOICING_XML_FETCH_TIMEOUT_MS, onboardingTimeoutMs: parsed.INVOICING_ONBOARDING_TIMEOUT_MS, probeTimeoutMs: parsed.INVOICING_PROBE_TIMEOUT_MS,
    pdfFirstByteTimeoutMs: parsed.INVOICING_PDF_FIRST_BYTE_TIMEOUT_MS, pdfIdleTimeoutMs: parsed.INVOICING_PDF_IDLE_TIMEOUT_MS,
    notFoundGraceSeconds: parsed.INVOICING_NOT_FOUND_GRACE_SECONDS, overdueAfterSeconds: parsed.INVOICING_OVERDUE_AFTER_SECONDS,
    claimLeaseSeconds: parsed.INVOICING_CLAIM_LEASE_SECONDS, checkRunBudgetMs: parsed.INVOICING_CHECK_RUN_BUDGET_MS,
    checkRunHardEndMs: parsed.INVOICING_CHECK_RUN_HARD_END_MS, checksPerCompanyRound: parsed.INVOICING_CHECKS_PER_COMPANY_ROUND, cardRefreshMs: parsed.INVOICING_CARD_REFRESH_MS,
    automaticRetrySeconds: parsed.INVOICING_AUTOMATIC_RETRY_SECONDS, automaticGiveUpSeconds: parsed.INVOICING_AUTOMATIC_GIVE_UP_SECONDS, dueDocumentsPerCompany: parsed.INVOICING_DUE_DOCUMENTS_PER_COMPANY, sharedDocumentOpeningsPerMinute: parsed.INVOICING_SHARED_DOCUMENT_OPENINGS_PER_MINUTE,
    delivery: { fastSeconds: parsed.INVOICING_DELIVERY_FAST_SECONDS, fastWindowSeconds: parsed.INVOICING_DELIVERY_FAST_WINDOW_SECONDS, slowSeconds: parsed.INVOICING_DELIVERY_SLOW_SECONDS },
    taxAuthority: { firstCheckSeconds: parsed.INVOICING_TAX_AUTHORITY_FIRST_CHECK_SECONDS, slowSeconds: parsed.INVOICING_TAX_AUTHORITY_SLOW_SECONDS, giveUpSeconds: parsed.INVOICING_TAX_AUTHORITY_GIVE_UP_SECONDS },
    xml: { fastSeconds: parsed.INVOICING_XML_FAST_SECONDS, slowSeconds: parsed.INVOICING_XML_SLOW_SECONDS,
      fastWindowSeconds: parsed.INVOICING_XML_FAST_WINDOW_SECONDS, giveUpSeconds: parsed.INVOICING_XML_GIVE_UP_SECONDS },
  } };
}

/** The `/api/<version>` of the URL when it has one: a version that does not match it sends one API's bodies to the other's endpoints. */
export function factproVersionMismatch(url: string | null, version: FactproApiVersion): string | null {
  const pathVersion = url ? /\/api\/(v\d+)(?:\/|$)/.exec(new URL(url).pathname)?.[1] : undefined;
  return pathVersion !== undefined && pathVersion !== version ? pathVersion : null;
}

/** Electronic invoicing is on only when `INVOICING_ENABLED` is exactly "true": anything else, or nothing, is off. */
export const readInvoicingEnabled = (env: Record<string, string | undefined>): boolean => env.INVOICING_ENABLED === "true";

// Read once at startup. The value is never logged: only the reason.
export const invoicingEnabled: boolean = readInvoicingEnabled(process.env);
export const invoicingEnv: InvoicingEnv = readInvoicingEnv(process.env);
// A deployment with the feature off needs none of the configuration, so it does not warn about it.
if (invoicingEnabled) {
if (!invoicingEnv.factproAccountToken) log.warn({ event: "invoicing_account_token_missing" }, "invoicing_account_token_missing");
if (invoicingEnv.keyProblem) log.error({ event: "invoicing_token_key_invalid", reason: invoicingEnv.keyProblem }, "invoicing_token_key_invalid");
{
  const urlVersion = factproVersionMismatch(invoicingEnv.factproApiUrl, invoicingEnv.factproApiVersion);
  if (urlVersion) log.warn({ event: "invoicing_provider_version_mismatch", configuredVersion: invoicingEnv.factproApiVersion, urlVersion }, "invoicing_provider_version_mismatch");
}
}
