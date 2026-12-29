import type { UserId } from "@shared/identity";
import { managesTeam, type Member } from "@core/src/features/team";

/** A person without a business, a person of a business that continues, or the whole business. */
export type DeletionScope = "account" | "membership" | "company";

/**
 * What deleting the account of a person with a business covers. `members` are the business's people without the deleted
 * ones. Only the active administrator without another one takes the business with them.
 */
export function deletionScopeOf(userId: UserId, members: readonly Member[]): Exclude<DeletionScope, "account"> {
  const person = members.find((member) => member.id === userId);
  const another = members.some((member) => member.id !== userId && managesTeam(member));
  return person && managesTeam(person) && !another ? "company" : "membership";
}
