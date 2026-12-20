import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { taxDocumentKinds } from "@core/src/features/invoicing/domain/sale-document";
import type { SealedToken } from "@core/src/features/invoicing/domain/fiscal-profile";
import type { ProviderSetup, SetupStep } from "@core/src/features/invoicing/application/provider-onboarding";
import type { PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";

function failed(operation: string, companyId: string, cause: unknown): Result<never, PersistenceUnavailable> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event: "fiscal_profile_save_failed", operation, companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "fiscal_profile_save_failed");
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read the provider setup" });
}

/** Which onboarding steps are done for the company. The sealed token is read here only to be handed, still sealed, to the provider adapter. */
export async function findProviderSetup(companyId: string): Promise<Result<ProviderSetup, PersistenceUnavailable>> {
  try {
    const row = await prisma.fiscalProfile.findUnique({ where: { companyId }, select: { providerToken: true, providerDataSent: true, providerEstablishmentCreated: true } });
    const series = await prisma.documentSeries.findMany({ where: { companyId, kind: { in: [...taxDocumentKinds] } }, select: { kind: true, providerCreated: true } });
    const created = (kind: string) => series.find((entry) => entry.kind === kind)?.providerCreated === true;
    return ok({ token: row?.providerToken ? new Uint8Array(row.providerToken) as SealedToken : null, dataSent: row?.providerDataSent === true,
      establishmentCreated: row?.providerEstablishmentCreated === true, seriesCreated: { consumer: created("consumer"), business: created("business") } });
  } catch (cause) {
    return failed("find_setup", companyId, cause);
  }
}

/** Requires an active transaction. A series step counts only for the series code that was created: a code changed meanwhile stays to be created. */
export async function recordSetupStep(step: SetupStep): Promise<Result<null, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  try {
    requireActiveTransaction(companyId);
    switch (step.kind) {
      case "company": await prisma.fiscalProfile.update({ where: { companyId }, data: { providerToken: step.token } }); break;
      case "data": await prisma.fiscalProfile.update({ where: { companyId }, data: { providerDataSent: true } }); break;
      case "establishment": await prisma.fiscalProfile.update({ where: { companyId }, data: { providerEstablishmentCreated: true } }); break;
      case "series": await prisma.documentSeries.updateMany({ where: { companyId, kind: step.documentKind, series: step.series }, data: { providerCreated: true } }); break;
    }
    return ok(null);
  } catch (cause) {
    return failed("record_step", companyId, cause);
  }
}
