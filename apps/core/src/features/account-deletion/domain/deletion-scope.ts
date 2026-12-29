import type { UserId } from "@shared/identity";
import { managesTeam, type Member } from "@core/src/features/team";

/**
 * What deleting the account of a person with a business covers. `members` are the business's people without the deleted
 * ones. Only the active administrator without another one takes the business with them.
 */
export function deletionScopeOf(userId: UserId, members: readonly Member[]): "membership" | "company" {
  const person = members.find((member) => member.id === userId);
  const another = members.some((member) => member.id !== userId && managesTeam(member));
  return person && managesTeam(person) && !another ? "company" : "membership";
}
