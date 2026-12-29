import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import type { ActorDependencies, TeamTransaction, Unavailable } from "@core/src/features/team/application/team-ports";
import { deletionScopeOf } from "@core/src/features/account-deletion/domain/deletion-scope";

export type AccountToDelete = Readonly<{ userId: UserId; name: string; email: string; company: Readonly<{ id: CompanyId; name: string }> | null }>;
/** `SOLE_ADMINISTRATOR`: nobody else manages the business, so the whole business is deleted instead. */
export type DeleteAccountError = Unavailable | Readonly<{ code: "ACCOUNT_NOT_FOUND" | "SOLE_ADMINISTRATOR"; message: string; companyId?: CompanyId }>;

export type FindAccountDependencies = Pick<ActorDependencies, "findMembers"> & Readonly<{
  findAccountByEmail: (email: string) => Promise<Result<AccountToDelete | null, Unavailable>>;
}>;
export type DeleteAccountDependencies = ActorDependencies & Readonly<{
  transaction: TeamTransaction;
  eraseAccount: (companyId: CompanyId, userId: UserId, at: Date) => Promise<Result<null, Unavailable>>;
  removePersonName: (companyId: CompanyId, userId: UserId) => Promise<Result<null, Unavailable>>;
  /** False when the account is no longer one without a business. */
  deleteLooseAccount: (userId: UserId) => Promise<Result<boolean, Unavailable>>;
  clock: () => Date;
}>;

const notFound = () => err<DeleteAccountError>({ code: "ACCOUNT_NOT_FOUND", message: "No account with that email" });
const soleAdministrator = (companyId: CompanyId) => err<DeleteAccountError>({ code: "SOLE_ADMINISTRATOR", message: "Nobody else manages the business", companyId });

/** What would be deleted, without deleting it. */
export async function findAccountToDelete(email: string, deps: FindAccountDependencies): Promise<Result<AccountToDelete, DeleteAccountError>> {
  const account = await deps.findAccountByEmail(email);
  if (!account.success) return account;
  if (!account.data) return notFound();
  const { company, userId } = account.data;
  if (!company) return ok(account.data);
  const members = await deps.findMembers(company.id);
  if (!members.success) return members;
  return deletionScopeOf(userId, members.data) === "company" ? soleAdministrator(company.id) : ok(account.data);
}

/** Deletes one person's account. The team is read again under the company's lock, in case it changed meanwhile. */
export async function deleteAccount(account: AccountToDelete, deps: DeleteAccountDependencies): Promise<Result<null, DeleteAccountError>> {
  const { userId, company } = account;
  if (!company) {
    const deleted = await deps.deleteLooseAccount(userId);
    if (!deleted.success) return deleted;
    return deleted.data ? ok(null) : notFound();
  }
  return deps.transaction(company.id, async (): Promise<Result<null, DeleteAccountError>> => {
    const locked = await deps.lockCompany(company.id);
    if (!locked.success) return locked;
    const members = await deps.findMembers(company.id);
    if (!members.success) return members;
    if (!members.data.some((member) => member.id === userId)) return notFound();
    if (deletionScopeOf(userId, members.data) === "company") return soleAdministrator(company.id);
    const erased = await deps.eraseAccount(company.id, userId, deps.clock());
    return erased.success ? deps.removePersonName(company.id, userId) : erased;
  });
}
