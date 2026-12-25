import { createHash, randomBytes } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { ok } from "@shared/functional";
import type { ActivateAccountDependencies } from "@core/src/features/users/application/activate-account";
import { parseActivationSecret, parsePasswordHash, parseSecretHash, type ActivationSecret, type SecretHash } from "@core/src/features/users/domain/account-activation";

export const createSecret = (): ActivationSecret => parseActivationSecret(randomBytes(32).toString("base64url"));

/** Only this is stored: a copy of the database activates no account. */
export const hashSecret = (secret: ActivationSecret): SecretHash => parseSecretHash(createHash("sha256").update(secret).digest("hex"));

/** Better Auth's own hashing, so its sign-in accepts the password. */
export const hashNewPassword: ActivateAccountDependencies<unknown>["hashPassword"] = async (password) => ok(parsePasswordHash(await hashPassword(password)));
