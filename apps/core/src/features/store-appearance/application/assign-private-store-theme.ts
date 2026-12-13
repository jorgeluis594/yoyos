import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@core/src/features/store-appearance/domain/store-appearance";
import type { PrivateStoreThemeId } from "@core/src/features/store-appearance/domain/private-store-themes";

export type AssignPrivateStoreThemeInput = Readonly<{ privateTheme: PrivateStoreThemeId | null }>;
export type OperationsAccess = Readonly<{ companyId: CompanyId }>;
export type AssignPrivateStoreThemeError = Readonly<{ code: "COMPANY_NOT_FOUND" | "PERSISTENCE_UNAVAILABLE"; message: string }>;
type Outcome<T> = Promise<Result<T, AssignPrivateStoreThemeError>>;

export type AssignPrivateStoreThemeDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Outcome<T>) => Outcome<T>;
  companyExists: (companyId: CompanyId) => Outcome<boolean>;
  /** Row locked FOR UPDATE when it exists; `ok(null)` when the company has no appearance row. */
  findPrivateThemeForUpdate: (companyId: CompanyId) => Outcome<Readonly<{ customThemeId: string | null }> | null>;
  /** Upsert of `customThemeId` only; a created row takes the column defaults (Clásico, no logo). */
  savePrivateTheme: (companyId: CompanyId, privateTheme: PrivateStoreThemeId | null) => Outcome<null>;
}>;

export type AssignPrivateStoreThemeResult = Readonly<{ change: "assigned" | "removed" | "unchanged" }>;

export async function assignPrivateStoreTheme(
  input: AssignPrivateStoreThemeInput, access: OperationsAccess, deps: AssignPrivateStoreThemeDependencies,
): Outcome<AssignPrivateStoreThemeResult> {
  const { companyId } = access;
  return deps.transaction<AssignPrivateStoreThemeResult>(companyId, async () => {
    const exists = await deps.companyExists(companyId);
    if (!exists.success) return exists;
    if (!exists.data) return err({ code: "COMPANY_NOT_FOUND", message: "Company not found" });
    const stored = await deps.findPrivateThemeForUpdate(companyId);
    if (!stored.success) return stored;
    if ((stored.data?.customThemeId ?? null) === input.privateTheme) return ok({ change: "unchanged" });
    const saved = await deps.savePrivateTheme(companyId, input.privateTheme);
    if (!saved.success) return saved;
    return ok({ change: input.privateTheme === null ? "removed" : "assigned" });
  });
}
