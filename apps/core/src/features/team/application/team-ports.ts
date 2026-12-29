import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import { managesTeam, type Member } from "@core/src/features/team/domain/team-change";
import type { Invitation, InvitationEmail } from "@core/src/features/team/domain/invitation";
import type { MemberPlaces, TeamCatalog } from "@core/src/features/team/domain/member-places";

export type TeamAccess = Readonly<{ companyId: CompanyId; userId: UserId }>;
export type Unavailable = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
export type PermissionDenied = Readonly<{ code: "PERMISSION_DENIED"; message: string }>;
/** `closing`: its last administrator deleted it and the worker is deleting its data. */
export type LockedCompany = Readonly<{ name: string; closing: boolean }>;

/** One transaction in the company's tenant: a failed result rolls everything back. */
export type TeamTransaction = <T, E extends Readonly<{ code: string; message: string }>>(companyId: CompanyId, work: () => Promise<Result<T, E>>) => Promise<Result<T, E | Unavailable>>;

/**
 * `team_changes` lets the business's sales go on. `closing` waits for them and holds new ones: the deletion of a business
 * changes a unique key of `Company`, and taking the weaker lock first would deadlock with a sale in flight.
 */
export type CompanyLock = "team_changes" | "closing";

export type ActorDependencies = Readonly<{
  lockCompany: (companyId: CompanyId, lock?: CompanyLock) => Promise<Result<LockedCompany | null, Unavailable>>;
  findMembers: (companyId: CompanyId) => Promise<Result<readonly Member[], Unavailable>>;
}>;

export type TeamPlaces = Readonly<{ catalog: TeamCatalog; assignments: ReadonlyMap<UserId, MemberPlaces> }>;

export type PlaceDependencies = Readonly<{
  /** The places of the business and who has which. */
  readPlaces: (companyId: CompanyId) => Promise<Result<TeamPlaces, Unavailable>>;
}>;
export type ReplaceAssignments = (companyId: CompanyId, userId: UserId, places: MemberPlaces) => Promise<Result<null, Unavailable>>;

export type SendInvitation = (input: Readonly<{ invitation: Invitation; companyName: string; language: "es" | "pt" }>) => Promise<Result<unknown, Readonly<{ code: string; message: string }>>>;

export type InvitationSlotDependencies = Readonly<{
  /** Takes one of the company's invitation emails of the day; false when none is left. */
  takeEmailSlot: (companyId: CompanyId) => boolean;
  sendInvitation: SendInvitation;
  clock: () => Date;
  invitationDays: number;
}>;

/**
 * Every team change starts here: changes of one company wait for each other, and the actor is checked again under that
 * lock, not from the access the request loaded.
 */
export async function lockTeam(access: TeamAccess, deps: ActorDependencies):
  Promise<Result<Readonly<{ company: LockedCompany; members: readonly Member[] }>, Unavailable | PermissionDenied>> {
  const company = await deps.lockCompany(access.companyId);
  if (!company.success) return company;
  if (!company.data) return err({ code: "PERMISSION_DENIED", message: "Company not found" });
  const members = await deps.findMembers(access.companyId);
  if (!members.success) return members;
  const actor = members.data.find((member) => member.id === access.userId);
  if (!actor || !managesTeam(actor)) return err({ code: "PERMISSION_DENIED", message: "The person no longer manages the team" });
  return ok({ company: company.data, members: members.data });
}

export const findByEmail = (members: readonly Member[], email: InvitationEmail) => members.find((member) => member.email.trim().toLowerCase() === email);
