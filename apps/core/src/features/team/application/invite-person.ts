import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import type { Role } from "@core/src/features/users";
import type { Member } from "@core/src/features/team/domain/team-change";
import { invitationExpiry, parseInvitationEmail, type InvalidEmailError, type Invitation, type InvitationEmail } from "@core/src/features/team/domain/invitation";
import { placesFor, type MemberPlaces, type PlacesError } from "@core/src/features/team/domain/member-places";
import { findByEmail, lockTeam, type ActorDependencies, type PlaceDependencies, type InvitationSlotDependencies, type PermissionDenied, type TeamAccess, type TeamTransaction, type Unavailable } from "@core/src/features/team/application/team-ports";

export type InviteOutcome =
  | Readonly<{ status: "invited"; invitation: Invitation; emailSent: boolean }>
  | Readonly<{ status: "already_in_team"; member: Member }>;
export type InvitationLimitReached = Readonly<{ code: "INVITATION_LIMIT_REACHED"; message: string }>;
export type InvitePersonError = InvalidEmailError | InvitationLimitReached | PlacesError | PermissionDenied | Unavailable;

export type InvitePersonDependencies = ActorDependencies & InvitationSlotDependencies & PlaceDependencies & Readonly<{
  transaction: TeamTransaction;
  /** One row per company and email: inviting again replaces role, sender and dates. */
  saveInvitation: (companyId: CompanyId, invitation: Readonly<{ email: InvitationEmail; role: Role; invitedByUserId: UserId; expiresAt: Date; sentAt: Date }> & MemberPlaces) => Promise<Result<Invitation, Unavailable>>;
}>;

type Saved = Readonly<{ member: Member }> | Readonly<{ invitation: Invitation; companyName: string }>;

/** An address that belongs to another company takes the same path: it is never looked up, so inviting reveals nothing. */
export async function invitePerson(input: Readonly<{ email: string; role: Role; language: "es" | "pt"; enabled: boolean }> & MemberPlaces, access: TeamAccess, deps: InvitePersonDependencies):
  Promise<Result<InviteOutcome, InvitePersonError>> {
  const email = parseInvitationEmail(input.email);
  if (!email.success) return email;
  const saved = await deps.transaction(access.companyId, async (): Promise<Result<Saved, InvitationLimitReached | PlacesError | PermissionDenied | Unavailable>> => {
    const team = await lockTeam(access, deps);
    if (!team.success) return team;
    const member = findByEmail(team.data.members, email.data);
    if (member) return ok({ member });
    const stored = await deps.readPlaces(access.companyId);
    if (!stored.success) return stored;
    const places = placesFor({ role: input.role, requested: input, current: null, enabled: input.enabled, catalog: stored.data.catalog });
    if (!places.success) return places;
    if (!deps.takeEmailSlot(access.companyId)) return err({ code: "INVITATION_LIMIT_REACHED", message: "Daily invitation limit reached" });
    const sentAt = deps.clock();
    const invitation = await deps.saveInvitation(access.companyId, { email: email.data, role: input.role, invitedByUserId: access.userId, expiresAt: invitationExpiry(sentAt, deps.invitationDays), sentAt, ...places.data });
    return invitation.success ? ok({ invitation: invitation.data, companyName: team.data.company.name }) : invitation;
  });
  if (!saved.success) return saved;
  if ("member" in saved.data) return ok({ status: "already_in_team", member: saved.data.member });
  // After commit: no network call runs with the company locked. A failure leaves the invitation pending.
  const sent = await deps.sendInvitation({ invitation: saved.data.invitation, companyName: saved.data.companyName, language: input.language });
  return ok({ status: "invited", invitation: saved.data.invitation, emailSent: sent.success });
}
