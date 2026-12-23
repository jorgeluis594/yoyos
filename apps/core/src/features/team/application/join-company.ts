import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import type { Role } from "@core/src/features/users";
import { parseInvitationEmail, type InvitationEmail } from "@core/src/features/team/domain/invitation";
import type { ActorDependencies, TeamTransaction, Unavailable } from "@core/src/features/team/application/team-ports";
import type { Account } from "@core/src/features/team/application/list-my-invitations";

export type JoinCompanyError = Readonly<{ code: "INVITATION_UNAVAILABLE" | "ALREADY_IN_COMPANY" | "PERSISTENCE_UNAVAILABLE"; message: string }>;

export type JoinCompanyDependencies = Readonly<{
  transaction: TeamTransaction;
  lockCompany: ActorDependencies["lockCompany"];
  findAccount: (userId: UserId) => Promise<Result<Account | null, Unavailable>>;
  /** Deletes the company's unexpired invitation of this address and returns its role; null when there is none. */
  consumeInvitation: (companyId: CompanyId, email: InvitationEmail, now: Date) => Promise<Result<Role | null, Unavailable>>;
  /** Links an account that has no company; false when it already has one. */
  linkAccount: (userId: UserId, companyId: CompanyId, role: Role) => Promise<Result<boolean, Unavailable>>;
  clock: () => Date;
}>;

const unavailableInvitation = () => err<JoinCompanyError>({ code: "INVITATION_UNAVAILABLE", message: "Invitation not available" });
const alreadyInCompany = () => err<JoinCompanyError>({ code: "ALREADY_IN_COMPANY", message: "The account already belongs to a business" });

export type Joined = Readonly<{ joined: boolean; role: Role | null }>;

/** The company only selects the tenant read: what authorizes is the invitation of the account's own verified address. */
export function joinCompany(input: Readonly<{ companyId: CompanyId }>, access: Readonly<{ userId: UserId }>, deps: JoinCompanyDependencies): Promise<Result<Joined, JoinCompanyError>> {
  return deps.transaction(input.companyId, async (): Promise<Result<Joined, JoinCompanyError>> => {
    const company = await deps.lockCompany(input.companyId);
    if (!company.success) return company;
    if (!company.data) return unavailableInvitation();
    const account = await deps.findAccount(access.userId);
    if (!account.success) return account;
    if (!account.data) return unavailableInvitation();
    if (account.data.companyId === input.companyId) return ok({ joined: false, role: null });
    if (account.data.companyId !== null) return alreadyInCompany();
    const email = parseInvitationEmail(account.data.email);
    if (!account.data.emailVerified || !email.success) return unavailableInvitation();
    const role = await deps.consumeInvitation(input.companyId, email.data, deps.clock());
    if (!role.success) return role;
    if (!role.data) return unavailableInvitation();
    const linked = await deps.linkAccount(access.userId, input.companyId, role.data);
    if (!linked.success) return linked;
    // A company created or joined meanwhile: the failed result puts the invitation back.
    return linked.data ? ok({ joined: true, role: role.data }) : alreadyInCompany();
  });
}
