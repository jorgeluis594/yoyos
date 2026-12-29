import { map } from "@shared/functional";
import type { Result } from "@shared/result";
import type { UserId } from "@shared/identity";
import type { Unavailable } from "@core/src/features/team/application/team-ports";

/** Without a session: an app that lost the answer asks whether the account it tried to delete is still there. */
export async function checkAccountDeletion(input: Readonly<{ userId: UserId }>,
  deps: Readonly<{ accountExists: (userId: UserId) => Promise<Result<boolean, Unavailable>> }>): Promise<Result<Readonly<{ exists: boolean }>, Unavailable>> {
  return map(await deps.accountExists(input.userId), (exists) => ({ exists }));
}
