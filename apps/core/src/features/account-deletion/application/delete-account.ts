import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import type { ActorDependencies, TeamTransaction, Unavailable } from "@core/src/features/team/application/team-ports";
import type { Account } from "@core/src/features/team/application/list-my-invitations";
import { deletionScopeOf, type DeletionScope } from "@core/src/features/account-deletion/domain/deletion-scope";
import { accountNotFound, type AccountAccess } from "@core/src/features/account-deletion/application/preview-account-deletion";

export type DeleteAccountInput = Readonly<{ password: string; scope: DeletionScope }>;
export type DeleteAccountError = Unavailable | Readonly<{ code: "ACCOUNT_NOT_FOUND" | "PASSWORD_INCORRECT" | "TOO_MANY_ATTEMPTS" | "DELETION_SCOPE_CHANGED"; message: string }>;
export type DeleteAccountDependencies = ActorDependencies & Readonly<{
  takeAttempt: (userId: UserId) => boolean;
  checkPassword: (userId: UserId, password: string) => Promise<Result<boolean, Unavailable>>;
  findAccount: (userId: UserId) => Promise<Result<Account | null, Unavailable>>;
  /** False when the account is no longer one without a business. */
  deleteLooseAccount: (userId: UserId) => Promise<Result<boolean, Unavailable>>;
  transaction: TeamTransaction;
  eraseAccounts: (companyId: CompanyId, userIds: readonly UserId[], at: Date) => Promise<Result<null, Unavailable>>;
  removePersonName: (companyId: CompanyId, userId: UserId) => Promise<Result<null, Unavailable>>;
  closeCompany: (companyId: CompanyId, at: Date) => Promise<Result<null, Unavailable>>;
  clock: () => Date;
}>;
export type DeletedAccount = Readonly<{ deleted: DeletionScope; companyId: CompanyId | null; accounts: number }>;

const refuse = (code: DeleteAccountError["code"], message: string) => err<DeleteAccountError>({ code, message });
const scopeChanged = () => refuse("DELETION_SCOPE_CHANGED", "What the deletion covers changed");

/**
 * One transaction under the company's lock. What the person saw (`scope`) is computed again there, so nothing is erased
 * that they were not told about.
 */
function deleteFromCompany(companyId: CompanyId, scope: DeletionScope, userId: UserId, deps: DeleteAccountDependencies):
  Promise<Result<DeletedAccount, DeleteAccountError>> {
  return deps.transaction(companyId, async (): Promise<Result<DeletedAccount, DeleteAccountError>> => {
    const company = await deps.lockCompany(companyId, scope === "company" ? "closing" : "team_changes");
    if (!company.success) return company;
    if (!company.data || company.data.closing) return accountNotFound();
    const members = await deps.findMembers(companyId);
    if (!members.success) return members;
    if (!members.data.some((member) => member.id === userId)) return accountNotFound();
    if (deletionScopeOf(userId, members.data) !== scope) return scopeChanged();
    const at = deps.clock();
    const erased = scope === "company" ? members.data.map((member) => member.id) : [userId];
    const erasing = await deps.eraseAccounts(companyId, erased, at);
    if (!erasing.success) return erasing;
    // Last, just before the commit: the lock also holds back new sales.
    const closing = scope === "company" ? await deps.closeCompany(companyId, at) : await deps.removePersonName(companyId, userId);
    return closing.success ? ok({ deleted: scope, companyId, accounts: erased.length }) : closing;
  });
}

export async function deleteAccount(input: DeleteAccountInput, access: AccountAccess, deps: DeleteAccountDependencies):
  Promise<Result<DeletedAccount, DeleteAccountError>> {
  if (!deps.takeAttempt(access.userId)) return refuse("TOO_MANY_ATTEMPTS", "Too many attempts");
  // Outside any transaction: hashing is slow.
  const password = await deps.checkPassword(access.userId, input.password);
  if (!password.success) return password;
  // Read after the check: an account deleted meanwhile has no password left, and is not a wrong one.
  const account = await deps.findAccount(access.userId);
  if (!account.success) return account;
  if (!account.data) return accountNotFound();
  if (!password.data) return refuse("PASSWORD_INCORRECT", "Wrong password");
  const { companyId } = account.data;
  if (companyId) return deleteFromCompany(companyId, input.scope, access.userId, deps);
  if (input.scope !== "account") return scopeChanged();
  const deleted = await deps.deleteLooseAccount(access.userId);
  if (!deleted.success) return deleted;
  return deleted.data ? ok({ deleted: "account", companyId: null, accounts: 1 }) : scopeChanged();
}
