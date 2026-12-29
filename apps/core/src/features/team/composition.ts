import { err } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import type { Country } from "@shared/country";
import { log } from "@core/src/shared/infrastructure/logger";
import { withinTransaction, withTenantIsolation, type TransactionOptions } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { createFixedWindowLimiter } from "@core/src/shared/infrastructure/fixed-window-limiter";
import { sendEmail } from "@core/src/shared/emails/composition";
import { branches } from "@core/src/features/branches/composition";
import { accountAssistantConnections } from "@core/src/features/assistants/composition";
import { offersPaymentReader } from "@core/src/features/wallet-payments/composition";
import type { Role } from "@core/src/features/users";
import { loadTeam } from "@core/src/features/team/application/load-team";
import { invitePerson } from "@core/src/features/team/application/invite-person";
import { resendInvitation } from "@core/src/features/team/application/resend-invitation";
import { cancelInvitation } from "@core/src/features/team/application/cancel-invitation";
import { changeMemberAccess, setMemberAccess, type ChangedMember } from "@core/src/features/team/application/change-member";
import { joinCompany } from "@core/src/features/team/application/join-company";
import { listMyInvitations } from "@core/src/features/team/application/list-my-invitations";
import type { MemberPlaces } from "@core/src/features/team/domain/member-places";
import type { TeamAccess, TeamTransaction } from "@core/src/features/team/application/team-ports";
import type { InvitationId } from "@core/src/features/team/domain/invitation";
import type { MemberChangeError } from "@core/src/features/team/domain/team-change";
import * as team from "@core/src/features/team/infrastructure/team-repository";
import * as invitations from "@core/src/features/team/infrastructure/invitation-repository";
import { createSendInvitation } from "@core/src/features/team/infrastructure/emails/invitation-email";
import { teamConfig } from "@core/src/features/team/infrastructure/team-config";

const transactionWith = (options: TransactionOptions): TeamTransaction => async (companyId, work) => {
  try {
    return await withTenantIsolation(companyId, () => withinTransaction(work, options));
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_change_team", companyId, err: cause }, "unable_to_change_team");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Team unavailable" });
  }
};
const transaction = transactionWith({});

/** The people of a business and the lock their changes wait on, for other features that change who is in it. */
export const companyMembership = { transaction: transactionWith, lockCompany: team.lockCompany, findMembers: team.findMembers, findAccount: team.findAccount };

// Per process: a deploy starts the day's count again.
const emailsOfTheDay = createFixedWindowLimiter(teamConfig.invitationEmailsPerDay, 24 * 60 * 60 * 1000, Date.now,
  (companyId) => log.warn({ event: "team_invitation_limit_reached", companyId }, "team_invitation_limit_reached"));

const clock = () => new Date();
const places = { readPlaces: branches.readTeamPlaces, replaceAssignments: branches.replaceAssignments };
const actor = { transaction, lockCompany: team.lockCompany, findMembers: team.findMembers };
const sending = {
  ...actor,
  readPlaces: places.readPlaces,
  takeEmailSlot: (companyId: CompanyId) => emailsOfTheDay(companyId).allowed,
  sendInvitation: createSendInvitation(sendEmail, process.env.BETTER_AUTH_URL ?? "http://localhost:3000"),
  clock,
  invitationDays: teamConfig.invitationDays,
};
const changes = {
  ...actor,
  saveMember: team.saveMember,
  endAccountConnections: (companyId: CompanyId, userId: UserId) => accountAssistantConnections.end(companyId, userId, "access_changed"),
  revokeClientGrant: accountAssistantConnections.revokeClientGrant,
};

function logSaved(access: TeamAccess, result: Readonly<{ invitation: { id: string; role: Role }; emailSent: boolean }>, resent: boolean) {
  log.info({ event: "team_invitation_saved", companyId: access.companyId, invitationId: result.invitation.id, role: result.invitation.role, resent, emailSent: result.emailSent }, "team_invitation_saved");
}

function logged(access: TeamAccess, result: Result<ChangedMember, MemberChangeError>) {
  if (result.success && result.data.placesChanged) log.info({ event: "member_places_changed", companyId: access.companyId, userId: access.userId,
    memberId: result.data.member.id, branchCount: result.data.places.branchIds.length, warehouseCount: result.data.places.warehouseIds.length }, "member_places_changed");
  if (result.success && result.data.changed) log.info({ event: "team_member_changed", companyId: access.companyId, userId: result.data.member.id, actorUserId: access.userId,
    role: result.data.member.role, active: result.data.member.active, endedConnections: result.data.endedConnections }, "team_member_changed");
  return result;
}

/** The administrator's operations; the route has already asked for `team.manage`. */
export const companyTeam = {
  load: (input: Readonly<{ country: Country; enabled: boolean }>, access: TeamAccess) => loadTeam(input, access, { transaction, findMembers: team.findMembers, findInvitations: invitations.findInvitations,
    findAccountsWithAssistants: accountAssistantConnections.findAccounts, readPlaces: places.readPlaces, offersPaymentReader, clock }),
  async invite(input: Readonly<{ email: string; role: Role; language: "es" | "pt"; enabled: boolean }> & MemberPlaces, access: TeamAccess) {
    const result = await invitePerson(input, access, { ...sending, saveInvitation: invitations.saveInvitation });
    if (result.success && result.data.status === "invited") logSaved(access, result.data, false);
    return result;
  },
  async resend(invitationId: InvitationId, language: "es" | "pt", access: TeamAccess) {
    const result = await resendInvitation({ invitationId, language }, access, { ...sending, findInvitation: invitations.findInvitation, renewInvitation: invitations.renewInvitation });
    if (result.success) logSaved(access, result.data, true);
    return result;
  },
  async cancel(invitationId: InvitationId, access: TeamAccess) {
    const result = await cancelInvitation({ invitationId }, access, { ...actor, deleteInvitation: invitations.deleteInvitation });
    if (result.success && result.data.cancelled) log.info({ event: "team_invitation_cancelled", companyId: access.companyId, invitationId }, "team_invitation_cancelled");
    return result;
  },
  changeAccess: async (input: Readonly<{ memberId: UserId; role: Role; enabled: boolean }> & MemberPlaces, access: TeamAccess) =>
    logged(access, await changeMemberAccess(input, access, { ...changes, ...places })),
  setAccess: async (memberId: UserId, active: boolean, access: TeamAccess) => logged(access, await setMemberAccess({ memberId, active }, access, changes)),
};

/** What a verified account without company does with the invitations of its own address. */
export const myInvitations = {
  list: (userId: UserId) => listMyInvitations({ userId }, { findAccount: team.findAccount, findReceivedInvitations: invitations.findReceivedInvitations, findCompanyName: team.findCompanyName }),
  async join(companyId: CompanyId, userId: UserId) {
    const result = await joinCompany({ companyId }, { userId }, { transaction, lockCompany: team.lockCompany, findAccount: team.findAccount,
      consumeInvitation: invitations.consumeInvitation, linkAccount: team.linkAccount, ...places, clock });
    if (result.success && result.data.joined) log.info({ event: "team_member_joined", companyId, userId, role: result.data.role }, "team_member_joined");
    return result;
  },
};

/** For the pages that offer the invitation in place of creating a company. */
export const accountInvitations = (userId: UserId) => invitations.findReceivedInvitations(userId);
