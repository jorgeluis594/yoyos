import type { Country } from "@shared/country";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { UserId } from "@shared/identity";
import type { Unavailable } from "@core/src/features/users/application/sign-up-account";
import { describeLink } from "@core/src/features/users/application/check-activation-link";
import { parseAccountName, parseActivationToken, parseNewPassword, type AccountName, type ActivationRecord, type ActivationSecret, type NewPassword,
  type PasswordHash, type SecretHash, type SignupId } from "@core/src/features/users/domain/account-activation";

export type ActivateAccountInput = Readonly<{ token: string; password: string; name?: string }>;
export type ActivateAccountOutcome<Session> = Readonly<{ status: "activated"; session: Session }> | Readonly<{ status: "already_active" }> | Readonly<{ status: "unusable" }>;
export type InvalidField = "password" | "name";
export type ActivateAccountError = Unavailable | Readonly<{ code: "INVALID_INPUT"; message: string; fields: readonly InvalidField[] }>;
export type StoreOutcome = "created" | "not_requested" | "invited" | "invitations_unavailable" | "failed";

export type ActivationWrites = Readonly<{
  /** Verified email, password, name when given, and the received store name removed. */
  activate: (input: Readonly<{ passwordHash: PasswordHash; name?: AccountName }>) => Promise<Result<null, Unavailable>>;
}>;

export type ActivateAccountDependencies<Session> = Readonly<{
  findActivation: (id: SignupId) => Promise<Result<ActivationRecord | null, Unavailable>>;
  hashSecret: (secret: ActivationSecret) => SecretHash;
  hashPassword: (password: NewPassword) => Promise<Result<PasswordHash, Unavailable>>;
  withLockedActivation: <T>(id: SignupId, work: (record: ActivationRecord | null, writes: ActivationWrites) => Promise<Result<T, Unavailable>>) => Promise<Result<T, Unavailable>>;
  countInvitations: (userId: UserId) => Promise<Result<number, Unavailable>>;
  createStore: (input: Readonly<{ userId: UserId; name: AccountName; country: Country }>) => Promise<Result<unknown, Readonly<{ code: string; message: string }>>>;
  signIn: (input: Readonly<{ email: string; password: NewPassword }>) => Promise<Result<Session, Readonly<{ code: "SIGN_IN_FAILED"; message: string }>>>;
  reportActivated: (input: Readonly<{ userId: UserId; store: StoreOutcome; signedIn: boolean }>) => void;
  storeCountry: Country;
  clock: () => Date;
}>;

type Written = Readonly<{ status: "written"; record: ActivationRecord }> | Readonly<{ status: "already_active" }> | Readonly<{ status: "unusable" }>;

const closed = (state: "active" | "unusable") => ({ status: state === "active" ? "already_active" : "unusable" }) as const;

function parseFields(input: ActivateAccountInput, needsName: boolean): Result<Readonly<{ password: NewPassword; name?: AccountName }>, ActivateAccountError> {
  const password = parseNewPassword(input.password);
  // A name sent for an account that has one is ignored.
  const name = needsName ? parseAccountName(input.name ?? "") : null;
  if (password.success && (name === null || name.success)) return ok({ password: password.data, name: name?.data });
  const fields: InvalidField[] = [...name && !name.success ? ["name" as const] : [], ...password.success ? [] : ["password" as const]];
  return err({ code: "INVALID_INPUT", message: "Invalid activation", fields });
}

async function createRequestedStore<Session>(record: ActivationRecord, deps: ActivateAccountDependencies<Session>): Promise<StoreOutcome> {
  if (record.storeName === null) return "not_requested";
  // Read after the commit: its database function requires a verified email.
  const invitations = await deps.countInvitations(record.userId);
  if (!invitations.success) return "invitations_unavailable";
  if (invitations.data > 0) return "invited";
  const created = await deps.createStore({ userId: record.userId, name: record.storeName, country: deps.storeCountry });
  return created.success ? "created" : "failed";
}

/** Saves the password of a usable link, verifies its email, creates the received store when it applies and signs in. Once saved, nothing turns into an error. */
export async function activateAccount<Session>(input: ActivateAccountInput, deps: ActivateAccountDependencies<Session>): Promise<Result<ActivateAccountOutcome<Session>, ActivateAccountError>> {
  const token = parseActivationToken(input.token);
  if (!token.success) return ok({ status: "unusable" });
  const { signupId, secret } = token.data;
  const found = await deps.findActivation(signupId);
  if (!found.success) return found;
  const secretHash = deps.hashSecret(secret);
  // Before hashing the password, so an unknown link never costs a hash.
  const link = describeLink(found.data, secretHash, deps.clock());
  if (link.state !== "usable") return ok(closed(link.state));
  const fields = parseFields(input, link.needsName);
  if (!fields.success) return fields;
  const passwordHash = await deps.hashPassword(fields.data.password);
  if (!passwordHash.success) return passwordHash;

  const written = await deps.withLockedActivation<Written>(signupId, async (record, writes) => {
    const locked = describeLink(record, secretHash, deps.clock());
    if (record === null || locked.state !== "usable") return ok(closed(locked.state === "active" ? "active" : "unusable"));
    const activated = await writes.activate({ passwordHash: passwordHash.data, name: fields.data.name });
    return activated.success ? ok({ status: "written", record }) : activated;
  });
  if (!written.success) return written;
  if (written.data.status !== "written") return ok(written.data);

  const { record } = written.data;
  const store = await createRequestedStore(record, deps);
  const session = await deps.signIn({ email: record.email, password: fields.data.password });
  deps.reportActivated({ userId: record.userId, store, signedIn: session.success });
  return ok(session.success ? { status: "activated", session: session.data } : { status: "already_active" });
}
