import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { Company } from "@core/src/features/companies";
import type { User } from "@core/src/features/users/domain/user";
import { isRole, permissionsOf } from "@core/src/features/users/domain/role-permissions";
import type { UserAccess } from "@core/src/features/users/application/user-access";
import { z } from "zod";

export type AccessLoadError = Readonly<{
  code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA" | "UNEXPECTED_ERROR";
  message: string;
}>;
/** `companyRole` is what the row holds, read unchecked: the use case rejects a linked account without a valid one. */
export type AccessUserRecord = Readonly<Pick<User, "id" | "name" | "companyId" | "emailVerified"> & { companyRole: string | null; companyAccessActive: boolean }>;
export type CompanyAccess = Readonly<{ company: Readonly<Company>; features: readonly string[] }>;
export type LoadUserAccessDependencies = Readonly<{
  findUser: (userId: string) => Promise<Result<AccessUserRecord | null, AccessLoadError>>;
  findCompanyAccess: (companyId: string) => Promise<Result<CompanyAccess | null, AccessLoadError>>;
}>;

export async function loadUserAccess(
  userId: string,
  dependencies: LoadUserAccessDependencies,
): Promise<Result<UserAccess | null, AccessLoadError>> {
  const userResult = await dependencies.findUser(userId);
  if (!userResult.success) return userResult;
  const user = userResult.data;
  if (!user) return ok(null);
  if (!user.id || typeof user.name !== "string" || typeof user.emailVerified !== "boolean" || user.companyId !== null && !z.uuid().safeParse(user.companyId).success) {
    return err({ code: "INVALID_STORED_DATA", message: "Invalid stored user" });
  }
  if (!user.emailVerified) return ok({ status: "verification_required", user: { id: user.id, name: user.name, emailVerified: false, companyId: null }, company: null });
  if (!user.companyId) return ok({ status: "company_required", user: { id: user.id, name: user.name, emailVerified: true, companyId: null }, company: null });
  const companyResult = await dependencies.findCompanyAccess(user.companyId);
  if (!companyResult.success) return companyResult;
  const found = companyResult.data;
  if (!found || found.company.id !== user.companyId) return err({ code: "INVALID_STORED_DATA", message: "Linked company is unavailable" });
  if (!isRole(user.companyRole) || typeof user.companyAccessActive !== "boolean") return err({ code: "INVALID_STORED_DATA", message: "Linked user without a valid role" });
  const ready = { id: user.id, name: user.name, emailVerified: true as const, companyId: user.companyId };
  if (!user.companyAccessActive) return ok({ status: "deactivated", user: ready, company: found.company });
  return ok({ status: "ready", user: ready, company: found.company, permissions: permissionsOf(user.companyRole), features: found.features });
}
