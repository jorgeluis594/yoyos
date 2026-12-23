import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { FeatureKey } from "@core/src/features/business-features/domain/feature";

export type FeatureStoreError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
export type FeatureCommandError =
  | FeatureStoreError
  | Readonly<{ code: "COMPANY_NOT_FOUND" | "UNKNOWN_FEATURE"; message: string }>;

/** The writes are the operator's: the application itself only reads features. */
export type FeatureSwitchStore = Readonly<{
  /** `null` when the company does not exist. */
  findCompany: (companyId: CompanyId) => Promise<Result<Readonly<{ name: string; features: readonly string[] }> | null, FeatureStoreError>>;
  /** Switches in one transaction and answers how it was before; `null` when the company does not exist. */
  setFeature: (companyId: CompanyId, feature: FeatureKey, on: boolean) => Promise<Result<Readonly<{ companyName: string; before: boolean }> | null, FeatureStoreError>>;
}>;
export type FeatureSwitchDependencies = Readonly<{ declared: readonly FeatureKey[]; store: FeatureSwitchStore }>;
export type SwitchFeatureOutput = Readonly<{ companyName: string; feature: FeatureKey; before: boolean; after: boolean }>;

export const companyNotFound = { code: "COMPANY_NOT_FOUND", message: "Company not found" } as const;

export async function switchFeature(
  input: Readonly<{ companyId: CompanyId; feature: string; on: boolean }>, deps: FeatureSwitchDependencies,
): Promise<Result<SwitchFeatureOutput, FeatureCommandError>> {
  const feature = deps.declared.find((declared) => declared === input.feature);
  if (feature === undefined) return err({ code: "UNKNOWN_FEATURE", message: "Unknown feature" });
  const switched = await deps.store.setFeature(input.companyId, feature, input.on);
  if (!switched.success) return switched;
  if (switched.data === null) return err(companyNotFound);
  return ok({ companyName: switched.data.companyName, feature, before: switched.data.before, after: input.on });
}
