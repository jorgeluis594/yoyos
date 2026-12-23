import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import type { Country } from "@shared/country";
import type { Member } from "@core/src/features/team/domain/team-change";
import { isExpired, type Invitation } from "@core/src/features/team/domain/invitation";
import type { TeamAccess, TeamTransaction, Unavailable } from "@core/src/features/team/application/team-ports";

export type TeamView = Readonly<{
  members: readonly (Member & Readonly<{ isSelf: boolean; hasAssistants: boolean }>)[];
  invitations: readonly (Invitation & Readonly<{ expired: boolean }>)[];
  paymentReaderOffered: boolean;
}>;

export type LoadTeamDependencies = Readonly<{
  transaction: TeamTransaction;
  findMembers: (companyId: CompanyId) => Promise<Result<readonly Member[], Unavailable>>;
  findInvitations: (companyId: CompanyId) => Promise<Result<readonly Invitation[], Unavailable>>;
  findAccountsWithAssistants: (companyId: CompanyId) => Promise<Result<ReadonlySet<UserId>, Unavailable>>;
  offersPaymentReader: (country: Country) => boolean;
  clock: () => Date;
}>;

/** Active people first, then by name. */
const byPresence = (left: Member, right: Member) => Number(right.active) - Number(left.active) || left.name.localeCompare(right.name);

export function loadTeam(input: Readonly<{ country: Country }>, access: TeamAccess, deps: LoadTeamDependencies): Promise<Result<TeamView, Unavailable>> {
  return deps.transaction(access.companyId, async (): Promise<Result<TeamView, Unavailable>> => {
    const members = await deps.findMembers(access.companyId);
    if (!members.success) return members;
    const invitations = await deps.findInvitations(access.companyId);
    if (!invitations.success) return invitations;
    const connected = await deps.findAccountsWithAssistants(access.companyId);
    if (!connected.success) return connected;
    const now = deps.clock();
    return ok({
      members: [...members.data].sort(byPresence).map((member) => ({ ...member, isSelf: member.id === access.userId, hasAssistants: connected.data.has(member.id) })),
      invitations: invitations.data.map((invitation) => ({ ...invitation, expired: isExpired(invitation, now) })),
      paymentReaderOffered: deps.offersPaymentReader(input.country),
    });
  });
}
