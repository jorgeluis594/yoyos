import { verifyPassword } from "better-auth/crypto";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { UserId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { systemPrisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { Unavailable } from "@core/src/features/team/application/team-ports";

/** Against the credential account, with Better Auth's own comparison. An account without one has no right password. */
export async function checkPassword(userId: UserId, password: string): Promise<Result<boolean, Unavailable>> {
  try {
    const account = await systemPrisma.account.findFirst({ where: { userId, providerId: "credential" }, select: { password: true } });
    return ok(account?.password ? await verifyPassword({ hash: account.password, password }) : false);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "account_deletion_failed", userId, stage: "password", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "account_deletion_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to check the password" });
  }
}
