import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { invitationExpiry, type Invitation, type InvitationId } from "@core/src/features/team/domain/invitation";
import { lockTeam, type ActorDependencies, type InvitationSlotDependencies, type PermissionDenied, type TeamAccess, type TeamTransaction, type Unavailable } from "@core/src/features/team/application/team-ports";
import type { InvitationLimitReached } from "@core/src/features/team/application/invite-person";

export type InvitationNotFound = Readonly<{ code: "INVITATION_NOT_FOUND"; message: string }>;
export type ResendInvitationError = InvitationNotFound | InvitationLimitReached | PermissionDenied | Unavailable;

export type ResendInvitationDependencies = ActorDependencies & InvitationSlotDependencies & Readonly<{
  transaction: TeamTransaction;
  findInvitation: (companyId: CompanyId, id: InvitationId) => Promise<Result<Invitation | null, Unavailable>>;
  renewInvitation: (companyId: CompanyId, id: InvitationId, dates: Readonly<{ expiresAt: Date; sentAt: Date }>) => Promise<Result<Invitation, Unavailable>>;
}>;

export async function resendInvitation(input: Readonly<{ invitationId: InvitationId; language: "es" | "pt" }>, access: TeamAccess, deps: ResendInvitationDependencies):
  Promise<Result<Readonly<{ invitation: Invitation; emailSent: boolean }>, ResendInvitationError>> {
  const renewed = await deps.transaction(access.companyId, async (): Promise<Result<Readonly<{ invitation: Invitation; companyName: string }>, ResendInvitationError>> => {
    const team = await lockTeam(access, deps);
    if (!team.success) return team;
    const found = await deps.findInvitation(access.companyId, input.invitationId);
    if (!found.success) return found;
    if (!found.data) return err({ code: "INVITATION_NOT_FOUND", message: "Invitation not found" });
    if (!deps.takeEmailSlot(access.companyId)) return err({ code: "INVITATION_LIMIT_REACHED", message: "Daily invitation limit reached" });
    const sentAt = deps.clock();
    const invitation = await deps.renewInvitation(access.companyId, input.invitationId, { expiresAt: invitationExpiry(sentAt, deps.invitationDays), sentAt });
    return invitation.success ? ok({ invitation: invitation.data, companyName: team.data.company.name }) : invitation;
  });
  if (!renewed.success) return renewed;
  const sent = await deps.sendInvitation({ invitation: renewed.data.invitation, companyName: renewed.data.companyName, language: input.language });
  return ok({ invitation: renewed.data.invitation, emailSent: sent.success });
}
