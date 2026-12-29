import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { UserId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { systemPrisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { Unavailable } from "@core/src/features/team/application/team-ports";

/** An emptied row is a deleted account. */
export async function accountExists(userId: UserId): Promise<Result<boolean, Unavailable>> {
  try {
    return ok((await systemPrisma.user.count({ where: { id: userId, deletedAt: null } })) > 0);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "account_deletion_failed", userId, stage: "check", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "account_deletion_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to check the account" });
  }
}
