import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import type { Role } from "@core/src/features/users";
import type { EndedConnection, RevokeClientGrant } from "@core/src/features/assistants/application/disconnect-assistant";
import { applyMemberChange, type Member, type MemberChange, type MemberChangeError } from "@core/src/features/team/domain/team-change";
import type { ActorDependencies, TeamAccess, TeamTransaction, Unavailable } from "@core/src/features/team/application/team-ports";

export type ChangeMemberDependencies = ActorDependencies & Readonly<{
  transaction: TeamTransaction;
  saveMember: (companyId: CompanyId, member: Member) => Promise<Result<null, Unavailable>>;
  /** Deletes the person's assistant connections inside the change's transaction. */
  endAccountConnections: (companyId: CompanyId, userId: UserId) => Promise<Result<readonly EndedConnection[], Unavailable>>;
  revokeClientGrant: RevokeClientGrant;
}>;

export type ChangedMember = Readonly<{ member: Member; changed: boolean; endedConnections: number }>;

type Saved = Readonly<{ member: Member; changed: boolean; ended: readonly EndedConnection[] }>;

async function changeMember(memberId: UserId, change: MemberChange, access: TeamAccess, deps: ChangeMemberDependencies): Promise<Result<ChangedMember, MemberChangeError>> {
  if (memberId === access.userId) return err({ code: "OWN_ACCESS", message: "Nobody changes their own access" });
  const saved = await deps.transaction(access.companyId, async (): Promise<Result<Saved, MemberChangeError>> => {
    const company = await deps.lockCompany(access.companyId);
    if (!company.success) return company;
    const members = await deps.findMembers(access.companyId);
    if (!members.success) return members;
    const applied = applyMemberChange(members.data, access.userId, memberId, change);
    if (!applied.success) return applied;
    const { next, changed } = applied.data;
    if (!changed) return ok({ member: next, changed, ended: [] });
    const written = await deps.saveMember(access.companyId, next);
    if (!written.success) return written;
    const ended = await deps.endAccountConnections(access.companyId, memberId);
    return ended.success ? ok({ member: next, changed, ended: ended.data }) : ended;
  });
  if (!saved.success) return saved;
  // The deleted row is the authority: a failed revocation is logged by its adapter and does not undo the change.
  for (const connection of saved.data.ended) await deps.revokeClientGrant(connection);
  return ok({ member: saved.data.member, changed: saved.data.changed, endedConnections: saved.data.ended.length });
}

export const changeMemberRole = (input: Readonly<{ memberId: UserId; role: Role }>, access: TeamAccess, deps: ChangeMemberDependencies) =>
  changeMember(input.memberId, { kind: "role", role: input.role }, access, deps);

export const setMemberAccess = (input: Readonly<{ memberId: UserId; active: boolean }>, access: TeamAccess, deps: ChangeMemberDependencies) =>
  changeMember(input.memberId, { kind: "access", active: input.active }, access, deps);
