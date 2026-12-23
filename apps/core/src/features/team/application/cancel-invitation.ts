import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { InvitationId } from "@core/src/features/team/domain/invitation";
import { lockTeam, type ActorDependencies, type PermissionDenied, type TeamAccess, type TeamTransaction, type Unavailable } from "@core/src/features/team/application/team-ports";

export type CancelInvitationDependencies = ActorDependencies & Readonly<{
  transaction: TeamTransaction;
  /** Whether a row was deleted. */
  deleteInvitation: (companyId: CompanyId, id: InvitationId) => Promise<Result<boolean, Unavailable>>;
}>;

/** A missing row is success: it was already cancelled or accepted. */
export function cancelInvitation(input: Readonly<{ invitationId: InvitationId }>, access: TeamAccess, deps: CancelInvitationDependencies):
  Promise<Result<Readonly<{ cancelled: boolean }>, PermissionDenied | Unavailable>> {
  return deps.transaction(access.companyId, async (): Promise<Result<Readonly<{ cancelled: boolean }>, PermissionDenied | Unavailable>> => {
    const team = await lockTeam(access, deps);
    if (!team.success) return team;
    const deleted = await deps.deleteInvitation(access.companyId, input.invitationId);
    return deleted.success ? ok({ cancelled: deleted.data }) : deleted;
  });
}
