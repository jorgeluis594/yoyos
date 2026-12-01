import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { parseFiscalProfile, type FiscalProfileView, type ValidFiscalProfile } from "@core/src/features/invoicing/domain/peru/fiscal-profile";
import type { Series } from "@core/src/features/invoicing/domain/receipt";
import type { InvalidStoredData, PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";
import type { StoredProfileState, TokenChange } from "@core/src/features/invoicing/application/save-fiscal-profile";

const persistenceFailure = (event: string, companyId: string, cause: unknown): Result<never, PersistenceUnavailable> => {
  if (!(cause instanceof Prisma.PrismaClientKnownRequestError || cause instanceof Prisma.PrismaClientUnknownRequestError || cause instanceof Prisma.PrismaClientInitializationError)) throw cause;
  log.error({ event: "fiscal_profile_save_failed", operation: event, companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "fiscal_profile_save_failed");
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to use the fiscal profile" });
};

/** The profile with its series. The sealed token column is never selected. */
export async function findFiscalProfile(companyId: string): Promise<Result<FiscalProfileView | null, PersistenceUnavailable | InvalidStoredData>> {
  try {
    const row = await prisma.fiscalProfile.findUnique({ where: { companyId }, select: {
      taxId: true, legalName: true, tradeName: true, address: true, districtCode: true, establishmentCode: true,
      series: { select: { documentType: true, series: true, nextNumber: true } },
    } });
    if (!row) return ok(null);
    const seriesOf = (documentType: string) => row.series.find((entry) => entry.documentType === documentType);
    const boleta = seriesOf("boleta");
    const factura = seriesOf("factura");
    const parsed = boleta && factura ? parseFiscalProfile({
      issuer: { taxId: row.taxId, legalName: row.legalName, tradeName: row.tradeName, address: row.address, districtCode: row.districtCode, establishmentCode: row.establishmentCode },
      series: { boleta: { series: boleta.series, nextNumber: String(boleta.nextNumber) }, factura: { series: factura.series, nextNumber: String(factura.nextNumber) } },
    }) : null;
    if (!parsed?.success) {
      log.error({ event: "invalid_stored_fiscal_profile", companyId, errorCode: "INVALID_STORED_DATA" }, "invalid_stored_fiscal_profile");
      return err({ code: "INVALID_STORED_DATA", message: "Invalid stored fiscal profile" });
    }
    return ok({ ...parsed.data, tokenSaved: true });
  } catch (cause) {
    return persistenceFailure("find", companyId, cause);
  }
}

/** Requires an active transaction. Locks the profile row and both series rows, so a save waits for an issue that is taking a number. */
export async function lockFiscalProfile(companyId: string): Promise<Result<StoredProfileState | null, PersistenceUnavailable>> {
  try {
    requireActiveTransaction(companyId);
    const profiles = await prisma.$queryRaw<{ companyId: string }[]>(Prisma.sql`SELECT "companyId" FROM "FiscalProfile" WHERE "companyId" = ${companyId}::uuid FOR UPDATE`);
    if (profiles.length === 0) return ok(null);
    await prisma.$queryRaw(Prisma.sql`SELECT "documentType" FROM "ReceiptSeries" WHERE "companyId" = ${companyId}::uuid ORDER BY "documentType" FOR UPDATE`);
    // A profile exists only once saved complete, with its token.
    return ok({ tokenSaved: true });
  } catch (cause) {
    return persistenceFailure("lock", companyId, cause);
  }
}

/** The highest number of any attempt with the series, scanning the unique (companyId, series, number) backwards. */
export async function findLastUsedNumber(series: Series): Promise<Result<number | null, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  try {
    const row = await prisma.electronicReceipt.findFirst({ where: { companyId, series }, orderBy: { number: "desc" }, select: { number: true } });
    return ok(row ? Number(row.number) : null);
  } catch (cause) {
    return persistenceFailure("last_used", companyId, cause);
  }
}

/** Requires an active transaction. A replaced token is written sealed; a kept one is not touched, so saving without it needs an existing profile. */
export async function saveFiscalProfile(profile: ValidFiscalProfile, token: TokenChange, savedBy: Readonly<{ userId: string; at: Date }>): Promise<Result<null, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  const { issuer, series } = profile;
  const fields = { taxId: issuer.taxId, legalName: issuer.legalName, tradeName: issuer.tradeName, address: issuer.address, districtCode: issuer.districtCode,
    establishmentCode: issuer.establishmentCode, updatedAt: savedBy.at, updatedBy: savedBy.userId };
  try {
    if (token.kind === "replace") await prisma.fiscalProfile.upsert({ where: { companyId }, create: { companyId, ...fields, providerToken: token.sealed },
      update: { ...fields, providerToken: token.sealed } });
    else await prisma.fiscalProfile.update({ where: { companyId }, data: fields });
    for (const documentType of ["boleta", "factura"] as const) {
      const row = { series: series[documentType].series, nextNumber: BigInt(series[documentType].nextNumber) };
      await prisma.receiptSeries.upsert({ where: { companyId_documentType: { companyId, documentType } }, create: { companyId, documentType, ...row }, update: row });
    }
    return ok(null);
  } catch (cause) {
    return persistenceFailure("save", companyId, cause);
  }
}
