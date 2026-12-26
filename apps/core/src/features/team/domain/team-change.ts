import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { UserId } from "@shared/identity";
import { permissionsOf, type Role } from "@core/src/features/users";

export type Member = Readonly<{ id: UserId; name: string; email: string; role: Role; active: boolean }>;
export type MemberChange = Readonly<{ kind: "role"; role: Role }> | Readonly<{ kind: "access"; active: boolean }>;
export type MemberChangeError = Readonly<{ code: "MEMBER_NOT_FOUND" | "OWN_ACCESS" | "LAST_ADMINISTRATOR" | "PERSISTENCE_UNAVAILABLE" | "PERMISSION_DENIED" | "PLACES_REQUIRED" | "PLACE_NOT_FOUND" | "INVALID_INPUT"; message: string }>;

/** An active person who may manage the team: the administrator the business cannot be left without. */
export const managesTeam = (member: Member) => member.active && permissionsOf(member.role).includes("team.manage");

const refuse = (code: MemberChangeError["code"], message: string) => err<MemberChangeError>({ code, message });

/**
 * Whether the change may be made, over the members as they are under the company's lock. The order matters: in a mutual
 * demotion the second person reads that the store needs an administrator, not that theirs is gone.
 */
export function applyMemberChange(members: readonly Member[], actorId: UserId, memberId: UserId, change: MemberChange):
  Result<Readonly<{ next: Member; changed: boolean }>, MemberChangeError> {
  if (memberId === actorId) return refuse("OWN_ACCESS", "Nobody changes their own access");
  const member = members.find((candidate) => candidate.id === memberId);
  if (!member) return refuse("MEMBER_NOT_FOUND", "Member not found");
  const next: Member = change.kind === "role" ? { ...member, role: change.role } : { ...member, active: change.active };
  if (!members.some((candidate) => managesTeam(candidate.id === memberId ? next : candidate))) return refuse("LAST_ADMINISTRATOR", "The business needs an active administrator");
  const actor = members.find((candidate) => candidate.id === actorId);
  if (!actor || !managesTeam(actor)) return refuse("PERMISSION_DENIED", "The person no longer manages the team");
  return ok({ next, changed: next.role !== member.role || next.active !== member.active });
}
