import { err } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { checkNextNumber, parseFiscalProfile, type FiscalProfileView } from "@core/src/features/invoicing/domain/peru/fiscal-profile";
import { getFiscalProfile } from "@core/src/features/invoicing/application/get-fiscal-profile";
import { saveFiscalProfile, type SaveFiscalProfileDeps, type SaveFiscalProfileInput } from "@core/src/features/invoicing/application/save-fiscal-profile";
import type { SellerAccess } from "@core/src/features/invoicing/application/seller-access";
import { findFiscalProfile, findLastUsedNumber, lockFiscalProfile, saveFiscalProfile as persistFiscalProfile } from "@core/src/features/invoicing/infrastructure/fiscal-profile-repository";
import { invoicingEnv } from "@core/src/features/invoicing/infrastructure/invoicing-env";
import { sealToken } from "@core/src/features/invoicing/infrastructure/token-seal";

/** The rules of the one country invoicing serves today. Everything specific to Peru is behind this choice. */
const peru = { parseFiscalProfile, checkNextNumber } as const;
export type InvoicingCountry = typeof peru;

/** The only place that picks the country: `null` makes every invoicing operation answer INVOICING_UNAVAILABLE. */
export function invoicingCountryOf(country: string): InvoicingCountry | null {
  return country === "PE" ? peru : null;
}

type Misconfigured = Readonly<{ code: "INVOICING_MISCONFIGURED"; message: string }>;
const misconfigured = (): Result<never, Misconfigured> => err({ code: "INVOICING_MISCONFIGURED", message: "Electronic invoicing is not configured" });

const saveDeps: SaveFiscalProfileDeps = {
  countryOf: invoicingCountryOf,
  transaction: (companyId, work) => withTenantIsolation(companyId, () => withinTransaction(work, { lockTimeoutMs: 2000, statementTimeoutMs: 3000 })),
  lockFiscalProfile,
  findLastUsedNumber,
  saveFiscalProfile: persistFiscalProfile,
  sealToken: (token) => invoicingEnv.tokenKey ? sealToken(token, invoicingEnv.tokenKey) : err({ code: "TOKEN_SEAL_UNAVAILABLE", message: "The token key is not configured" }),
  now: () => new Date(),
};

export const invoicing = {
  getFiscalProfile: async (access: SellerAccess) => invoicingEnv.tokenKey
    ? getFiscalProfile(access, { countryOf: invoicingCountryOf, findFiscalProfile }) : misconfigured(),
  saveFiscalProfile: async (access: SellerAccess, input: SaveFiscalProfileInput) => {
    if (!invoicingEnv.tokenKey) return misconfigured();
    const startedAt = performance.now();
    const saved = await saveFiscalProfile(access, input, saveDeps);
    if (saved.success) log.info({ event: "fiscal_profile_saved", companyId: access.companyId, userId: access.userId, tokenReplaced: input.token.kind === "replace",
      durationMs: Math.round(performance.now() - startedAt) }, "fiscal_profile_saved");
    return saved;
  },
};
export type { FiscalProfileView };
