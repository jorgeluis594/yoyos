import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { FeatureKey } from "@core/src/features/business-features/domain/feature";
import { companyNotFound, type FeatureCommandError, type FeatureSwitchDependencies } from "@core/src/features/business-features/application/switch-feature";

export type CompanyFeatures = Readonly<{ companyName: string; features: readonly Readonly<{ feature: FeatureKey; on: boolean }>[] }>;

export async function listCompanyFeatures(
  input: Readonly<{ companyId: CompanyId }>, deps: FeatureSwitchDependencies,
): Promise<Result<CompanyFeatures, FeatureCommandError>> {
  const found = await deps.store.findCompany(input.companyId);
  if (!found.success) return found;
  if (found.data === null) return err(companyNotFound);
  const switchedOn = new Set(found.data.features);
  return ok({ companyName: found.data.name, features: deps.declared.map((feature) => ({ feature, on: switchedOn.has(feature) })) });
}
