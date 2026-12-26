import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import type { Role } from "@core/src/features/users";
import type { EndedConnection, RevokeClientGrant } from "@core/src/features/assistants/application/disconnect-assistant";
import { applyMemberChange, type Member, type MemberChange, type MemberChangeError } from "@core/src/features/team/domain/team-change";
import { noPlaces, placesFor, samePlaces, type MemberPlaces } from "@core/src/features/team/domain/member-places";
import type { ActorDependencies, PlaceDependencies, ReplaceAssignments, TeamAccess, TeamTransaction, Unavailable } from "@core/src/features/team/application/team-ports";

export type ChangeMemberDependencies = ActorDependencies & Readonly<{
  transaction: TeamTransaction;
  saveMember: (companyId: CompanyId, member: Member) => Promise<Result<null, Unavailable>>;
  /** Deletes the person's assistant connections inside the change's transaction. */
  endAccountConnections: (companyId: CompanyId, userId: UserId) => Promise<Result<readonly EndedConnection[], Unavailable>>;
  revokeClientGrant: RevokeClientGrant;
}>;
export type ChangeMemberAccessDependencies = ChangeMemberDependencies & PlaceDependencies & Readonly<{ replaceAssignments: ReplaceAssignments }>;

export type ChangedMember = Readonly<{ member: Member; changed: boolean; endedConnections: number; places: MemberPlaces; placesChanged: boolean }>;

type Saved = Readonly<{ member: Member; changed: boolean; ended: readonly EndedConnection[]; places: MemberPlaces; placesChanged: boolean }>;
/** Runs after the change is validated, inside its transaction; answers the places left and whether they changed. */
type PlaceStep = (before: Member, next: Member) => Promise<Result<Readonly<{ places: MemberPlaces; placesChanged: boolean }>, MemberChangeError>>;

const keepPlaces: PlaceStep = async () => ok({ places: noPlaces, placesChanged: false });

async function changeMember(memberId: UserId, change: MemberChange, access: TeamAccess, deps: ChangeMemberDependencies, placeStep: PlaceStep): Promise<Result<ChangedMember, MemberChangeError>> {
  if (memberId === access.userId) return err({ code: "OWN_ACCESS", message: "Nobody changes their own access" });
  const saved = await deps.transaction(access.companyId, async (): Promise<Result<Saved, MemberChangeError>> => {
    const company = await deps.lockCompany(access.companyId);
    if (!company.success) return company;
    const members = await deps.findMembers(access.companyId);
    if (!members.success) return members;
    const applied = applyMemberChange(members.data, access.userId, memberId, change);
    if (!applied.success) return applied;
    const { next, changed } = applied.data;
    const placed = await placeStep(members.data.find((member) => member.id === memberId)!, next);
    if (!placed.success) return placed;
    if (!changed) return ok({ member: next, changed, ended: [], ...placed.data });
    const written = await deps.saveMember(access.companyId, next);
    if (!written.success) return written;
    const ended = await deps.endAccountConnections(access.companyId, memberId);
    return ended.success ? ok({ member: next, changed, ended: ended.data, ...placed.data }) : ended;
  });
  if (!saved.success) return saved;
  // The deleted row is the authority: a failed revocation is logged by its adapter and does not undo the change.
  for (const connection of saved.data.ended) await deps.revokeClientGrant(connection);
  const { member, changed, ended, places, placesChanged } = saved.data;
  return ok({ member, changed, endedConnections: ended.length, places, placesChanged });
}

/** Saves the role and replaces the branches and warehouses; assistant connections end only when the role changes. */
export function changeMemberAccess(input: Readonly<{ memberId: UserId; role: Role; enabled: boolean }> & MemberPlaces, access: TeamAccess,
  deps: ChangeMemberAccessDependencies): Promise<Result<ChangedMember, MemberChangeError>> {
  return changeMember(input.memberId, { kind: "role", role: input.role }, access, deps, async (before, next) => {
    const stored = await deps.readPlaces(access.companyId);
    if (!stored.success) return stored;
    const current = stored.data.assignments.get(before.id) ?? noPlaces;
    const places = placesFor({ role: next.role, requested: input, current: { role: before.role, places: current }, enabled: input.enabled, catalog: stored.data.catalog });
    if (!places.success) return places;
    if (samePlaces(current, places.data)) return ok({ places: places.data, placesChanged: false });
    const written = await deps.replaceAssignments(access.companyId, before.id, places.data);
    return written.success ? ok({ places: places.data, placesChanged: true }) : written;
  });
}

export const setMemberAccess = (input: Readonly<{ memberId: UserId; active: boolean }>, access: TeamAccess, deps: ChangeMemberDependencies) =>
  changeMember(input.memberId, { kind: "access", active: input.active }, access, deps, keepPlaces);
