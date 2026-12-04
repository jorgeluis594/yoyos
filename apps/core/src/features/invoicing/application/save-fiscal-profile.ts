import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { FieldIssue, FiscalProfileView, InvalidFiscalProfile, ValidFiscalProfile, FiscalProfileInput, TokenSealUnavailable } from "@core/src/features/invoicing/domain/fiscal-profile";
import { checkNextNumber } from "@core/src/features/invoicing/domain/fiscal-profile";
import { receiptKinds, type Series } from "@core/src/features/invoicing/domain/receipt";
import type { InvoicingCountryRules } from "@core/src/features/invoicing/domain/receipt-rules";
import { isSetupComplete, type ProviderOnboarding, type ProviderSetup, type SetupStep } from "@core/src/features/invoicing/application/provider-onboarding";
import { invoicingUnavailable, type InvoicingUnavailable, type PersistenceUnavailable, type SellerAccess } from "@core/src/features/invoicing/application/seller-access";

/** What the seller types: the fiscal data and series. There is no provider credential to enter. */
export type SaveFiscalProfileInput = Readonly<{
  issuer: FiscalProfileInput["issuer"];
  series: FiscalProfileInput["series"];
}>;

type TransactionError = Readonly<{ message: string; code?: string }>;

export type SaveFiscalProfileDeps = Readonly<{
  countryOf: (country: string) => Pick<InvoicingCountryRules, "parseFiscalProfile"> | null;
  transaction: <T, E extends TransactionError>(companyId: string, work: () => Promise<Result<T, E>>) => Promise<Result<T, E | PersistenceUnavailable>>;
  /** Locks the profile row and both series rows, when the company has them. */
  lockFiscalProfile: (companyId: string) => Promise<Result<null, PersistenceUnavailable>>;
  /** The highest number of any attempt with that series, in this company. */
  findLastUsedNumber: (series: Series) => Promise<Result<number | null, PersistenceUnavailable>>;
  /** Saves the profile and its series; a series whose code changed counts as not created at the provider again. Never touches the provider token. */
  saveFiscalProfile: (profile: ValidFiscalProfile, savedBy: Readonly<{ userId: string; at: Date }>) => Promise<Result<null, PersistenceUnavailable>>;
  findProviderSetup: (companyId: string) => Promise<Result<ProviderSetup, PersistenceUnavailable>>;
  /** Requires an active transaction. */
  recordSetupStep: (step: SetupStep) => Promise<Result<null, PersistenceUnavailable>>;
  onboarding: ProviderOnboarding;
  now: () => Date;
}>;

/** The profile is saved, but the provider setup did not finish: the next save retries the missing steps. */
export type ProviderSetupFailed = Readonly<{ code: "PROVIDER_SETUP_FAILED"; reason: "already_registered" | "unavailable"; message: string }>;
export type SaveFiscalProfileError = InvalidFiscalProfile | ProviderSetupFailed | TokenSealUnavailable | PersistenceUnavailable | InvoicingUnavailable;

const setupFailed = (reason: ProviderSetupFailed["reason"]): Result<never, ProviderSetupFailed> =>
  err({ code: "PROVIDER_SETUP_FAILED", reason, message: "The provider setup did not finish" });

export async function saveFiscalProfile(access: SellerAccess, input: SaveFiscalProfileInput, deps: SaveFiscalProfileDeps): Promise<Result<FiscalProfileView, SaveFiscalProfileError>> {
  const rules = deps.countryOf(access.country);
  if (!rules) return err(invoicingUnavailable());
  const profile = rules.parseFiscalProfile({ issuer: input.issuer, series: input.series });
  if (!profile.success) return profile;
  const valid = profile.data;
  const saved = await deps.transaction(access.companyId, async (): Promise<Result<null, InvalidFiscalProfile | PersistenceUnavailable>> => {
    const locked = await deps.lockFiscalProfile(access.companyId);
    if (!locked.success) return locked;
    const refused: FieldIssue[] = [];
    for (const receiptKind of receiptKinds) {
      const { series, nextNumber } = valid.series[receiptKind];
      const lastUsed = await deps.findLastUsedNumber(series);
      if (!lastUsed.success) return lastUsed;
      const checked = checkNextNumber(nextNumber, lastUsed.data);
      if (!checked.success) refused.push({ field: `series.${receiptKind}.nextNumber`, rule: "not_above_last_used", lastUsed: checked.error.lastUsed });
    }
    if (refused.length > 0) return err({ code: "INVALID_FISCAL_PROFILE", message: "Invalid fiscal profile", issues: refused });
    return deps.saveFiscalProfile(valid, { userId: access.userId, at: deps.now() });
  });
  if (!saved.success) return saved;
  // The profile is committed. Only now the provider is called, so a provider failure never loses what the seller typed.
  const connected = await connect(access, valid, deps);
  if (connected.success) return ok({ ...valid, connected: true });
  // Whatever fails after the commit (a refused step, the key, the database) leaves the profile saved: the seller is told the setup did not finish, never that nothing was saved.
  return connected.error.code === "PROVIDER_SETUP_FAILED" ? connected : setupFailed("unavailable");
}

/** Runs the steps the provider is still missing, in order, recording each one as it finishes: a retry picks up where this stopped. */
async function connect(access: SellerAccess, valid: ValidFiscalProfile, deps: SaveFiscalProfileDeps): Promise<Result<null, ProviderSetupFailed | TokenSealUnavailable | PersistenceUnavailable>> {
  const found = await deps.findProviderSetup(access.companyId);
  if (!found.success) return found;
  const setup = found.data;
  if (isSetupComplete(setup)) return ok(null);
  const record = (step: SetupStep) => deps.transaction(access.companyId, async () => deps.recordSetupStep(step));
  const { issuer } = valid;
  let token = setup.token;
  if (!token) {
    const created = await deps.onboarding.createCompany(issuer);
    if (!created.success) {
      const { error } = created;
      return error.code === "ONBOARDING_FAILED" ? setupFailed(error.reason) : err(error);
    }
    const recorded = await record({ kind: "company", token: created.data });
    if (!recorded.success) return recorded;
    token = created.data;
  }
  if (!setup.dataSent) {
    const updated = await deps.onboarding.updateCompany(token, issuer);
    if (!updated.success) return setupFailed(updated.error.reason);
    const recorded = await record({ kind: "data" });
    if (!recorded.success) return recorded;
  }
  if (!setup.establishmentCreated) {
    const created = await deps.onboarding.createEstablishment(token, issuer);
    if (!created.success) return setupFailed(created.error.reason);
    const recorded = await record({ kind: "establishment" });
    if (!recorded.success) return recorded;
  }
  for (const receiptKind of receiptKinds) {
    if (setup.seriesCreated[receiptKind]) continue;
    const { series, nextNumber } = valid.series[receiptKind];
    const created = await deps.onboarding.createSeries(token, issuer, { receiptKind, series, nextNumber });
    if (!created.success) return setupFailed(created.error.reason);
    const recorded = await record({ kind: "series", receiptKind, series });
    if (!recorded.success) return recorded;
  }
  return ok(null);
}
