import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import {
  parseProviderToken, type FieldIssue, type FiscalProfileView, type InvalidFiscalProfile, type ProviderToken, type Series, type ValidFiscalProfile, type FiscalProfileInput,
  type DocumentType, type ReceiptNumber, type NotAboveLastUsed,
} from "@core/src/features/invoicing/domain/peru/fiscal-profile";
import type { SealedToken, TokenSealUnavailable } from "@core/src/features/invoicing/infrastructure/token-seal";
import { invoicingUnavailable, type InvoicingUnavailable, type PersistenceUnavailable, type SellerAccess } from "@core/src/features/invoicing/application/seller-access";

export type SaveFiscalProfileInput = Readonly<{
  issuer: FiscalProfileInput["issuer"];
  series: FiscalProfileInput["series"];
  token: Readonly<{ kind: "keep" }> | Readonly<{ kind: "replace"; value: string }>;
}>;
export type StoredProfileState = Readonly<{ tokenSaved: boolean }>;
export type TokenChange = Readonly<{ kind: "keep" }> | Readonly<{ kind: "replace"; sealed: SealedToken }>;
type TokenRequired = Readonly<{ code: "TOKEN_REQUIRED"; message: string }>;

export type FiscalCountryRules = Readonly<{
  parseFiscalProfile: (input: unknown) => Result<ValidFiscalProfile, InvalidFiscalProfile>;
  checkNextNumber: (next: number, lastUsed: number | null) => Result<ReceiptNumber, NotAboveLastUsed>;
}>;
type TransactionError = Readonly<{ message: string; code?: string }>;

export type SaveFiscalProfileDeps = Readonly<{
  countryOf: (country: string) => FiscalCountryRules | null;
  transaction: <T, E extends TransactionError>(companyId: string, work: () => Promise<Result<T, E>>) => Promise<Result<T, E | PersistenceUnavailable>>;
  /** Locks the profile row and both series rows; `null` when the company has no profile yet. A profile exists only with its token. */
  lockFiscalProfile: (companyId: string) => Promise<Result<StoredProfileState | null, PersistenceUnavailable>>;
  /** The highest number of any attempt with that series, in this company. */
  findLastUsedNumber: (series: Series) => Promise<Result<number | null, PersistenceUnavailable>>;
  saveFiscalProfile: (profile: ValidFiscalProfile, token: TokenChange, savedBy: Readonly<{ userId: string; at: Date }>) => Promise<Result<null, PersistenceUnavailable>>;
  sealToken: (token: ProviderToken) => Result<SealedToken, TokenSealUnavailable>;
  now: () => Date;
}>;

export type SaveFiscalProfileError = InvalidFiscalProfile | TokenRequired | TokenSealUnavailable | PersistenceUnavailable | InvoicingUnavailable;

const documentTypes: readonly DocumentType[] = ["boleta", "factura"];

export async function saveFiscalProfile(access: SellerAccess, input: SaveFiscalProfileInput, deps: SaveFiscalProfileDeps): Promise<Result<FiscalProfileView, SaveFiscalProfileError>> {
  const rules = deps.countryOf(access.country);
  if (!rules) return err(invoicingUnavailable());
  const profile = rules.parseFiscalProfile({ issuer: input.issuer, series: input.series });
  const token = input.token.kind === "replace" ? parseProviderToken(input.token.value) : null;
  const issues = [...profile.success ? [] : profile.error.issues, ...token && !token.success ? token.error.issues : []];
  if (!profile.success || (token && !token.success)) return err({ code: "INVALID_FISCAL_PROFILE", message: "Invalid fiscal profile", issues });
  // Sealed before the transaction: nothing waits on the key while the rows are locked.
  let change: TokenChange = { kind: "keep" };
  if (token?.success) {
    const sealed = deps.sealToken(token.data);
    if (!sealed.success) return sealed;
    change = { kind: "replace", sealed: sealed.data };
  }
  const valid = profile.data;
  const saved = await deps.transaction(access.companyId, async (): Promise<Result<null, InvalidFiscalProfile | TokenRequired | PersistenceUnavailable>> => {
    const state = await deps.lockFiscalProfile(access.companyId);
    if (!state.success) return state;
    if (change.kind === "keep" && !state.data?.tokenSaved) return err({ code: "TOKEN_REQUIRED", message: "A token is required" });
    const refused: FieldIssue[] = [];
    for (const documentType of documentTypes) {
      const { series, nextNumber } = valid.series[documentType];
      const lastUsed = await deps.findLastUsedNumber(series);
      if (!lastUsed.success) return lastUsed;
      const checked = rules.checkNextNumber(nextNumber, lastUsed.data);
      if (!checked.success) refused.push({ field: `series.${documentType}.nextNumber`, rule: "not_above_last_used", lastUsed: checked.error.lastUsed });
    }
    if (refused.length > 0) return err({ code: "INVALID_FISCAL_PROFILE", message: "Invalid fiscal profile", issues: refused });
    return deps.saveFiscalProfile(valid, change, { userId: access.userId, at: deps.now() });
  });
  return saved.success ? ok({ ...valid, tokenSaved: true }) : saved;
}
