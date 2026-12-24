import { createHash, randomBytes } from "node:crypto";
import { parseActivationSecret, parseSecretHash, type ActivationSecret, type SecretHash } from "@core/src/features/users/domain/account-activation";

export const createSecret = (): ActivationSecret => parseActivationSecret(randomBytes(32).toString("base64url"));

/** Only this is stored: a copy of the database activates no account. */
export const hashSecret = (secret: ActivationSecret): SecretHash => parseSecretHash(createHash("sha256").update(secret).digest("hex"));
