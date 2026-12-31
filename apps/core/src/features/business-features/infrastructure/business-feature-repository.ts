import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import type { FeatureKey } from "@core/src/features/business-features/domain/feature";

export type FeatureReadError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

/** Read only: the application role cannot write the table, which the features command does with the administrator role. */
export const businessFeatureRepository = {
  /** Since when the business has the feature; null while it is off. */
  async findSwitchedOnAt(companyId: CompanyId, feature: FeatureKey): Promise<Result<Date | null, FeatureReadError>> {
    try {
      const row = await withTenantIsolation(companyId, async () =>
        await prisma.businessFeature.findUnique({ where: { companyId_feature: { companyId, feature } }, select: { switchedOnAt: true } }));
      return ok(row?.switchedOnAt ?? null);
    } catch (cause) {
      log.error({ event: "unable_to_read_business_feature", companyId, err: cause }, "unable_to_read_business_feature");
      return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read the feature" });
    }
  },

  async isFeatureOn(companyId: CompanyId, feature: FeatureKey): Promise<Result<boolean, FeatureReadError>> {
    try {
      const row = await withTenantIsolation(companyId, async () =>
        await prisma.businessFeature.findUnique({ where: { companyId_feature: { companyId, feature } }, select: { feature: true } }));
      return ok(row !== null);
    } catch (cause) {
      log.error({ event: "unable_to_read_business_feature", companyId, err: cause }, "unable_to_read_business_feature");
      return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read the feature" });
    }
  },
};
