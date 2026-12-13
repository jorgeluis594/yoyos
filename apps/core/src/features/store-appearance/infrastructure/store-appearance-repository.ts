import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, getCompanyId, withinTransaction, withLockedForUpdate } from "@core/src/shared/infrastructure/persistance";
import { storeThemeIds } from "@shared/store-themes";
import {
  parseStoreAppearance, type StoreAppearance, type StoredStoreAppearance, type CompanyId,
} from "@core/src/features/store-appearance/domain/store-appearance";
import { parsePrivateStoreThemeId, type PrivateStoreThemeId } from "@core/src/features/store-appearance/domain/private-store-themes";
import type { AssignPrivateStoreThemeError } from "@core/src/features/store-appearance/application/assign-private-store-theme";

type RepositoryFailure = Readonly<{ code: "INVALID_IMAGE" | "INVALID_STORED_DATA" | "PERSISTENCE_UNAVAILABLE"; message: string }>;

function isDatabaseFailure(cause: unknown): cause is Prisma.PrismaClientKnownRequestError | Prisma.PrismaClientUnknownRequestError | Prisma.PrismaClientInitializationError {
  return cause instanceof Prisma.PrismaClientKnownRequestError || cause instanceof Prisma.PrismaClientUnknownRequestError
    || cause instanceof Prisma.PrismaClientInitializationError;
}

const unavailable = (message: string) => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message });

/** A stored private id outside the registry renders as no private theme and is reported like any invalid stored data. */
function privateThemeOf(companyId: CompanyId, stored: string | null): PrivateStoreThemeId | null {
  if (stored === null) return null;
  const parsed = parsePrivateStoreThemeId(stored);
  if (parsed.success) return parsed.data;
  log.error({ event: "invalid_stored_store_appearance", companyId, errorCode: "UNKNOWN_PRIVATE_THEME", invalidFields: ["customThemeId"] },
    "invalid_stored_store_appearance");
  return null;
}

export async function loadStoreAppearance(companyId: CompanyId): Promise<Result<StoredStoreAppearance | null, RepositoryFailure>> {
  try {
    const row = await prisma.companyCheckoutAppearance.findUnique({ where: { companyId },
      select: { logoImageId: true, theme: true, customThemeId: true } });
    if (!row) return ok(null);
    const privateTheme = privateThemeOf(companyId, row.customThemeId ?? null);
    if (!(storeThemeIds as readonly string[]).includes(row.theme)) {
      log.error({ event: "invalid_stored_store_appearance", companyId, errorCode: "UNKNOWN_STORED_THEME", invalidFields: ["theme"] },
        "invalid_stored_store_appearance");
      return ok({ publicPart: { kind: "unknown_theme" }, privateTheme });
    }
    const parsed = parseStoreAppearance({ logoImageId: row.logoImageId, theme: row.theme });
    if (!parsed.success) {
      log.error({ event: "invalid_stored_store_appearance", companyId, errorCode: "INVALID_STORED_DATA",
        invalidFields: parsed.error.invalidFields }, "invalid_stored_store_appearance");
      return err({ code: "INVALID_STORED_DATA", message: "Invalid stored store appearance" });
    }
    return ok({ publicPart: { kind: "known", appearance: parsed.data }, privateTheme });
  } catch (cause) {
    if (!isDatabaseFailure(cause)) throw cause;
    log.error({ event: "unable_to_load_store_appearance", companyId, operation: "get_store_appearance", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause },
      "unable_to_load_store_appearance");
    return unavailable("Unable to load store appearance");
  }
}

export async function persistStoreAppearance(companyId: CompanyId, appearance: StoreAppearance): Promise<Result<null, RepositoryFailure>> {
  try {
    await prisma.companyCheckoutAppearance.upsert({ where: { companyId },
      create: { companyId, ...appearance }, update: { ...appearance } });
    return ok(null);
  } catch (cause) {
    if (!isDatabaseFailure(cause)) throw cause;
    // The composite foreign key rejects a logo that is not an image of this company.
    if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === "P2003")
      return err({ code: "INVALID_IMAGE", message: "Logo image does not belong to the company" });
    log.error({ event: "unable_to_save_store_appearance", companyId, ...(appearance.logoImageId ? { logoImageId: appearance.logoImageId } : {}),
      errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_save_store_appearance");
    return unavailable("Unable to save store appearance");
  }
}

export async function loadCompanyName(companyId: CompanyId): Promise<Result<string, RepositoryFailure>> {
  try {
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { name: true } });
    if (company) return ok(company.name);
    return unavailable("Company not found");
  } catch (cause) {
    if (!isDatabaseFailure(cause)) throw cause;
    log.error({ event: "unable_to_load_store_appearance", companyId, operation: "get_company_name", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause },
      "unable_to_load_store_appearance");
    return unavailable("Unable to load company");
  }
}

type AssignFailure = Result<never, AssignPrivateStoreThemeError>;

function assignFailure(cause: unknown, companyId: CompanyId, operation: string): AssignFailure {
  if (!isDatabaseFailure(cause)) throw cause;
  log.error({ event: "unable_to_save_store_appearance", companyId, operation, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause },
    "unable_to_save_store_appearance");
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to assign the private store theme" });
}

/** One short transaction under the company's tenant context; a failed Result rolls it back. */
export async function privateThemeTransaction<T>(companyId: CompanyId, work: () => Promise<Result<T, AssignPrivateStoreThemeError>>): Promise<Result<T, AssignPrivateStoreThemeError>> {
  if (getCompanyId() !== companyId) throw new Error("Store appearance company differs from tenant context");
  try { return await withinTransaction(work, { timeout: 10_000, lockTimeoutMs: 5_000 }); }
  catch (cause) { return assignFailure(cause, companyId, "assign_private_theme_transaction"); }
}

export async function companyExists(companyId: CompanyId): Promise<Result<boolean, AssignPrivateStoreThemeError>> {
  try {
    return ok((await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } })) !== null);
  } catch (cause) { return assignFailure(cause, companyId, "find_company"); }
}

/** The appearance row locked until the transaction ends, so two runs and a seller save order themselves. */
export async function findPrivateThemeForUpdate(companyId: CompanyId): Promise<Result<Readonly<{ customThemeId: string | null }> | null, AssignPrivateStoreThemeError>> {
  try {
    return await withLockedForUpdate<{ customThemeId: string | null }, Result<Readonly<{ customThemeId: string | null }> | null, AssignPrivateStoreThemeError>>(
      companyId, Prisma.sql`SELECT "customThemeId" FROM "CompanyCheckoutAppearance" WHERE "companyId" = ${companyId}::uuid`,
      (row) => ok(row));
  } catch (cause) { return assignFailure(cause, companyId, "find_private_theme"); }
}

/** Writes `customThemeId` only: a created row takes the column defaults and an existing row keeps its logo and public theme. */
export async function savePrivateTheme(companyId: CompanyId, privateTheme: PrivateStoreThemeId | null): Promise<Result<null, AssignPrivateStoreThemeError>> {
  try {
    await prisma.companyCheckoutAppearance.upsert({ where: { companyId },
      create: { companyId, customThemeId: privateTheme }, update: { customThemeId: privateTheme } });
    return ok(null);
  } catch (cause) { return assignFailure(cause, companyId, "assign_private_theme"); }
}
