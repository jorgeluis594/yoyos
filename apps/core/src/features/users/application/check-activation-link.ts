import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { Unavailable } from "@core/src/features/users/application/sign-up-account";
import { activationLinkState, parseActivationToken, type ActivationRecord, type ActivationSecret, type SecretHash, type SignupId } from "@core/src/features/users/domain/account-activation";

export type ActivationLink = Readonly<{ state: "active" }> | Readonly<{ state: "unusable" }> | Readonly<{ state: "usable"; email: string; needsName: boolean }>;

export type CheckActivationLinkDependencies = Readonly<{
  findActivation: (id: SignupId) => Promise<Result<ActivationRecord | null, Unavailable>>;
  hashSecret: (secret: ActivationSecret) => SecretHash;
  clock: () => Date;
}>;

/** What a link with this secret can do on this record; a signup that does not exist can do nothing. */
export function describeLink(record: ActivationRecord | null, secretHash: SecretHash, now: Date): ActivationLink {
  if (record === null) return { state: "unusable" };
  const state = activationLinkState(record, secretHash, now);
  return state === "usable" ? { state, email: record.email, needsName: record.name.trim() === "" } : { state };
}

/** Only reads: opening a link never spends it. */
export async function checkActivationLink(input: Readonly<{ token: string }>, deps: CheckActivationLinkDependencies): Promise<Result<ActivationLink, Unavailable>> {
  const token = parseActivationToken(input.token);
  if (!token.success) return ok({ state: "unusable" });
  const found = await deps.findActivation(token.data.signupId);
  if (!found.success) return found;
  return ok(describeLink(found.data, deps.hashSecret(token.data.secret), deps.clock()));
}
