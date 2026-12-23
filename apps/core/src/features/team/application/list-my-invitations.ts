import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import type { ReceivedInvitation } from "@core/src/features/team/domain/invitation";
import type { Unavailable } from "@core/src/features/team/application/team-ports";

export type Account = Readonly<{ email: string; emailVerified: boolean; companyId: CompanyId | null }>;
export type MyInvitations = Readonly<{ email: string; currentCompanyName: string | null; invitations: readonly ReceivedInvitation[] }>;

export type ListMyInvitationsDependencies = Readonly<{
  findAccount: (userId: UserId) => Promise<Result<Account | null, Unavailable>>;
  /** The valid invitations of the account's own verified address. */
  findReceivedInvitations: (userId: UserId) => Promise<Result<readonly ReceivedInvitation[], Unavailable>>;
  findCompanyName: (companyId: CompanyId) => Promise<Result<string | null, Unavailable>>;
}>;

export async function listMyInvitations(access: Readonly<{ userId: UserId }>, deps: ListMyInvitationsDependencies): Promise<Result<MyInvitations, Unavailable>> {
  const account = await deps.findAccount(access.userId);
  if (!account.success) return account;
  if (!account.data) return { success: false, error: { code: "PERSISTENCE_UNAVAILABLE", message: "Account not found" } };
  const received = await deps.findReceivedInvitations(access.userId);
  if (!received.success) return received;
  const own = account.data.companyId;
  const name = own ? await deps.findCompanyName(own) : ok(null);
  if (!name.success) return name;
  return ok({
    email: account.data.email,
    currentCompanyName: name.data,
    invitations: received.data.filter((invitation) => invitation.companyId !== own).sort((left, right) => right.sentAt.getTime() - left.sentAt.getTime()),
  });
}
