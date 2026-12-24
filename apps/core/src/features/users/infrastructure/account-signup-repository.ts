import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { UserId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { systemPrisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { EmailAddress } from "@core/src/features/users/application/account-links";
import type { SignUpAccountDependencies, SignupAccount, SignupWrites, Unavailable } from "@core/src/features/users/application/sign-up-account";
import { parseSignupId } from "@core/src/features/users/domain/account-activation";

const accountSchema = z.object({ id: z.string().min(1), emailVerified: z.boolean() });

function failure(event: string, cause: unknown): Result<never, Unavailable> {
  if (!(cause instanceof z.ZodError) && !isPersistenceFailure(cause)) throw cause;
  log.error({ event, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, event);
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Accounts unavailable" });
}

/** Counts one request of the day in a single statement, so simultaneous requests never pass the limit. Only today and the previous day are kept. */
export const takeDailySlot: SignUpAccountDependencies["takeDailySlot"] = async (day, limit) => {
  try {
    return ok(await systemPrisma.$transaction(async (tx) => {
      const taken = await tx.$queryRaw<unknown[]>(Prisma.sql`INSERT INTO "AccountSignupDay" ("day", "requests") VALUES (${day}::date, 1)
        ON CONFLICT ("day") DO UPDATE SET "requests" = "AccountSignupDay"."requests" + 1 WHERE "AccountSignupDay"."requests" < ${limit}
        RETURNING "requests"`);
      await tx.$executeRaw(Prisma.sql`DELETE FROM "AccountSignupDay" WHERE "day" < ${day}::date - 1`);
      return taken.length > 0;
    }));
  } catch (cause) { return failure("unable_to_take_signup_slot", cause); }
};

function signupWrites(tx: Prisma.TransactionClient, userId: UserId): SignupWrites {
  return {
    // Through the Prisma client, which keeps "updatedAt".
    replaceName: async (name) => { await tx.user.update({ where: { id: userId }, data: { name } }); return ok(null); },
    discardPassword: async () => { await tx.account.deleteMany({ where: { userId, providerId: "credential" } }); return ok(null); },
    saveSignup: async ({ secretHash, expiresAt, storeName }) => {
      // The caller holds the lock of the user's row, so two signups of one account never race here.
      const saved = await tx.accountSignup.upsert({ where: { userId }, select: { id: true },
        create: { id: randomUUID(), userId, secretHash, expiresAt, storeName: storeName ?? null },
        update: { secretHash, expiresAt, ...storeName === undefined ? {} : { storeName } } });
      return ok(parseSignupId(saved.id));
    },
  };
}

class Rollback extends Error {
  constructor(readonly failed: Result<never, Unavailable>) { super("Rollback requested by failed Result"); }
}

export async function withSignupAccount<T>(email: EmailAddress, work: (account: SignupAccount, writes: SignupWrites) => Promise<Result<T, Unavailable>>): Promise<Result<T, Unavailable>> {
  try {
    return await systemPrisma.$transaction(async (tx) => {
      await tx.user.createMany({ data: [{ id: randomUUID(), email, name: "", emailVerified: false }], skipDuplicates: true });
      const rows = await tx.$queryRaw<unknown[]>(Prisma.sql`SELECT "id", "emailVerified" FROM "user" WHERE "email" = ${email} FOR UPDATE`);
      const row = accountSchema.parse(rows[0]);
      const userId = row.id as UserId;
      const result = await work({ userId, emailVerified: row.emailVerified }, signupWrites(tx, userId));
      if (!result.success) throw new Rollback(result);
      return result;
    });
  } catch (cause) {
    return cause instanceof Rollback ? cause.failed : failure("unable_to_sign_up_account", cause);
  }
}
