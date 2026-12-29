import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { Country } from "@shared/country";
import type { CompanyId, UserId } from "@shared/identity";
import type { Unavailable } from "@core/src/features/team/application/team-ports";
import type { Account } from "@core/src/features/team/application/list-my-invitations";
import type { Member } from "@core/src/features/team/domain/team-change";
import { membershipNotices, type DeletionPreview } from "@core/src/features/account-deletion/domain/deletion-preview";
import { deletionScopeOf } from "@core/src/features/account-deletion/domain/deletion-scope";

export type AccountAccess = Readonly<{ userId: UserId }>;
export type AccountNotFound = Readonly<{ code: "ACCOUNT_NOT_FOUND"; message: string }>;
export const accountNotFound = () => err<AccountNotFound>({ code: "ACCOUNT_NOT_FOUND", message: "The account no longer exists" });

export type PreviewAccountDeletionDependencies = Readonly<{
  findAccount: (userId: UserId) => Promise<Result<Account | null, Unavailable>>;
  findCompany: (companyId: CompanyId) => Promise<Result<Readonly<{ name: string; country: Country }> | null, Unavailable>>;
  findMembers: (companyId: CompanyId) => Promise<Result<readonly Member[], Unavailable>>;
  findAccountsWithAssistants: (companyId: CompanyId) => Promise<Result<ReadonlySet<UserId>, Unavailable>>;
  countTaxDocuments: (companyId: CompanyId) => Promise<Result<Readonly<{ any: boolean; unconfirmed: number }>, Unavailable>>;
  offersPaymentReader: (country: Country) => boolean;
}>;

export async function previewAccountDeletion(access: AccountAccess, deps: PreviewAccountDeletionDependencies):
  Promise<Result<DeletionPreview, Unavailable | AccountNotFound>> {
  const account = await deps.findAccount(access.userId);
  if (!account.success) return account;
  if (!account.data) return accountNotFound();
  const { email, companyId } = account.data;
  if (!companyId) return ok({ scope: "account", email });
  const [company, members] = await Promise.all([deps.findCompany(companyId), deps.findMembers(companyId)]);
  if (!company.success) return company;
  if (!members.success) return members;
  const person = members.data.find((member) => member.id === access.userId);
  if (!company.data || !person) return accountNotFound();
  const companyName = company.data.name;
  if (deletionScopeOf(access.userId, members.data) === "company") {
    const taxDocuments = await deps.countTaxDocuments(companyId);
    if (!taxDocuments.success) return taxDocuments;
    return ok({ scope: "company", email, companyName, otherPeople: members.data.length > 1, taxDocuments: taxDocuments.data });
  }
  const assistants = person.active ? await deps.findAccountsWithAssistants(companyId) : ok(new Set<UserId>());
  if (!assistants.success) return assistants;
  const notices = membershipNotices(person, company.data, { hasAssistants: assistants.data.has(access.userId), offersPaymentReader: deps.offersPaymentReader });
  return ok({ scope: "membership", email, companyName, ...notices });
}
