type Warn = (fields: Readonly<Record<string, unknown>>, message: string) => void;

/** The worker registers the checks job; without the key or the Factpro URL it would do nothing, so it says so once at startup. `true` when it warned. */
export function warnIfReceiptChecksUnconfigured(env: Readonly<{ tokenKey: Buffer | null; factproApiUrl: string | null }>, warn: Warn): boolean {
  if (env.tokenKey !== null && env.factproApiUrl !== null) return false;
  warn({ event: "invoicing_checks_unconfigured", hasTokenKey: env.tokenKey !== null, hasFactproApiUrl: env.factproApiUrl !== null },
    "invoicing_checks_unconfigured: the check-electronic-receipts job is registered but INVOICING_TOKEN_KEY or FACTPRO_API_URL is missing, so it does nothing");
  return true;
}
