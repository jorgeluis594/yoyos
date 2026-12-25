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
import type { ActivationWrites } from "@core/src/features/users/application/activate-account";
import { parseAccountName, parseSecretHash, parseSignupId, type ActivationRecord, type SignupId } from "@core/src/features/users/domain/account-activation";

const accountSchema = z.object({ id: z.string().min(1), emailVerified: z.boolean() });
const activationSchema = z.object({
  storeName: z.string().nullable(),
  secretHash: z.string(),
  expiresAt: z.date(),
  user: z.object({ id: z.string().min(1), email: z.string().min(1), name: z.string(), emailVerified: z.boolean(), accounts: z.array(z.unknown()) }),
});

function failure(event: string, cause: unknown): Result<never, Unavailable> {
  if (!(cause instanceof z.ZodError) && !isPersistenceFailure(cause)) throw cause;
  log.error({ event, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, event);
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Accounts unavailable" });
}

/** Counts one request of the day in a single statement, so simultaneous requests never pass the limit. Only today and the previous day are kept. */
export const takeDailySlot: SignUpAccountDependencies["takeDailySlot"] = async (day, limit) => {
  try {
    // One statement, so no connection is held between the count and the cleanup.
    const taken = await systemPrisma.$queryRaw<unknown[]>(Prisma.sql`WITH "old" AS (DELETE FROM "AccountSignupDay" WHERE "day" < ${day}::date - 1)
      INSERT INTO "AccountSignupDay" ("day", "requests") VALUES (${day}::date, 1)
      ON CONFLICT ("day") DO UPDATE SET "requests" = "AccountSignupDay"."requests" + 1 WHERE "AccountSignupDay"."requests" < ${limit}
      RETURNING "requests"`);
    return ok(taken.length > 0);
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

/** The signup with its account and whether that account has a password. */
async function readActivation(client: Prisma.TransactionClient, id: SignupId): Promise<ActivationRecord | null> {
  const row = await client.accountSignup.findUnique({ where: { id }, select: { storeName: true, secretHash: true, expiresAt: true,
    user: { select: { id: true, email: true, name: true, emailVerified: true,
      accounts: { where: { providerId: "credential", password: { not: null } }, select: { id: true }, take: 1 } } } } });
  if (row === null) return null;
  const { user, storeName, secretHash, expiresAt } = activationSchema.parse(row);
  const store = storeName === null ? null : parseAccountName(storeName);
  if (store && !store.success) throw new z.ZodError([{ code: "custom", path: ["storeName"], message: store.error.message }]);
  return { userId: user.id as UserId, email: user.email, name: user.name, emailVerified: user.emailVerified,
    hasPassword: user.accounts.length > 0, storeName: store?.data ?? null, secretHash: parseSecretHash(secretHash), expiresAt };
}

export async function findActivation(id: SignupId): Promise<Result<ActivationRecord | null, Unavailable>> {
  try {
    return ok(await readActivation(systemPrisma, id));
  } catch (cause) { return failure("unable_to_read_activation", cause); }
}

function activationWrites(tx: Prisma.TransactionClient, userId: UserId): ActivationWrites {
  return {
    // Through the Prisma client: "updatedAt" of the credential is read as the date of the last password change.
    activate: async ({ passwordHash, name }) => {
      await tx.user.update({ where: { id: userId }, data: { emailVerified: true, ...name === undefined ? {} : { name } } });
      const updated = await tx.account.updateMany({ where: { userId, providerId: "credential" }, data: { password: passwordHash } });
      if (updated.count === 0) await tx.account.create({ data: { id: randomUUID(), userId, accountId: userId, providerId: "credential", password: passwordHash } });
      await tx.accountSignup.update({ where: { userId }, data: { storeName: null } });
      return ok(null);
    },
  };
}

/** Locks the account's row, the same one a signup locks first, and reads the record under that lock. */
export async function withLockedActivation<T>(id: SignupId, work: (record: ActivationRecord | null, writes: ActivationWrites) => Promise<Result<T, Unavailable>>): Promise<Result<T, Unavailable>> {
  try {
    return await systemPrisma.$transaction(async (tx) => {
      const owner = await tx.accountSignup.findUnique({ where: { id }, select: { userId: true } });
      if (owner) await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "user" WHERE "id" = ${owner.userId} FOR UPDATE`);
      const record = owner ? await readActivation(tx, id) : null;
      const result = await work(record, activationWrites(tx, (owner?.userId ?? "") as UserId));
      if (!result.success) throw new Rollback(result);
      return result;
    });
  } catch (cause) {
    return cause instanceof Rollback ? cause.failed : failure("unable_to_activate_account", cause);
  }
}
