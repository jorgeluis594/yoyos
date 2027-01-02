import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import type { FiscalProfileView, InvalidFiscalProfile, ValidFiscalProfile } from "@core/src/features/invoicing/domain/fiscal-profile";
import { taxDocumentKinds, type Series } from "@core/src/features/invoicing/domain/sale-document";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { InvalidStoredData, PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";

const persistenceFailure = (event: string, companyId: string, cause: unknown): Result<never, PersistenceUnavailable> => {
  if (!(cause instanceof Prisma.PrismaClientKnownRequestError || cause instanceof Prisma.PrismaClientUnknownRequestError || cause instanceof Prisma.PrismaClientInitializationError)) throw cause;
  log.error({ event: "fiscal_profile_save_failed", operation: event, companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "fiscal_profile_save_failed");
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to use the fiscal profile" });
};

/** The profile with its two tax series (never the sales note series), checked by the country's `parseFiscalProfile`. The sealed token column is never selected. */
export async function findFiscalProfile(companyId: string, parseFiscalProfile: (input: unknown) => Result<ValidFiscalProfile, InvalidFiscalProfile>): Promise<Result<FiscalProfileView | null, PersistenceUnavailable | InvalidStoredData>> {
  try {
    const row = await prisma.fiscalProfile.findUnique({ where: { companyId }, select: {
      taxId: true, legalName: true, tradeName: true, address: true, districtCode: true, establishmentCode: true,
    } });
    if (!row) return ok(null);
    const taxSeries = await prisma.documentSeries.findMany({ where: { companyId, kind: { in: [...taxDocumentKinds] } }, select: { kind: true, series: true, nextNumber: true, providerCreated: true } });
    const seriesOf = (kind: string) => taxSeries.find((entry) => entry.kind === kind);
    const consumer = seriesOf("consumer");
    const business = seriesOf("business");
    const parsed = consumer && business ? parseFiscalProfile({
      issuer: { taxId: row.taxId, legalName: row.legalName, tradeName: row.tradeName, address: row.address, districtCode: row.districtCode, establishmentCode: row.establishmentCode },
      series: { consumer: { series: consumer.series, nextNumber: String(consumer.nextNumber) }, business: { series: business.series, nextNumber: String(business.nextNumber) } },
    }) : null;
    if (!parsed?.success) {
      log.error({ event: "invalid_stored_fiscal_profile", companyId, errorCode: "INVALID_STORED_DATA" }, "invalid_stored_fiscal_profile");
      return err({ code: "INVALID_STORED_DATA", message: "Invalid stored fiscal profile" });
    }
    // The sealed token is never read here: only whether the company exists at the provider, and every step is done.
    const seriesCreated = taxSeries.length === taxDocumentKinds.length && taxSeries.every((entry) => entry.providerCreated === true);
    const connected = seriesCreated && (await prisma.fiscalProfile.count({ where: { companyId, providerToken: { not: null }, providerDataSent: true, providerEstablishmentCreated: true } })) === 1;
    return ok({ ...parsed.data, connected });
  } catch (cause) {
    return persistenceFailure("find", companyId, cause);
  }
}

/** The issuer's tax id as stored, with no country rule applied: the signed XML check only compares it. */
export async function findIssuerTaxId(companyId: string): Promise<Result<string | null, PersistenceUnavailable>> {
  try {
    const row = await prisma.fiscalProfile.findUnique({ where: { companyId }, select: { taxId: true } });
    return ok(row?.taxId ?? null);
  } catch (cause) {
    return persistenceFailure("find_tax_id", companyId, cause);
  }
}

/** Requires an active transaction. Locks the profile row and its two tax series rows (never the sales note one), so a save waits for an issue that is taking a number. */
export async function lockFiscalProfile(companyId: string): Promise<Result<null, PersistenceUnavailable>> {
  try {
    requireActiveTransaction(companyId);
    const profiles = await prisma.$queryRaw<{ companyId: string }[]>(Prisma.sql`SELECT "companyId" FROM "FiscalProfile" WHERE "companyId" = ${companyId}::uuid FOR UPDATE`);
    if (profiles.length === 0) return ok(null);
    await prisma.$queryRaw(Prisma.sql`SELECT "kind" FROM "DocumentSeries" WHERE "companyId" = ${companyId}::uuid AND "kind" IN ('consumer', 'business') ORDER BY "kind" FOR UPDATE`);
    return ok(null);
  } catch (cause) {
    return persistenceFailure("lock", companyId, cause);
  }
}

/** The highest number of any attempt with the series (a tax series is never shared with a sales note), scanning the unique (companyId, series, number) backwards. */
export async function findLastUsedNumber(series: Series): Promise<Result<number | null, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  try {
    const row = await prisma.saleDocument.findFirst({ where: { companyId, series }, orderBy: { number: "desc" }, select: { number: true } });
    return ok(row ? Number(row.number) : null);
  } catch (cause) {
    return persistenceFailure("last_used", companyId, cause);
  }
}

/**
 * Requires an active transaction. Saves the fiscal data and both series; it never touches the provider token or the setup flags of the profile.
 * A series whose code changed is marked as not created at the provider again (the new one still has to be created there).
 */
export async function saveFiscalProfile(profile: ValidFiscalProfile, savedBy: Readonly<{ userId: string; at: Date }>): Promise<Result<null, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  const { issuer, series } = profile;
  const fields = { taxId: issuer.taxId, legalName: issuer.legalName, tradeName: issuer.tradeName, address: issuer.address, districtCode: issuer.districtCode,
    establishmentCode: issuer.establishmentCode, updatedAt: savedBy.at, updatedBy: savedBy.userId };
  try {
    await prisma.fiscalProfile.upsert({ where: { companyId }, create: { companyId, ...fields }, update: fields });
    for (const kind of taxDocumentKinds) {
      const row = { series: series[kind].series, nextNumber: BigInt(series[kind].nextNumber) };
      await prisma.documentSeries.updateMany({ where: { companyId, kind, NOT: { series: row.series } }, data: { providerCreated: false } });
      // A new tax series row starts not created at the provider: the column is null only for a sales note.
      await prisma.documentSeries.upsert({ where: { companyId_kind: { companyId, kind } }, create: { companyId, kind, ...row, providerCreated: false }, update: row });
    }
    return ok(null);
  } catch (cause) {
    return persistenceFailure("save", companyId, cause);
  }
}

/** The company's country, which picks the rules of a document issued without a session. */
export async function findCompanyCountry(): Promise<Result<string | null, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  try {
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { country: true } });
    return ok(company?.country ?? null);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_read_company_country", companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_company_country");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read the company" });
  }
}
